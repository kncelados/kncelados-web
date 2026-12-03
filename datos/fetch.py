"""Descarga los ficheros oficiales del INE y construye data/nombres.db.

Uso:
    python3 fetch.py all        # descarga lo que falte + construye la base
    python3 fetch.py annual     # solo tablas anuales de recién nacidos (1996-2025)
    python3 fetch.py cohorts    # solo cohortes por década (11 x 2 sexos)
    python3 fetch.py build      # reconstruye la base desde data/raw
    python3 fetch.py verify     # comprobaciones de integridad
    python3 fetch.py --force …  # vuelve a descargar lo ya presente

Idempotente: reutiliza los ficheros de data/raw y solo descarga lo que falta.
"""

from __future__ import annotations

import argparse
import datetime as dt
import html
import re
import sqlite3
import sys

from ine_common import (
    ANNUAL_DIR, ANNUAL_URL, ANNUAL_YEARS, COHORT_CODES, COHORT_DIR, COHORT_FORM_URL,
    COHORT_URL, DB_PATH, SEX_CODES, FetchError, http_get, normalize_name, sha256,
    to_int, xlsx_rows, xlsx_sheets,
)

SCHEMA = """
CREATE TABLE annual (
    year  INTEGER NOT NULL,
    sex   TEXT    NOT NULL,
    rank  INTEGER NOT NULL,
    name  TEXT    NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (year, sex, rank)
);
CREATE TABLE annual_totals (
    year  INTEGER NOT NULL,
    sex   TEXT    NOT NULL,
    births INTEGER NOT NULL,
    PRIMARY KEY (year, sex)
);
CREATE TABLE cohort (
    decade  INTEGER NOT NULL,
    sex     TEXT    NOT NULL,
    rank    INTEGER NOT NULL,
    name    TEXT    NOT NULL,
    count   INTEGER NOT NULL,
    permil  REAL,
    PRIMARY KEY (decade, sex, rank)
);
CREATE TABLE source (
    kind       TEXT NOT NULL,
    key        TEXT NOT NULL,
    url        TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    sha256     TEXT NOT NULL,
    bytes      INTEGER NOT NULL,
    PRIMARY KEY (kind, key)
);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
CREATE INDEX annual_name ON annual (name, sex);
CREATE INDEX cohort_name ON cohort (name, sex);
"""


# ------------------------------------------------------------------ descargas

def fetch_annual(force: bool = False) -> None:
    ANNUAL_DIR.mkdir(parents=True, exist_ok=True)
    for year in ANNUAL_YEARS:
        yy = f"{year % 100:02d}"
        dest = ANNUAL_DIR / f"nomnac{yy}.xlsx"
        if dest.exists() and not force:
            print(f"  anual {year}: ya presente ({dest.stat().st_size} B)")
            continue
        url = ANNUAL_URL.format(yy=yy)
        payload = http_get(url)
        if not payload.startswith(b"PK"):
            raise FetchError(f"{url} no devolvió un xlsx (¿404?)")
        dest.write_bytes(payload)
        print(f"  anual {year}: {len(payload)} B  sha256={sha256(payload)[:16]}…")


def fetch_cohorts(force: bool = False) -> None:
    COHORT_DIR.mkdir(parents=True, exist_ok=True)
    # La aplicación exige una sesión: primero el formulario, luego el POST.
    http_get(COHORT_FORM_URL)
    for decade in COHORT_CODES:
        for sex in ("M", "F"):
            dest = COHORT_DIR / f"cohort_{decade}_{sex}.html"
            if dest.exists() and not force:
                print(f"  cohorte {decade} {sex}: ya presente ({dest.stat().st_size} B)")
                continue
            form = {
                "TConsulta": "formGeneral.do?vista=3",
                "cmb3": "00",                 # 00 = total nacional
                "cmb4": str(decade),
                "cmb6": SEX_CODES[sex],
                "cmb5": "",
                "busc_3": "",
                "busc_4": "",
                "btnBuscar": " Consultar ",
            }
            payload = http_get(COHORT_URL, data=form, referer=COHORT_FORM_URL)
            if b"<table" not in payload:
                raise FetchError(f"cohorte {decade} {sex}: respuesta sin tabla")
            dest.write_bytes(payload)
            print(f"  cohorte {decade} {sex}: {len(payload)} B  sha256={sha256(payload)[:16]}…")


# -------------------------------------------------------------------- parseo

