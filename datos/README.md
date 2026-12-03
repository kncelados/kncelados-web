# datos/ — pipeline de datos del INE para la página `/tu-nombre`

Estos scripts construyen y verifican la base desde la que se exportan los JSON que
sirve la página [`/tu-nombre`](../src/pages/tu-nombre/index.astro). La lógica que ve
el visitante está en TypeScript (`src/lib/nombres.ts`); este directorio es la
**fuente de datos** y la implementación de referencia en Python.

Todo con stdlib: ni pandas ni openpyxl.

## Puesta a punto (una vez por actualización del INE)

```bash
cd datos
python fetch.py all        # descarga 30 anuales + 22 cohortes y construye data/nombres.db (~9 s + ~2 min)
python fetch.py verify     # 0 problemas esperados
python export_static.py    # data/nombres.db -> ../public/data/nombres/*.json
python -m unittest discover -s tests -t .   # 21 tests de la lógica
```

Idempotente: `data/raw/` cachea los ficheros originales; `--force` los renueva. Cuando
el INE publique 2026 basta `python fetch.py all --force` y volver a exportar.

`data/nombres.db` y `data/raw/` no se versionan (`.gitignore`): se regeneran con estos
scripts. Los JSON de `public/data/nombres/` sí se versionan, porque son lo que se sirve.

## Consulta rápida por consola

```bash
python ask.py "Roberto" 1988 hombre
python ask.py "Roberto" 1988 hombre --estricto   # sin variantes ni menciones al otro sexo
python ask.py "María" 1945 --sexo F --json
```

## Fuentes (todas INE, España)

| Conjunto | Qué es | Granularidad | Cobertura | Cómo se obtiene |
|---|---|---|---|---|
| **D1 anual** | «Nacimientos según el nombre del nacido», datos definitivos | **año** × sexo × nombre | 1996–2025, **top 100** nacional + top 10 por CCAA | `https://www.ine.es/daco/daco42/nombyapel/nomnac{YY}.xlsx` (YY=96..25) |
| **D2 cohortes** | «Frecuencias de nombres» sobre Censos a 1/1/2025 | **década de nacimiento** × sexo × nombre | antes de 1930 y décadas 1930…2020, total nacional y 52 provincias, nombres con frecuencia ≥ 20 | `POST https://www.ine.es/tnombres/formGeneralresult.do?vista=3` (`cmb3=00`, `cmb4=<década>`, `cmb6=1` hombres / `6` mujeres) |
| **D3 contraste** | `nombres_por_fecha.xlsx` | década × sexo | top 50 nacional, top 20 por provincia de nacimiento | `https://www.ine.es/daco/daco42/nombyapel/nombres_por_fecha.xlsx` |
| **D4 contexto** | `nombres_por_edad_media.xlsx`, `nombres_mas_frecuentes.xlsx` | población total (no nacimientos) | — | `.../nombyapel/` |

Portal de la operación: <https://www.ine.es/dyngs/INEbase/operacion.htm?c=Estadistica_C&cid=1254736177009&menu=resultados&idp=1254735572981>

Ninguna fuente no oficial: ni popularidad de buscadores, ni redes, ni webs comerciales.

## Método

1. **Nombre exacto.** Se normaliza como lo almacena el INE: mayúsculas, sin tildes,
   **Ñ preservada**, espacios colapsados (`José-Luis` → `JOSE LUIS`). No se fusionan
   variantes: `ROBERT`, `ROBERTO` y `ROBERTO CARLOS` son entradas distintas.
2. **Puesto histórico.** Si el año tiene tabla anual (1996–2025) y el nombre está en el
   top 100, el puesto es **exacto y anual**. Si no, se usa la **cohorte por década** (D2).
3. **Puesto actual.** Último año publicado (2025): el nombre que ocupa **la misma
   posición y sexo**. Si el puesto supera el top 100, se usa la cohorte 2020-2024 como
   equivalente y se avisa de que ese puesto no está publicado.

### Fiabilidad

| Histórico | Actual | Grado |
|---|---|---|
| anual exacto | anual exacto | **alta** |
| cohorte por década | anual exacto | **media** |
| anual exacto | cohorte 2020-2024 (puesto > 100) | **media-baja** |
| cohorte por década | cohorte 2020-2024 | **baja** |
| puesto ≥ 4999 (corte del aplicativo) | — | **muy baja** |

## Límites conocidos (declarados, no maquillados)

1. **No existe ranking anual oficial de recién nacidos antes de 1996.** Lo más preciso
   es la cohorte por década, que arrastra supervivencia y migración: ordena popularidad,
   no da un puesto anual exacto.
2. **El ranking anual es top 100** (≈50 % de los nacimientos en 2025, ≈72 % en 1997).
3. **El aplicativo de cohortes corta a 5.000 filas**: los nombres con 20–31 personas de
   una década pueden quedar fuera; a partir de ahí el puesto es «muy baja» fiabilidad.
4. **La cohorte 2020 es 2020-2024** (5 años, no 10); la de antes de 1930 agrupa todo lo
   anterior a 1930.
5. **Ranking de nacimientos ≠ ranking de población.** D3 y D4 no se usan para el puesto.
6. **`www.ine.es` sirve la cadena TLS sin el intermedio FNMT**, así que la validación del
   certificado falla. La descarga se hace sin verificar TLS y se compensa con `sha256`
   por fichero, validación estructural y controles contra cifras publicadas
   (`python fetch.py verify`: Mateo 3.142 y Sofía 3.569 en 2025, David 95.397 en la
   cohorte 1980).
7. **Género gramatical**: «Sexo» se refiere al sexo del nombre en el registro, no a la
   identidad de la persona.

## Estructura

```
fetch.py           descarga + parseo + construcción y verificación de la base
ine_common.py      rutas, HTTP, lector XLSX stdlib, normalización de nombres
logic.py           lógica pura: búsqueda, equivalencia, fiabilidad, informe (referencia)
ask.py             CLI (informe o --json)
export_static.py   data/nombres.db -> ../public/data/nombres/*.json
tests/             21 tests de la lógica (sin red)
data/nombres.db    sqlite: annual, annual_totals, cohort, source, meta (no versionado)
```

Esquema:

```sql
annual(year, sex, rank, name, count)          -- D1, top 100
annual_totals(year, sex, births)              -- denominador de D1
cohort(decade, sex, rank, name, count, permil)-- D2, profundo
source(kind, key, url, fetched_at, sha256, bytes)
meta(key, value)                              -- built_at, truncamientos
```
