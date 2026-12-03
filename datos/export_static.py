"""Exporta la base a JSON compacto para el sitio estático (sin backend).

    python3 export_static.py            # escribe public/data/nombres/*.json
    python3 export_static.py --report   # solo mide tamaños, no escribe

Formato:
  meta.json              {built, years:[min,max], cohorts:[...], truncadas:[...]}
  annual.json            {año: {M:{total,nombres:[[nombre,cuenta],...]}, F:{...}}}
  cohorte-<dec>-<M|F>.json {nombres:[[nombre,cuenta,permil],...], truncada:bool}
  nombres.json           {M:[...], F:[...]}  índice de nombres para deducir sexo
Los puestos son implícitos: el índice del array es el puesto - 1.
"""

from __future__ import annotations

import argparse
import gzip
import json
import sqlite3
from pathlib import Path

DB = Path(__file__).resolve().parent / "data" / "nombres.db"
OUT = Path(__file__).resolve().parent.parent / "public" / "data" / "nombres"


def build() -> dict[str, object]:
    conn = sqlite3.connect(DB)
    try:
        meta_row = conn.execute("SELECT value FROM meta WHERE key='built_at'").fetchone()
        annual: dict[str, dict[str, dict[str, object]]] = {}
        for year, sex, births in conn.execute(
                "SELECT year, sex, births FROM annual_totals ORDER BY year"):
            annual.setdefault(str(year), {})[sex] = {"total": births, "nombres": []}
        for year, sex, name, count in conn.execute(
                "SELECT year, sex, name, count FROM annual ORDER BY year, sex, rank"):
            annual[str(year)][sex]["nombres"].append([name, count])

        cohorts: dict[str, dict] = {}
        truncadas: list[str] = []
        index: dict[str, list[str]] = {"M": [], "F": []}
        for decade, sex in conn.execute(
                "SELECT DISTINCT decade, sex FROM cohort ORDER BY decade, sex"):
            rows = conn.execute(
                "SELECT name, count, permil FROM cohort WHERE decade=? AND sex=? ORDER BY rank",
                (decade, sex)).fetchall()
            key = f"{decade}-{sex}"
            cohorts[key] = {
                "nombres": [[n, c, round(p, 3) if p is not None else None] for n, c, p in rows],
                "truncada": len(rows) >= 5000,
            }
            if len(rows) >= 5000:
                truncadas.append(key)
            index[sex].extend(n for n, _, _ in rows)

        for sex in ("M", "F"):
            index[sex] = sorted(set(index[sex]) | {
                n for y in annual.values() if sex in y for n, _ in y[sex]["nombres"]})

        years = sorted(int(y) for y in annual)
        meta = {
            "built": (meta_row[0][:10] if meta_row else None),
            "years": [years[0], years[-1]],
            "cohortes": sorted({k.split("-")[0] for k in cohorts}, key=int),
            "truncadas": truncadas,
            "fuente": "INE — Estadística de nacimientos + Censos de población",
        }
        return {"meta": meta, "annual": annual, "cohorts": cohorts, "nombres": index}
    finally:
        conn.close()


def dump(path: Path, payload: object) -> tuple[int, int]:
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    return len(raw), len(gzip.compress(raw, 9))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--report", action="store_true", help="solo medir, sin escribir")
    args = ap.parse_args(argv)
    data = build()
    total_raw = total_gz = 0
    plan: list[tuple[Path, object]] = [(OUT / "meta.json", data["meta"]),
                                       (OUT / "annual.json", data["annual"]),
                                       (OUT / "nombres.json", data["nombres"])]
    for key, payload in data["cohorts"].items():
        plan.append((OUT / f"cohorte-{key}.json", payload))
    for path, payload in plan:
        raw, gz = dump(path, payload) if not args.report else (
            len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()), 0)
        total_raw += raw
        total_gz += gz
        print(f"  {path.name:<24} {raw/1024:8.1f} KiB  gzip {gz/1024:7.1f} KiB")
    print(f"  {'TOTAL':<24} {total_raw/1024/1024:7.2f} MiB  gzip {total_gz/1024/1024:6.2f} MiB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