def parse_annual(path) -> tuple[list[tuple[int, str, str, int]], dict[str, int]]:
    """Devuelve [(rank, sexo, nombre, frecuencia)] y los totales de nacimientos."""
    sheets = xlsx_sheets(path)
    internal = next((p for n, p in sheets if n.strip().upper() == "TOTAL"), None)
    if internal is None:
        raise ValueError(f"{path.name}: no hay hoja TOTAL")
    rows = [r for r in xlsx_rows(path, internal)]
    start = next((i for i, r in enumerate(rows) if r and r[0].strip() == "Total Nacional"), None)
    if start is None:
        raise ValueError(f"{path.name}: falta la fila 'Total Nacional'")
    totals_row = rows[start + 2]
    totals = {"M": to_int(totals_row[1]), "F": to_int(totals_row[4])}
    out: list[tuple[int, str, str, int]] = []
    rank = {"M": 0, "F": 0}
    for r in rows[start + 3:]:
        if len(r) < 5:
            continue
        for sex, (name_i, count_i) in (("M", (0, 1)), ("F", (3, 4))):
            name = (r[name_i] or "").strip()
            count = to_int(r[count_i])
            if not name or count is None:
                continue
            rank[sex] += 1
            out.append((rank[sex], sex, normalize_name(name), count))
    return out, {k: v for k, v in totals.items() if v is not None}


_RESULT_ROW = re.compile(r"<tr[^>]*>(.*?)</tr>", re.S | re.I)
_CELL = re.compile(r"<t[dh][^>]*>(.*?)</t[dh]>", re.S | re.I)


def parse_cohort(path) -> tuple[list[tuple[int, str, int, float | None]], bool]:
    """[(rank, nombre, frecuencia, por mil)] y si la lista viene cortada."""
    raw = path.read_text(encoding="utf-8", errors="replace")
    table = re.search(r"<table.*?</table>", raw, re.S | re.I)
    if not table:
        raise ValueError(f"{path.name}: sin tabla de resultados")
    out: list[tuple[int, str, int, float | None]] = []
    for row_html in _RESULT_ROW.findall(table.group(0)):
        cells = [html.unescape(re.sub(r"<[^>]+>", "", c)).strip() for c in _CELL.findall(row_html)]
        if len(cells) < 3 or not cells[0].isdigit():
            continue
        count = to_int(cells[2])
        if count is None:
            continue
        permil = None
        if len(cells) > 3:
            try:
                permil = float(cells[3].replace(".", "").replace(",", "."))
            except ValueError:
                permil = None
        out.append((int(cells[0]), normalize_name(cells[1]), count, permil))
    if not out:
        raise ValueError(f"{path.name}: tabla vacía")
    rank = [r[0] for r in out]
    if rank != list(range(1, len(rank) + 1)):
        raise ValueError(f"{path.name}: puestos no consecutivos")
    truncated = len(out) >= 5000  # el aplicativo corta la respuesta a 5000 filas
    return out, truncated


# ---------------------------------------------------------------- base de datos

def build_db() -> None:
    if DB_PATH.exists():
        DB_PATH.unlink()
    conn = sqlite3.connect(DB_PATH)
    try:
        conn.executescript(SCHEMA)
        now = dt.datetime.now().astimezone().isoformat(timespec="seconds")
        for year in ANNUAL_YEARS:
            yy = f"{year % 100:02d}"
            path = ANNUAL_DIR / f"nomnac{yy}.xlsx"
            rows, totals = parse_annual(path)
            conn.executemany(
                "INSERT INTO annual (year, sex, rank, name, count) VALUES (?,?,?,?,?)",
                [(year, sex, rank, name, count) for rank, sex, name, count in rows])
            conn.executemany(
                "INSERT INTO annual_totals (year, sex, births) VALUES (?,?,?)",
                [(year, sex, births) for sex, births in totals.items()])
            conn.execute(
                "INSERT INTO source (kind, key, url, fetched_at, sha256, bytes) VALUES (?,?,?,?,?,?)",
                ("annual", str(year), ANNUAL_URL.format(yy=yy), now,
                 sha256(path.read_bytes()), path.stat().st_size))
        for decade in COHORT_CODES:
            for sex in ("M", "F"):
                path = COHORT_DIR / f"cohort_{decade}_{sex}.html"
                rows, truncated = parse_cohort(path)
                conn.executemany(
                    "INSERT INTO cohort (decade, sex, rank, name, count, permil) VALUES (?,?,?,?,?,?)",
                    [(decade, sex, rank, name, count, permil) for rank, name, count, permil in rows])
                conn.execute(
                    "INSERT INTO source (kind, key, url, fetched_at, sha256, bytes) VALUES (?,?,?,?,?,?)",
                    ("cohort", f"{decade}-{sex}", COHORT_URL + f"?vista=3&decada={decade}",
                     now, sha256(path.read_bytes()), path.stat().st_size))
                conn.execute(
                    "INSERT INTO meta (key, value) VALUES (?,?)",
                    (f"cohort_truncated_{decade}_{sex}", "1" if truncated else "0"))
        conn.execute("INSERT INTO meta (key, value) VALUES ('built_at', ?)", (now,))
        conn.commit()
    finally:
        conn.close()
    print(f"  base construida: {DB_PATH} ({DB_PATH.stat().st_size} B)")


