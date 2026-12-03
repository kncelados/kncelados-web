# H17 — Página «Tu nombre»: equivalencia de puestos entre generaciones

- **Feature**: `h17-nombre-generacional`
- **Rama**: `h17-nombre-generacional` (creada desde `master`)
- **Objetivo**: publicar en `www.kncelados.com` la herramienta de `nombres-ine` como página nativa Astro, con la UI de Kncelados y datos oficiales del INE, para enlazarla desde el podcast.
- **Origen del código**: `C:/Users/rober/projects/nombres-ine` (proyecto Python + React independiente) — se absorbe la parte web; la interfaz React/shadcn **no** se traslada.

## Specs

S1. El enlace público debe permitir que cualquiera pruebe su nombre:
> «Quiero subirlo a una web, aunque sea un Percel o lo que sea más práctico, para que la gente pueda entrar con un enlace y probar su nombre, a ver si su nombre es... bueno, usar la web.»

S2. Debe vivir dentro de la web de Cancelados y ser enlazable desde el podcast:
> «Podemos incluirlo en la web de Cancelados, ya que voy a decirlo en el podcast, que la gente entre y pruebe cuál era su nombre. Vamos a linkarlo con la web de Cancelados y así el enlace será cancelados.com y lo subo a la web y todo.»

S3. El código web se integra en `kncelados-web` y se descarta lo que no se use:
> «si quieres, mueve este proyecto dentro de kncelados-web y eliminamos do lo que no sea necesario, estilos, etc etc. Y usamos la ui de kncelados»

S4. Ningún dato inventado: posiciones del INE, sin recomendaciones ni nombres sugeridos (regla nº1 de `AGENTS.md`; límites declarados del proyecto original: ranking anual solo desde 1996 y solo top 100, cohortes por década antes de eso).

S5. Sin decisiones de diseño nuevas: se reutilizan los patrones existentes del sitio (regla nº2 de `AGENTS.md`), tal como autoriza S3.

## Tasks

| ID | Tarea | Specs | Ruta | Estado |
|---|---|---|---|---|
| T1 | Copiar datos (`public/data/nombres/*.json`, 25 ficheros, 2,7 MB) y lógica pura (`src/lib/nombres.ts`, 510 líneas, sin imports) | S1, S4 | padre | hecho |
| T2 | Página `src/pages/tu-nombre/index.astro` con formulario e isla de cliente usando clases del sitio | S1, S3, S5 | padre | hecho |
| T3 | Verificación: `astro check` 0 errores + build completo + página 200 | S1 | padre | pendiente |
| T4 | Entrada de navegación en `Header.astro` | S2 | padre | pendiente (requiere decisión del usuario: el nav aprobado en F1.2 tiene 5 elementos) |
| T5 | Decidir destino del proyecto `nombres-ine` (mantener como pipeline de datos / absorber / borrar) | S3 | padre | pendiente (decisión del usuario) |

## Log

L1 (usuario, verbatim): «Quiero subirlo a una web, aunque sea un Percel o lo que sea más práctico, para que la gente pueda entrar con un enlace y probar su nombre, a ver si su nombre es... bueno, usar la web.»

L2 (usuario, verbatim): «Podemos incluirlo en la web de Cancelados, ya que voy a decirlo en el podcast, que la gente entre y pruebe cuál era su nombre. Vamos a linkarlo con la web de Cancelados y así el enlace será cancelados.com y lo subo a la web y todo. Mira, el proyecto se llama, está en rover, el proyecto se llama Cancelados Web.» + «en kncelados.com»

L3 (usuario, verbatim): «si quieres, mueve este proyecto dentro de kncelados-web y eliminamos do lo que no sea necesario, estilos, etc etc. Y usamos la ui de kncelados»

L4 (decisión del usuario, ruta): entre las tres opciones planteadas eligió «A: página nativa en kncelados-web».

L5 (evidencia, exploración): `src/lib/nombres.ts` del proyecto original no tiene imports ni dependencias de navegador (`grep -nE "window|document|localStorage|navigator|import "` vacío): la lógica es portable sin reescritura. Datos: `annual` 1996–2025 (top 100 por sexo), cohortes 1920…2020 por década.

## Evidencia

- T1 en `610a8ac` (datos + lógica) y T2 en `f357424` (página). `astro check`: 0 errores, 0 avisos; `bun run build` completo (24 s); `/tu-nombre/index.html` prerenderizado y 25 JSON copiados a `.vercel/output/static/data/nombres`.
- Consulta real contra los datos portados (bun, fetch sustituido por lectura de disco): `Roberto 1988 hombre` → puesto histórico 32 (cohorte 1980) → actual `JAVIER` (anual), fiabilidad media; `Mateo 2025 hombre` → 1 → `MATEO`, alta; `ZZZZ` → 404; año de 2 cifras → 400.
- Verificación en navegador **no disponible** en esta sesión (el servidor MCP de navegador rechaza la conexión en `127.0.0.1:9223`). Falta la revisión visual del usuario.
