/**
 * Equivalencia de puestos, versión estática.
 *
 * Port 1:1 de `logic.py` + `web.query` para que el sitio funcione sin backend.
 * La paridad con Python se comprueba en `scripts/check_parity.py`; si cambias
 * una regla aquí, cámbiala también allí (o el test fallará).
 */

export type Sex = "M" | "F"
/** [puesto, nombre, personas] */
export type Row = [number, string, number]

export interface AnnualSex {
  total: number
  nombres: [string, number][]
}

export interface Cohort {
  nombres: [string, number, number | null][]
  truncada: boolean
}

export interface Meta {
  built: string | null
  years: [number, number]
  cohortes: string[]
  truncadas: string[]
}

export interface Store {
  meta: Meta
  annual: Record<string, Partial<Record<Sex, AnnualSex>>>
  cohortes: Record<string, Cohort>
  nombres: Record<Sex, string[]>
}

export interface Historico {
  name: string
  sex: Sex
  tier: "annual" | "cohort"
  rank: number
  count: number
  permil: number | null
  decade: number | null
  year: number
  total: number | null
}

export interface Actual {
  tier: "annual" | "cohort"
  year: number | null
  rank: number
  name: string
  count: number
  permil: number | null
  decade?: number
}

export interface Payload {
  ok: true
  consulta: {
    nombre: string
    nombre_ine: string
    anio: number
    sexo: Sex
    sexo_texto: string
    pais: string
  }
  historico: Historico
  actual: Actual | null
  ranking_actual: { anio: number | null; profundidad: number }
  fiabilidad: string
  avisos: string[]
  contexto: {
    historico: { antes: Row[]; despues: Row[] }
    actual: { antes: Row[]; despues: Row[] }
  }
  variantes: Row[]
  otro_sexo: string | null
  fuentes: { titulo: string; url: string }[]
  informe: string
}

export interface ApiError {
  error: string
  sexos?: Sex[]
}

export type QueryResult = { status: number; data: Payload | ApiError }

export const PROXY_DECADE = 2020
export const COHORT_TRUNCATION = 4999
const INEBASE =
  "https://www.ine.es/dyngs/INEbase/operacion.htm?c=Estadistica_C" +
  "&cid=1254736177009&menu=resultados&idp=1254735572981"
const COHORT_FORM = "https://www.ine.es/tnombres/formGeneral.do?vista=3"
const annualUrl = (year: number) =>
  `https://www.ine.es/daco/daco42/nombyapel/nomnac${String(year % 100).padStart(2, "0")}.xlsx`

/** Mayúsculas, sin diacríticos, Ñ intacta, espacios colapsados. */
export function normalizeName(raw: string): string {
  let text = (raw ?? "").replace(/\s+/g, " ").trim().toUpperCase()
  text = text.replace(/Ñ/g, "\u0000")
  text = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  text = text.replace(/\u0000/g, "Ñ")
  text = text.replace(/[-.,]/g, " ")
  return text.replace(/\s+/g, " ").trim()
}

export function decadeOf(year: number): number {
  if (year < 1930) return 1920
  return Math.floor(year / 10) * 10
}

export const sexLabel = (sex: Sex) => (sex === "M" ? "hombre" : "mujer")

export function cohortLabel(decade: number): string {
  if (decade === 1920) return "nacidos antes de 1930"
  if (decade === 2020) return "nacidos en 2020-2024"
  return `nacidos en ${decade}-${decade + 9}`
}

export function reliability(histTier: string, currentTier: string, rank: number): string {
  if (rank >= COHORT_TRUNCATION) return "muy baja"
  if (histTier === "annual" && currentTier === "annual") return "alta"
  if (histTier === "cohort" && currentTier === "annual") return "media"
  if (histTier === "annual" && currentTier === "cohort") return "media-baja"
  return "baja"
}

const cap = (s: string) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : s)
const num = (n: number) => n.toLocaleString("es-ES")