# -------------------------------------------------------------- verificación

def verify() -> int:
    conn = sqlite3.connect(DB_PATH)
    problems: list[str] = []
    try:
        cur = conn.cursor()
        for year in ANNUAL_YEARS:
            for sex in ("M", "F"):
                ranks = [r[0] for r in cur.execute(
                    "SELECT rank FROM annual WHERE year=? AND sex=? ORDER BY rank", (year, sex))]
                if ranks != list(range(1, len(ranks) + 1)):
                    problems.append(f"{year}{sex}: puestos no consecutivos")
                counts = [r[0] for r in cur.execute(
                    "SELECT count FROM annual WHERE year=? AND sex=? ORDER BY rank", (year, sex))]
                if any(b > a for a, b in zip(counts, counts[1:])):
                    problems.append(f"{year}{sex}: frecuencias no monótonas")
                if not 90 <= len(ranks) <= 100:
                    problems.append(f"{year}{sex}: {len(ranks)} nombres (esperado ~100)")
                total = cur.execute(
                    "SELECT births FROM annual_totals WHERE year=? AND sex=?", (year, sex)).fetchone()
                if total and total[0]:
                    # La concentración del top 100 cae con los años: 71,9 % en 1997 y
                    # 50,1 % en 2025. Fuera de esa banda, el fichero sería otro.
                    share = 100 * sum(counts) / total[0]
                    if not 35 <= share <= 80:
                        problems.append(f"{year}{sex}: el top cubre {share:.1f}% de los nacimientos")
        for decade in COHORT_CODES:
            for sex in ("M", "F"):
                n = cur.execute(
                    "SELECT COUNT(*) FROM cohort WHERE decade=? AND sex=?", (decade, sex)).fetchone()[0]
                # La cohorte anterior a 1930 es pequeña por supervivencia (475 hombres).
                if n < 200:
                    problems.append(f"cohorte {decade}{sex}: solo {n} filas")
        # Contraste externo: cifras publicadas por el INE en la página de la operación.
        top25 = dict(cur.execute(
            "SELECT name, count FROM annual WHERE year=2025 AND sex='M' ORDER BY rank LIMIT 1"))
        if top25.get("MATEO") != 3142:
            problems.append(f"control 2025 Mateo: {top25}")
        top25f = dict(cur.execute(
            "SELECT name, count FROM annual WHERE year=2025 AND sex='F' ORDER BY rank LIMIT 1"))
        if top25f.get("SOFIA") != 3569:
            problems.append(f"control 2025 Sofía: {top25f}")
        # Contraste D1 (1996, anual) contra D2/D3: DAVID en la cohorte 1980 vale 95.397.
        david = cur.execute(
            "SELECT count FROM cohort WHERE decade=1980 AND sex='M' AND name='DAVID'").fetchone()
        if not david or david[0] != 95397:
            problems.append(f"control cohorte 1980 DAVID: {david}")
    finally:
        conn.close()
    for p in problems:
        print(f"  PROBLEMA: {p}")
    print(f"  verificación: {len(problems)} problemas")
    return 0 if not problems else 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("action", choices=("all", "annual", "cohorts", "build", "verify"))
    ap.add_argument("--force", action="store_true", help="vuelve a descargar")
    args = ap.parse_args(argv)
    if args.action in ("all", "annual"):
        print("Descargando tablas anuales de recién nacidos (1996-2025)…")
        fetch_annual(args.force)
    if args.action in ("all", "cohorts"):
        print("Descargando cohortes por década (11 décadas x 2 sexos)…")
        fetch_cohorts(args.force)
    if args.action in ("all", "build"):
        print("Construyendo la base de datos…")
        build_db()
    if args.action in ("all", "verify"):
        print("Verificando integridad…")
        return verify()
    return 0


if __name__ == "__main__":
    sys.exit(main())
