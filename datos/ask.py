"""Equivalencia estadística de puestos entre generaciones (nombres, España, INE).

    python3 ask.py "Robert" 1988 hombre
    python3 ask.py María 1945 --sexo F --json
    python3 ask.py Robert 1988            # deduce el sexo desde la base

Devuelve el nombre que ocupa hoy el mismo puesto que el nombre consultado ocupaba
entre los nacidos en el año indicado, en España y para el mismo sexo.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys

import logic
from ine_common import (
    ANNUAL_URL, COHORT_FORM_URL, DB_PATH, INEBASE_URL, decade_of, normalize_name, sex_label,
)

INEBASE = INEBASE_URL

SEX_WORDS = {
    "hombre": "M", "h": "M", "m": "M", "masculino": "M", "varon": "M", "varón": "M",
    "mujer": "F", "f": "F", "femenino": "F", "hembra": "F",
}


def parse_sex(raw: str | None) -> str | None:
    if not raw:
        return None
    key = raw.strip().lower()
    if key in SEX_WORDS:
        return SEX_WORDS[key]
    raise SystemExit(f"Sexo no reconocido: {raw!r} (usa hombre/mujer)")


def sources_block(conn: sqlite3.Connection, rep: logic.Report, name: str) -> str:
    lines = ["", "Fuentes"]
    for title, url in logic.sources_list(conn, rep):
        lines.append(f"* {title}: {url}")
    row = conn.execute("SELECT value FROM meta WHERE key='built_at'").fetchone()
    if row:
        lines.append(f"* Base local construida desde esos ficheros el {row[0][:10]}.")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("nombre", help="nombre exacto tal y como se quiere consultar")
    ap.add_argument("anio", type=int, help="año de nacimiento")
    ap.add_argument("sexo", nargs="?", help="hombre | mujer (opcional: se deduce)")
    ap.add_argument("--sexo", dest="sexo_opt", help="hombre | mujer")
    ap.add_argument("--json", action="store_true", help="salida JSON")
    ap.add_argument("--estricto", "--strict", dest="estricto", action="store_true",
                    help="no menciona variantes ortográficas próximas ni el otro sexo")
    args = ap.parse_args(argv)

    if not DB_PATH.exists():
        print(f"No existe {DB_PATH}. Ejecuta antes: python3 fetch.py all", file=sys.stderr)
        return 2
    if args.anio > 2025:
        print("Año de nacimiento posterior al último publicado (2025).", file=sys.stderr)
        return 2

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        name = normalize_name(args.nombre)
        if not name:
            print("Nombre vacío.", file=sys.stderr)
            return 2
        sex = parse_sex(args.sexo_opt or args.sexo)
        if sex is None:
            sexes = logic.infer_sex(conn, name)
            if not sexes:
                print(f"«{args.nombre}» no aparece en la base del INE (frecuencia < 20 en su "
                      f"cohorte o nombre inexistente).", file=sys.stderr)
                return 2
            if len(sexes) > 1:
                print(f"«{name}» aparece como nombre masculino y femenino; indica el sexo "
                      f"(hombre/mujer).", file=sys.stderr)
                return 2
            sex = sexes[0]

        if logic.find_history(conn, name, args.anio, sex) is None:
            other = "F" if sex == "M" else "M"
            hint = ""
            if logic.find_history(conn, name, args.anio, other):
                hint = f" Sí aparece como nombre de {sex_label(other)}."
            years = logic.other_year_appearances(conn, name, sex)
            if years:
                hint += " Apariciones anuales: " + ", ".join(f"{y} (p. {r})" for y, r, _ in years)
            print(f"«{name}» no figura en el ranking de {sex_label(sex)}s nacidos en "
                  f"{args.anio} (cohorte {decade_of(args.anio)}).{hint}", file=sys.stderr)
            return 2

        rep = logic.build_report(conn, name, args.anio, sex)
        if args.json:
            payload = {
                "consulta": {"nombre": args.nombre, "nombre_ine": name, "anio": args.anio,
                             "sexo": sex, "pais": "España"},
                "historico": {"tier": rep.hist.tier, "rank": rep.hist.rank,
                              "count": rep.hist.count, "permil": rep.hist.permil,
                              "decade": rep.hist.decade, "year": rep.hist.year,
                              "total_nacimientos": rep.hist.total},
                "actual": rep.current,
                "fiabilidad": rep.reliability,
                "avisos": rep.warnings,
            }
            print(json.dumps(payload, ensure_ascii=False, indent=2))
            return 0

        print(logic.render(rep, args.nombre, strict=args.estricto))
        print(sources_block(conn, rep, name))
        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main())