export function createApi(store: Store, loadCohort?: (key: string) => Promise<void>) {
  const annual = store.annual
  const latestYear = () => store.meta.years[1]

  const annualRows = (year: number, sex: Sex): [string, number][] =>
    annual[String(year)]?.[sex]?.nombres ?? []

  function inferSex(name: string): Sex[] {
    const key = normalizeName(name)
    const out: Sex[] = []
    for (const sex of ["M", "F"] as Sex[]) {
      const hit =
        (store.nombres[sex] ?? []).includes(key) ||
        Object.values(annual).some((y) => (y[sex]?.nombres ?? []).some(([n]) => n === key))
      if (hit) out.push(sex)
    }
    return out
  }

  function findHistory(name: string, year: number, sex: Sex): Historico | null {
    const key = normalizeName(name)
    const rows = annualRows(year, sex)
    const idx = rows.findIndex(([n]) => n === key)
    if (idx >= 0) {
      const [, count] = rows[idx]
      const total = annual[String(year)]?.[sex]?.total ?? null
      return {
        name: key,
        sex,
        tier: "annual",
        rank: idx + 1,
        count,
        permil: total ? (1000 * count) / total : null,
        decade: null,
        year,
        total,
      }
    }
    const decade = decadeOf(year)
    const cohort = store.cohortes[`${decade}-${sex}`]
    if (!cohort) return null
    const ci = cohort.nombres.findIndex(([n]) => n === key)
    if (ci < 0) return null
    const [, count, permil] = cohort.nombres[ci]
    return {
      name: key,
      sex,
      tier: "cohort",
      rank: ci + 1,
      count,
      permil,
      decade,
      year,
      total: null,
    }
  }

  function currentCounterpart(hist: Historico): Actual | null {
    const year = latestYear()
    const rows = annualRows(year, hist.sex)
    if (hist.rank <= rows.length) {
      const [name, count] = rows[hist.rank - 1]
      const total = annual[String(year)]?.[hist.sex]?.total ?? null
      return {
        tier: "annual",
        year,
        rank: hist.rank,
        name,
        count,
        permil: total ? (1000 * count) / total : null,
      }
    }
    const proxy = store.cohortes[`${PROXY_DECADE}-${hist.sex}`]
    const row = proxy?.nombres[hist.rank - 1]
    if (!row) return null
    return {
      tier: "cohort",
      year: null,
      decade: PROXY_DECADE,
      rank: hist.rank,
      name: row[0],
      count: row[1],
      permil: row[2],
    }
  }

  function neighbours(tier: string, scope: number, sex: Sex, rank: number) {
    const rows: [string, number][] =
      tier === "annual"
        ? annualRows(scope, sex)
        : (store.cohortes[`${scope}-${sex}`]?.nombres ?? []).map(([n, c]) => [n, c] as [string, number])
    const pick = (from: number, to: number): Row[] =>
      rows.slice(from, to).map(([n, c], i) => [from + i + 1, n, c] as Row)
    return {
      antes: pick(Math.max(0, rank - 3), rank - 1),
      despues: pick(rank, Math.min(rows.length, rank + 2)),
    }
  }

  function similarNames(hist: Historico, sex: Sex, limit = 4): [number, string, number][] {
    const key = hist.name
    if (key.length < 4) return []
    const rows: [string, number][] =
      hist.tier === "annual"
        ? annualRows(hist.year, sex)
        : (store.cohortes[`${hist.decade}-${sex}`]?.nombres ?? []).map(
            ([n, c]) => [n, c] as [string, number],
          )
    const out: [number, string, number][] = []
    rows.forEach(([n, c], i) => {
      if (out.length >= limit || n === key) return
      if (n.startsWith(key) || key.startsWith(n)) out.push([i + 1, n, c])
    })
    return out
  }

  function sourcesList(hist: Historico, current: Actual | null) {
    const out: { titulo: string; url: string }[] = []
    if (hist.tier === "annual") {
      out.push({
        titulo: `INE, Estadística de nacimientos — «Nacimientos según el nombre del nacido», año ${hist.year}, datos definitivos`,
        url: annualUrl(hist.year),
      })
    } else {
      out.push({
        titulo: `INE, «Frecuencias de nombres» — nombres por provincia de nacimiento y década (Censos de población a 1/1/2025), cohorte ${cohortLabel(hist.decade ?? 1920)}`,
        url: COHORT_FORM,
      })
    }
    if (current?.tier === "annual") {
      out.push({
        titulo: `INE, ranking actual — mismo fichero anual, año ${current.year}`,
        url: annualUrl(current.year as number),
      })
    } else if (current) {
      out.push({
        titulo: `INE, cohorte ${PROXY_DECADE}-2024 (equivalente para puestos fuera del top 100 anual)`,
        url: COHORT_FORM,
      })
    }
    out.push({ titulo: "INE, portal de la operación (últimos datos publicados)", url: INEBASE })
    return out
  }

  function renderInforme(p: Payload): string {
    const h = p.historico
    const c = p.actual
    const lines = ["Tu nombre en la actualidad", ""]
    lines.push(`* Nombre original: ${p.consulta.nombre}  (INE: ${p.consulta.nombre_ine})`)
    lines.push(`* Año de nacimiento: ${h.year}`)
    lines.push("* País: España")
    lines.push(`* Sexo: ${p.consulta.sexo_texto}`)
    lines.push(
      h.tier === "annual"
        ? `* Posición histórica: ${h.rank} (ranking anual de recién nacidos)`
        : `* Posición histórica: ${h.rank} (cohorte de ${cohortLabel(h.decade ?? 1920)}${
            h.year < 1996 ? "; no hay ranking anual antes de 1996" : `; fuera del top 100 anual de ${h.year}`
          })`,
    )
    if (!c) {
      lines.push(`* Año del ranking actual: ${p.ranking_actual.anio}`)
      lines.push("* Nombre equivalente actual: no disponible")
    } else if (c.tier === "annual") {
      lines.push(`* Año del ranking actual: ${c.year}`)
      lines.push(`* Nombre equivalente actual: ${cap(c.name)}`)
    } else {
      lines.push(
        `* Año del ranking actual: ${p.ranking_actual.anio} (solo top ${p.ranking_actual.profundidad}; el puesto ${h.rank} no está publicado)`,
      )
      lines.push(`* Nombre equivalente actual: ${cap(c.name)} (cohorte ${PROXY_DECADE}-2024)`)
    }
    lines.push("")
    if (c) {
      lines.push(
        c.tier === "annual"
          ? `Explicación: Si hubieras nacido en ${c.year}, tu nombre habría sido ${cap(c.name)}, porque ${cap(h.name)} ocupaba el puesto ${h.rank} en el ranking de su generación y ese mismo puesto lo ocupa actualmente ${cap(c.name)}.`
          : `Explicación: Si hubieras nacido hoy, tu nombre habría sido ${cap(c.name)}, porque ${cap(h.name)} ocupaba el puesto ${h.rank} en el ranking de su generación y ese mismo puesto lo ocupa actualmente ${cap(c.name)} en la cohorte ${PROXY_DECADE}-2024 (el INE no publica más allá del top 100 anual).`,
      )
    } else {
      lines.push(
        "Explicación: no se puede dar un nombre equivalente: el puesto solicitado supera la profundidad publicada por el INE para ese sexo.",
      )
    }
    lines.push("")
    lines.push(`Fiabilidad: ${p.fiabilidad.toUpperCase()}`)
    lines.push(
      h.tier === "cohort"
        ? "  · Puesto histórico: aproximado, por década de nacimiento (stock censal de 1/1/2025, provincia de nacimiento), no por año exacto."
        : `  · Puesto histórico: exacto, tabla anual de nacimientos de ${h.year} (${num(h.count)} nacidos con ese nombre de ${num(h.total ?? 0)}).`,
    )
    if (c?.tier === "annual") {
      lines.push(`  · Puesto actual: exacto, tabla anual de nacimientos de ${c.year}.`)
    } else if (c) {
      lines.push("  · Puesto actual: aproximado, cohorte por década (no hay anual completo).")
    }
    if (h.permil !== null) lines.push(`  · Peso en su generación: ${h.permil.toFixed(2)} por mil.`)
    if (c?.permil) lines.push(`  · Peso del equivalente en ${c.year}: ${c.permil.toFixed(2)} por mil.`)
    for (const w of p.avisos) lines.push(`  · Aviso: ${w}`)
    lines.push("", "Fuentes")
    for (const f of p.fuentes) lines.push(`* ${f.titulo}: ${f.url}`)
    if (store.meta.built) lines.push(`* Base local construida desde esos ficheros el ${store.meta.built}.`)
    return lines.join("\n")
  }

  async function query(params: {
    nombre?: string
    anio?: string
    sexo?: string
    estricto?: string
  }): Promise<QueryResult> {
    const latest = latestYear()
    const nombre = (params.nombre ?? "").trim()
    if (!nombre) return { status: 400, data: { error: "Escribe un nombre." } }

    const year = Number.parseInt((params.anio ?? "").trim(), 10)
    if (!Number.isFinite(year) || !/^\d{4}$/.test((params.anio ?? "").trim())) {
      return { status: 400, data: { error: "El año de nacimiento debe ser un número de 4 cifras." } }
    }
    if (year < 1900 || year > latest) {
      return { status: 400, data: { error: `El año debe estar entre 1900 y ${latest} (último publicado).` } }
    }

    const rawSex = (params.sexo ?? "").trim().toLowerCase()
    const sexMap: Record<string, Sex> = {
      hombre: "M", h: "M", m: "M", masculino: "M", varon: "M", "varón": "M",
      mujer: "F", f: "F", femenino: "F",
    }
    let sex: Sex | null = null
    if (!["", "auto", "deducir", "d"].includes(rawSex)) {
      sex = sexMap[rawSex] ?? null
      if (!sex) return { status: 400, data: { error: "Sexo no válido: usa hombre o mujer." } }
    }

    const key = normalizeName(nombre)
    if (!key) return { status: 400, data: { error: "Escribe un nombre." } }

    const sexes = inferSex(key)
    if (sexes.length === 0) {
      return {
        status: 404,
        data: {
          error: `«${nombre}» no figura en los datos del INE (frecuencia menor que 20 en su cohorte o nombre inexistente).`,
        },
      }
    }
    if (!sex) {
      if (sexes.length > 1) {
        return {
          status: 409,
          data: { error: `«${key}» aparece como nombre masculino y femenino; elige el sexo.`, sexos: sexes },
        }
      }
      sex = sexes[0]
    }

    // La cohorte de la década puede no estar cargada todavía.
    const decade = decadeOf(year)
    if (loadCohort) {
      await loadCohort(`${decade}-${sex}`)
      await loadCohort(`${PROXY_DECADE}-${sex}`)
    }

    const hist = findHistory(key, year, sex)
    if (!hist) {
      const otherSex: Sex = sex === "M" ? "F" : "M"
      if (loadCohort) await loadCohort(`${decade}-${otherSex}`)
      const other = findHistory(key, year, otherSex)
      const extra = other ? ` Sí aparece como nombre de ${sexLabel(otherSex)}.` : ""
      return {
        status: 404,
        data: {
          error: `«${key}» no figura en el ranking de ${sexLabel(sex)}s nacidos en ${year} (cohorte ${decade}).${extra}`,
        },
      }
    }
    const current = currentCounterpart(hist)
    const topProfundidad = annualRows(latest, sex).length
    const ctxHist = neighbours(hist.tier, hist.tier === "annual" ? year : (hist.decade ?? decade), sex, hist.rank)
    const ctxActual =
      current?.tier === "annual"
        ? neighbours("annual", latest, sex, current.rank)
        : current
          ? neighbours("cohort", current.decade ?? PROXY_DECADE, sex, current.rank)
          : { antes: [], despues: [] }

    const avisos: string[] = []
    if (hist.tier === "annual" && hist.rank >= 95) {
      avisos.push(
        `El puesto ${hist.rank} está en el borde del top 100 anual publicado: puede haber nombres con la misma frecuencia justo por debajo del corte.`,
      )
    }
    if (hist.tier === "cohort" && hist.rank >= COHORT_TRUNCATION) {
      avisos.push("Puesto en el límite de las 5000 filas que publica el aplicativo de cohortes.")
    }
    if (hist.tier === "cohort") {
      avisos.push(
        hist.year < 1996
          ? `Datos agrupados por década (${hist.decade}-${Math.min((hist.decade ?? 0) + 9, 2024)}), no anuales: el INE no publica ranking anual de nombres de recién nacidos antes de 1996.`
          : `«${key}» no entra en el top ${topProfundidad} anual de ${hist.year}, que es lo único que el INE publica para ese año; se usa la cohorte ${hist.decade}-${Math.min((hist.decade ?? 0) + 9, 2024)} como aproximación.`,
      )
    }
    if (current?.tier === "cohort") {
      avisos.push(
        `El puesto ${hist.rank} queda fuera del top 100 de ${latest}, el único ranking anual completo publicado; se usa la cohorte ${PROXY_DECADE}-2024 como equivalente.`,
      )
    }

    const strict = ["1", "true", "on", "si", "sí"].includes((params.estricto ?? "").trim())
    const otherSex: Sex = sex === "M" ? "F" : "M"
    if (loadCohort) await loadCohort(`${decade}-${otherSex}`)
    const otherHit = findHistory(key, year, otherSex)
    const otroSexo = strict || !otherHit
      ? null
      : `«${key}» también figura como nombre de ${sexLabel(otherSex)} (puesto ${otherHit.rank}); no se ha mezclado.`

    const variantes: Row[] = strict ? [] : similarNames(hist, sex)

    const payload: Payload = {
      ok: true,
      consulta: {
        nombre,
        nombre_ine: key,
        anio: year,
        sexo: sex,
        sexo_texto: sexLabel(sex),
        pais: "España",
      },
      historico: hist,
      actual: current,
      ranking_actual: { anio: latest, profundidad: topProfundidad },
      fiabilidad: reliability(hist.tier, current?.tier ?? "none", hist.rank),
      avisos,
      contexto: { historico: ctxHist, actual: ctxActual },
      variantes,
      otro_sexo: otroSexo,
      fuentes: sourcesList(hist, current),
      informe: "",
    }
    payload.informe = renderInforme(payload)
    return { status: 200, data: payload }
  }

  return { query, inferSex, normalizeName, decadeOf, latestYear, meta: store.meta }
}

