"""Lógica de equivalencia de puestos: histórico → ranking actual.

Todo se apoya en la base local (data/nombres.db) construida desde los ficheros
oficiales del INE. Sin red, sin heurísticas sobre nombres: solo posiciones.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass, field

from ine_common import ANNUAL_URL, COHORT_FORM_URL, INEBASE_URL, decade_of, normalize_name, sex_label

norm = normalize_name

#: Década usada como "presente profundo" cuando el puesto buscado cae fuera del
#: top 100 anual publicado (no existe ranking anual completo de 2025).
PROXY_DECADE = 2020

#: El aplicativo de cohortes corta la respuesta a 5000 filas: a partir de ahí el
#: puesto deja de ser fiable porque quedan nombres empatados sin listar.
COHORT_TRUNCATION = 4999


@dataclass(frozen=True)
class HistHit:
    name: str
    sex: str
    year: int
    tier: str                     # 'annual' | 'cohort'
    rank: int
    count: int
    permil: float | None = None
    total: int | None = None      # nacimientos del año (solo tier anual)
    decade: int | None = None     # cohorte de nacimiento (solo tier cohorte)
    truncated: bool = False


@dataclass
class Report:
    hist: HistHit
    current: dict | None
    reliability: str
    annual_year: int | None = None
    annual_top: int = 0
    warnings: list[str] = field(default_factory=list)
    neighbours_before: list[tuple[int, str, int]] = field(default_factory=list)
    neighbours_after: list[tuple[int, str, int]] = field(default_factory=list)
    current_neighbours_before: list[tuple[int, str, int]] = field(default_factory=list)
    current_neighbours_after: list[tuple[int, str, int]] = field(default_factory=list)
    other_sex: "HistHit | None" = None
    other_sex_note: str | None = None
    other_years: list[tuple[int, int, int]] = field(default_factory=list)
    similar: list[tuple[int, str, int]] = field(default_factory=list)


# ------------------------------------------------------------------ consultas

def latest_annual_year(conn: sqlite3.Connection, sex: str) -> int | None:
    row = conn.execute("SELECT MAX(year) FROM annual WHERE sex=?", (sex,)).fetchone()
    return row[0] if row else None


def infer_sex(conn: sqlite3.Connection, name: str) -> list[str]:
    """Sexos en los que el nombre aparece en la base (anual o cohorte)."""
    key = norm(name)
    found = {r[0] for r in conn.execute("SELECT DISTINCT sex FROM annual WHERE name=?", (key,))}
    found |= {r[0] for r in conn.execute("SELECT DISTINCT sex FROM cohort WHERE name=?", (key,))}
    return [s for s in ("M", "F") if s in found]


def find_history(conn: sqlite3.Connection, name: str, year: int, sex: str) -> HistHit | None:
    """Puesto del nombre entre los nacidos ese año (o su cohorte por década)."""
    key = norm(name)
    row = conn.execute(
        "SELECT rank, count FROM annual WHERE year=? AND sex=? AND name=?",
        (year, sex, key)).fetchone()
    if row:
        total = conn.execute(
            "SELECT births FROM annual_totals WHERE year=? AND sex=?", (year, sex)).fetchone()
        return HistHit(name=key, sex=sex, year=year, tier="annual", rank=row[0], count=row[1],
                       permil=(1000 * row[1] / total[0]) if total and total[0] else None,
                       total=total[0] if total else None)
    decade = decade_of(year)
    row = conn.execute(
        "SELECT rank, count, permil FROM cohort WHERE decade=? AND sex=? AND name=?",
        (decade, sex, key)).fetchone()
    if row:
        return HistHit(name=key, sex=sex, year=year, tier="cohort", rank=row[0], count=row[1],
                       permil=row[2], decade=decade, truncated=row[0] >= COHORT_TRUNCATION)
    return None


def other_year_appearances(conn: sqlite3.Connection, name: str, sex: str,
                           limit: int = 6) -> list[tuple[int, int, int]]:
    """Años/décadas donde el nombre sí aparece (contexto para nombres raros)."""
    key = norm(name)
    out = [(r[0], r[1], r[2]) for r in conn.execute(
        "SELECT year, rank, count FROM annual WHERE name=? AND sex=? ORDER BY year DESC LIMIT ?",
        (key, sex, limit))]
    return out


def similar_names(conn: sqlite3.Connection, hit: HistHit, limit: int = 4) -> list[tuple[int, str, int]]:
    """Nombres ortográficamente próximos en el mismo ámbito (nunca se fusionan)."""
    key = hit.name
    if len(key) < 4:
        return []
    if hit.tier == "annual":
        sql = ("SELECT rank, name, count FROM annual WHERE year=? AND sex=? AND name<>? "
               "AND (name LIKE ? OR ? LIKE name || '%') ORDER BY rank LIMIT ?")
        args = (hit.year, hit.sex, key, key + "%", key, limit)
    else:
        sql = ("SELECT rank, name, count FROM cohort WHERE decade=? AND sex=? AND name<>? "
               "AND (name LIKE ? OR ? LIKE name || '%') ORDER BY rank LIMIT ?")
        args = (hit.decade, hit.sex, key, key + "%", key, limit)
    return [tuple(r) for r in conn.execute(sql, args)]


def neighbours(conn: sqlite3.Connection, hit: HistHit, span: int = 2) -> tuple[list, list]:
    table = "annual" if hit.tier == "annual" else "cohort"
    key = "year" if hit.tier == "annual" else "decade"
    value = hit.year if hit.tier == "annual" else hit.decade
    before = conn.execute(
        f"SELECT rank, name, count FROM {table} WHERE {key}=? AND sex=? AND rank<? "
        f"ORDER BY rank DESC LIMIT ?", (value, hit.sex, hit.rank, span)).fetchall()[::-1]
    after = conn.execute(
        f"SELECT rank, name, count FROM {table} WHERE {key}=? AND sex=? AND rank>? "
        f"ORDER BY rank ASC LIMIT ?", (value, hit.sex, hit.rank, span)).fetchall()
    return list(before), list(after)


def current_counterpart(conn: sqlite3.Connection, hist: HistHit,
                        current_year: int | None = None) -> dict | None:
    """Nombre que ocupa hoy el mismo puesto (mismo sexo)."""
    year = current_year or latest_annual_year(conn, hist.sex)
    if year is None:
        return None
    rows = conn.execute(
        "SELECT rank, name, count FROM annual WHERE year=? AND sex=? ORDER BY rank",
        (year, hist.sex)).fetchall()
    if hist.rank <= len(rows):
        rank, name, count = rows[hist.rank - 1]
        total = conn.execute(
            "SELECT births FROM annual_totals WHERE year=? AND sex=?", (year, hist.sex)).fetchone()
        return {"tier": "annual", "year": year, "rank": rank, "name": name, "count": count,
                "total": total[0] if total else None,
                "permil": (1000 * count / total[0]) if total and total[0] else None}
    proxy = conn.execute(
        "SELECT rank, name, count FROM cohort WHERE decade=? AND sex=? AND rank=?",
        (PROXY_DECADE, hist.sex, hist.rank)).fetchone()
    if proxy:
        return {"tier": "cohort", "year": None, "decade": PROXY_DECADE, "rank": proxy[0],
                "name": proxy[1], "count": proxy[2], "total": None, "permil": None}
    return None


def sources_list(conn: sqlite3.Connection, rep: Report) -> list[tuple[str, str]]:
    """Fuentes exactas del informe: [(título legible, URL)]."""
    h = rep.hist
    out: list[tuple[str, str]] = []
    if h.tier == "annual":
        yy = f"{h.year % 100:02d}"
        out.append((f"INE, Estadística de nacimientos — «Nacimientos según el nombre del "
                    f"nacido», año {h.year}, datos definitivos", ANNUAL_URL.format(yy=yy)))
    else:
        out.append((f"INE, «Frecuencias de nombres» — nombres por provincia de nacimiento y "
                    f"década (Censos de población a 1/1/2025), cohorte {cohort_label(h.decade)}",
                    COHORT_FORM_URL))
    if rep.current and rep.current["tier"] == "annual":
        yy = f"{rep.current['year'] % 100:02d}"
        out.append((f"INE, ranking actual — mismo fichero anual, año {rep.current['year']}",
                    ANNUAL_URL.format(yy=yy)))
    elif rep.current:
        out.append((f"INE, cohorte {PROXY_DECADE}-2024 (equivalente para puestos fuera del "
                    f"top 100 anual)", COHORT_FORM_URL))
    out.append(("INE, portal de la operación (últimos datos publicados)", INEBASE_URL))
    return out


def cohort_label(decade: int) -> str:
    """Etiqueta legible de la cohorte INE (la primera es «antes de 1930»)."""
    if decade == 1920:
        return "nacidos antes de 1930"
    if decade == 2020:
        return "nacidos en 2020-2024"
    return f"nacidos en {decade}-{decade + 9}"


def reliability(hist_tier: str, current_tier: str, rank: int) -> str:
    if rank >= COHORT_TRUNCATION:
        return "muy baja"
    if hist_tier == "annual" and current_tier == "annual":
        return "alta"
    if hist_tier == "cohort" and current_tier == "annual":
        return "media"
    if hist_tier == "annual" and current_tier == "cohort":
        return "media-baja"
    return "baja"


# ------------------------------------------------------------------ informes

def build_report(conn: sqlite3.Connection, name: str, year: int, sex: str) -> Report:
    hit = find_history(conn, name, year, sex)
    if hit is None:
        raise LookupError(f"«{name}» no aparece en la base para {sex_label(sex)} nacido en {year}")
    cur = current_counterpart(conn, hit)
    annual_year = latest_annual_year(conn, sex)
    annual_top = 0
    if annual_year:
        annual_top = conn.execute(
            "SELECT COUNT(*) FROM annual WHERE year=? AND sex=?", (annual_year, sex)).fetchone()[0]
    rep = Report(hist=hit, current=cur,
                 reliability=reliability(hit.tier, cur["tier"] if cur else "none", hit.rank),
                 annual_year=annual_year, annual_top=annual_top)
    rep.neighbours_before, rep.neighbours_after = neighbours(conn, hit)
    if cur and cur["tier"] == "annual":
        ch = HistHit(name=cur["name"], sex=sex, year=cur["year"], tier="annual",
                     rank=cur["rank"], count=cur["count"])
        rep.current_neighbours_before, rep.current_neighbours_after = neighbours(conn, ch)
    other = "F" if sex == "M" else "M"
    rep.other_sex = find_history(conn, name, year, other)
    rep.similar = similar_names(conn, hit)
    if hit.tier == "annual" and hit.rank >= 95:
        rep.warnings.append(
            f"El puesto {hit.rank} está en el borde del top 100 anual publicado: "
            "puede haber nombres con la misma frecuencia justo por debajo del corte.")
    if hit.tier == "cohort" and hit.truncated:
        rep.warnings.append(
            "Puesto en el límite de las 5000 filas que publica el aplicativo de cohortes.")
    if hit.tier == "cohort":
        if hit.year < 1996:
            rep.warnings.append(
                f"Datos agrupados por década ({hit.decade}-{min(hit.decade + 9, 2024)}), no anuales: "
                "el INE no publica ranking anual de nombres de recién nacidos antes de 1996.")
        else:
            rep.warnings.append(
                f"«{hit.name}» no entra en el top {rep.annual_top} anual de {hit.year}, que es lo "
                f"único que el INE publica para ese año; se usa la cohorte {hit.decade}-"
                f"{min(hit.decade + 9, 2024)} como aproximación.")
    if cur and cur["tier"] == "cohort":
        rep.warnings.append(
            f"El puesto {hit.rank} queda fuera del top 100 de 2025, el único ranking anual "
            f"completo publicado; se usa la cohorte {PROXY_DECADE}-2024 como equivalente.")
    if rep.other_sex:
        rep.other_sex_note = (
            f"«{hit.name}» también figura como nombre de {sex_label(rep.other_sex.sex)} "
            f"(puesto {rep.other_sex.rank}); no se ha mezclado.")
    if not rep.other_sex:
        rep.other_years = other_year_appearances(conn, hit.name, sex)
    return rep


def render(rep: Report, query_name: str, strict: bool = False) -> str:
    """Informe final. `strict=True` suprime toda mención a variantes próximas."""
    h, c = rep.hist, rep.current
    yearly = h.tier == "annual"
    lines = ["Tu nombre en la actualidad", ""]
    lines.append(f"* Nombre original: {query_name}  (INE: {h.name})")
    lines.append(f"* Año de nacimiento: {h.year}")
    lines.append("* País: España")
    lines.append(f"* Sexo: {sex_label(h.sex)}")
    if yearly:
        lines.append(f"* Posición histórica: {h.rank} (ranking anual de recién nacidos)")
    else:
        suffix = ("; no hay ranking anual antes de 1996" if h.year < 1996
                  else f"; fuera del top 100 anual de {h.year}")
        lines.append(f"* Posición histórica: {h.rank} (cohorte de {cohort_label(h.decade)}{suffix})")
    if c is None:
        lines.append(f"* Año del ranking actual: {rep.annual_year}")
        lines.append("* Nombre equivalente actual: no disponible")
    elif c["tier"] == "annual":
        lines.append(f"* Año del ranking actual: {c['year']}")
        lines.append(f"* Nombre equivalente actual: {c['name'].title()}")
    else:
        lines.append(f"* Año del ranking actual: {rep.annual_year} (solo top {rep.annual_top}; "
                     f"el puesto {h.rank} no está publicado)")
        lines.append(f"* Nombre equivalente actual: {c['name'].title()} "
                     f"(cohorte {PROXY_DECADE}-2024)")
    lines.append("")
    if c:
        if c["tier"] == "annual":
            lines.append(
                f"Explicación: Si hubieras nacido en {c['year']}, tu nombre habría sido "
                f"{c['name'].title()}, porque {h.name.title()} ocupaba el puesto {h.rank} en el "
                f"ranking de su generación y ese mismo puesto lo ocupa actualmente "
                f"{c['name'].title()}.")
        else:
            lines.append(
                f"Explicación: Si hubieras nacido hoy, tu nombre habría sido {c['name'].title()}, "
                f"porque {h.name.title()} ocupaba el puesto {h.rank} en el ranking de su generación "
                f"y ese mismo puesto lo ocupa actualmente {c['name'].title()} en la cohorte "
                f"{PROXY_DECADE}-2024 (el INE no publica más allá del top 100 anual).")
    else:
        lines.append(
            "Explicación: no se puede dar un nombre equivalente: el puesto solicitado supera "
            "la profundidad publicada por el INE para ese sexo.")
    lines.append("")
    lines.append(f"Fiabilidad: {rep.reliability.upper()}")
    if h.tier == "cohort":
        lines.append(
            f"  · Puesto histórico: aproximado, por década de nacimiento (stock censal de "
            f"1/1/2025, provincia de nacimiento), no por año exacto.")
    else:
        lines.append(f"  · Puesto histórico: exacto, tabla anual de nacimientos de {h.year} "
                     f"({h.count:,} nacidos con ese nombre de {h.total:,}).".replace(",", "."))
    if c and c["tier"] == "annual":
        lines.append(f"  · Puesto actual: exacto, tabla anual de nacimientos de {c['year']}.")
    elif c:
        lines.append("  · Puesto actual: aproximado, cohorte por década (no hay anual completo).")
    if h.permil is not None:
        lines.append(f"  · Peso en su generación: {h.permil:.2f} por mil.")
    if c and c.get("permil"):
        lines.append(f"  · Peso del equivalente en {c['year']}: {c['permil']:.2f} por mil.")
    if rep.neighbours_before or rep.neighbours_after:
        ctx = [f"{r}. {n} ({c_})" for r, n, c_ in rep.neighbours_before]
        ctx += [f"← {h.name} ({h.count})"]
        ctx += [f"{r}. {n} ({c_})" for r, n, c_ in rep.neighbours_after]
        lines.append("  · Contexto histórico: " + " · ".join(ctx))
    if rep.current_neighbours_before or rep.current_neighbours_after:
        ctx = [f"{r}. {n} ({c_})" for r, n, c_ in rep.current_neighbours_before]
        ctx += [f"← {c['name']} ({c['count']})"]
        ctx += [f"{r}. {n} ({c_})" for r, n, c_ in rep.current_neighbours_after]
        lines.append(f"  · Contexto {c['year']}: " + " · ".join(ctx))
    for w in rep.warnings:
        lines.append(f"  · Aviso: {w}")
    if rep.other_sex_note and not strict:
        lines.append(f"  · Aviso: {rep.other_sex_note}")
    if rep.other_years:
        seen = ", ".join(f"{y} (puesto {r}, {n})" for y, r, n in rep.other_years)
        lines.append(f"  · Apariciones en otros años: {seen}")
    if rep.similar and not strict:
        seen = ", ".join(f"{n} (puesto {r}, {c})" for r, n, c in rep.similar)
        lines.append(f"  · Variantes próximas, no fusionadas: {seen}")
    return "\n".join(lines)