export type Api = ReturnType<typeof createApi>

/** Carga los JSON estáticos (una vez) y devuelve la API lista para usar. */
export async function loadApi(base = "/data"): Promise<Api> {
  const get = async <T>(file: string): Promise<T> => {
    const res = await fetch(`${base}/${file}`, { cache: "force-cache" })
    if (!res.ok) throw new Error(`No se pudo cargar ${file}`)
    return (await res.json()) as T
  }
  const [meta, annual, nombres] = await Promise.all([
    get<Meta>("meta.json"),
    get<Store["annual"]>("annual.json"),
    get<Record<Sex, string[]>>("nombres.json"),
  ])
  const store: Store = { meta, annual, cohortes: {}, nombres }
  const loading = new Map<string, Promise<void>>()

  const loadCohort = (key: string) => {
    if (store.cohortes[key]) return Promise.resolve()
    const pending = loading.get(key)
    if (pending) return pending
    const task = get<Cohort>(`cohorte-${key}.json`)
      .then((c) => {
        store.cohortes[key] = c
      })
      .finally(() => loading.delete(key))
    loading.set(key, task)
    return task
  }

  // Precarga la última cohorte real (la de 2020) para que la primera consulta sea rápida.
  const ultimaCohorte = meta.cohortes[meta.cohortes.length - 1]
  if (ultimaCohorte) await loadCohort(`${ultimaCohorte}-M`).catch(() => undefined)
  return createApi(store, loadCohort)
}
