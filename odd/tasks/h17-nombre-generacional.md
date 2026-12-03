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
| T4 | Entrada «Tu nombre» en `navLinks` de `Header.astro` | S2 | padre | hecho |
| T5 | Decidir destino del proyecto `nombres-ine` | S3 | usuario | hecho: absorber todo en kncelados-web |
| T6 | Absorber el pipeline de datos en `datos/` y reapuntar `export_static.py` a `public/data/nombres` | S3 | padre | hecho |
| T7 | Descartar lo que ya no se usa: `ui/` (React), `web.py`, `tests/test_web.py`, `tests/test_static.py`, `tests/test_bundle_integrity.py`, `scripts/check_parity.py`, `netlify.toml`, `vercel.json`, `*.bat` | S3 | padre | hecho (no se copiaron) |
| T9 | Rehacer la UI: título, texto, fila nacimiento+sexo, toggle, error a todo el ancho, fuente resumida, animación de calculando, resultado con el nombre grande y detalle sin Boldonse | S6 | padre | hecho |
| T8 | Confirmar borrado del directorio original `C:/Users/rober/projects/nombres-ine` | S3 | usuario | hecho: contenido borrado; el directorio vacío queda bloqueado por ser el cwd de la sesión |

## Log

L1 (usuario, verbatim): «Quiero subirlo a una web, aunque sea un Percel o lo que sea más práctico, para que la gente pueda entrar con un enlace y probar su nombre, a ver si su nombre es... bueno, usar la web.»

L2 (usuario, verbatim): «Podemos incluirlo en la web de Cancelados, ya que voy a decirlo en el podcast, que la gente entre y pruebe cuál era su nombre. Vamos a linkarlo con la web de Cancelados y así el enlace será cancelados.com y lo subo a la web y todo. Mira, el proyecto se llama, está en rover, el proyecto se llama Cancelados Web.» + «en kncelados.com»

L3 (usuario, verbatim): «si quieres, mueve este proyecto dentro de kncelados-web y eliminamos do lo que no sea necesario, estilos, etc etc. Y usamos la ui de kncelados»

L4 (decisión del usuario, ruta): entre las tres opciones planteadas eligió «A: página nativa en kncelados-web».

L5 (evidencia, exploración): `src/lib/nombres.ts` del proyecto original no tiene imports ni dependencias de navegador (`grep -nE "window|document|localStorage|navigator|import "` vacío): la lógica es portable sin reescritura. Datos: `annual` 1996–2025 (top 100 por sexo), cohortes 1920…2020 por década.

L6 (usuario, decisión): ante la pregunta «¿Cómo se llega a /tu-nombre desde la web?» eligió «Añadir «Tu nombre» al menú».

L7 (usuario, decisión): ante la pregunta «¿Qué hacemos con el proyecto original nombres-ine?» eligió «Absorberlo todo en kncelados-web».

L8 (criterio de absorción): el pipeline de datos en Python se conserva (`fetch.py`, `ine_common.py`, `logic.py`, `ask.py`, `export_static.py`, `tests/test_logic.py`) porque es lo único que regenera la base cuando el INE publique 2026; la interfaz React (`ui/`), el servidor local (`web.py`), el export de Netlify/Vercel y el script de paridad TS↔Python se descartan porque la web resultante es una página Astro y el runtime es `src/lib/nombres.ts`.

L9 (evidencia, absorción): `cd datos && python -m unittest discover -s tests -t .` → 21 tests OK; `python export_static.py` regenera los 25 JSON en `public/data/nombres/` con **cero diferencias** respecto a los copiados (`git status` sin cambios).


## Evidencia

- T1 en `610a8ac` (datos + lógica) y T2 en `f357424` (página). `astro check`: 0 errores, 0 avisos; `bun run build` completo (24 s); `/tu-nombre/index.html` prerenderizado y 25 JSON copiados a `.vercel/output/static/data/nombres`.
- Consulta real contra los datos portados (bun, fetch sustituido por lectura de disco): `Roberto 1988 hombre` → puesto histórico 32 (cohorte 1980) → actual `JAVIER` (anual), fiabilidad media; `Mateo 2025 hombre` → 1 → `MATEO`, alta; `ZZZZ` → 404; año de 2 cifras → 400.
- Verificación en navegador **no disponible** en esta sesión (el servidor MCP de navegador rechaza la conexión en `127.0.0.1:9223`). Falta la revisión visual del usuario.

L10 (usuario, decisión): ante «¿Qué hago con el proyecto original nombres-ine?» eligió «Borrarlo ya», y ante «¿Cómo llegamos a producción?» eligió «Merge en master y te lo dejo listo».

L11 (evidencia, borrado): antes de borrar se comprobó que `fetch.py`, `ine_common.py`, `logic.py`, `ask.py`, `tests/*` y `LEEME-WINDOWS.md` son **idénticos** (`cmp`) y que `data/nombres.db` coincide en tamaño (7.888.896 bytes). En `export_static.py` las únicas diferencias son la ruta `OUT` y el docstring. El contenido del proyecto original se borró; el directorio vacío no se puede eliminar mientras sea el `cwd` de la sesión (`Device or resource busy`).

L12 (evidencia, merge): `h17-nombre-generacional` fusionada en `master` con `--no-ff` (merge `c5024e9`); `git diff --stat master h17-nombre-generacional` → 0 líneas, es decir, master contiene exactamente el árbol ya verificado.

L13 (usuario, verbatim, encargo de UI): «Vale, que la sección se llame tu nombre hoy, el texto descriptivo que ponga cuál sería tu nombre si nacieras hoy. En año de nacimiento y sexo en móvil, yo creo que podrían compartir fila, siendo más estrechitos, y en vez de año de nacimiento poner nacimiento y así ocupará menos. Y el check de modo estricto pondría solo nombre exacto con el check y que sea más un pulsador que se queda o un toggle, que sea un toggle. Y una vez le das averiguar el mensaje de no figura en los datos que ocupe todo el ancho en móvil, la fuente la resumiría. Y luego cuando pones un nombre correcto, por ejemplo pongo el mío, calla como una pequeña animación de calculando y te ponga, se borra el formulario o se... Sí, que se borre el formulario y ponga el nombre grande que hubieras tenido y luego la información es más pequeño. Y en la info no usar la boldonse porque ocupa demasiado.»

L14 (evidencia, UI): `astro check` 0 errores, build exit 0; utilidades generadas y comprobadas en el CSS compilado: `.peer-checked\:translate-x-5:is(:where(.peer):checked~*)`, `.peer-checked\:bg-knc-600:is(...)`, `.animate-bounce`, `.sm\:w-auto`. Servido en dev con «Tu nombre hoy», «Nacimiento», «Solo nombre exacto», «Calculando…» y el toggle presente.

L15 (decisión de alcance): la entrada del menú sigue siendo «Tu nombre» (etiqueta aprobada explícitamente al añadirla); solo cambia el nombre de la sección y el `<title>`.

## Specs (ampliación)

S6. Encargo literal de UI en L13: título «Tu nombre hoy»; descripción con la idea de «cuál sería tu nombre si nacieras hoy»; nacimiento y sexo en la misma fila con la etiqueta corta «Nacimiento»; toggle «Solo nombre exacto»; error a todo el ancho en móvil; nota de fuentes resumida; animación de «Calculando…» y sustitución del formulario por el nombre grande del resultado, con el detalle más pequeño y **sin Boldonse** en la información.

L16 (usuario, verbatim): «elimina toda la info innecesaria»

L17 (criterio aplicado en el resultado): se queda el nombre grande, la fiabilidad, la frase que lo explica, una ficha de tres datos (tu nombre, nacimiento, puesto de entonces), los avisos del INE cuando existen, los enlaces de fuente y los dos botones. Se eliminan las cuatro tablas de vecinos, la línea de variantes y las filas de sexo, ranking actual y país.

L18 (usuario, verbatim): «Me gustaba lo que salía antes, que salía información, pero salía un montón de información. Aquí me gustaría que saliera en una columna nombre, fecha de nacimiento y el puesto que tenía, quitando el de corte nacidos en 2015. Eso lo quitas. Dame la fecha que creas, aunque el dato no sea absolutamente correcto. Y luego en la columna a la derecha que ponga tu nombre hoy, el que sea. si hubieras nacido en 2025 y el puesto también que está y que salga dos nombres con el puesto más arriba dos abajo como que vieras el nombre que estaba más cerca un par de nombres que estaban más cerca por arriba y por abajo y los puestos que estaban por arriba y por abajo y luego también si crees que podrías poner gráficos y cosas así que añadan a la respuesta estaría guay»

L19 (qué se hizo): resultado en dos columnas (Entonces / Tu nombre hoy) con nombre, nacimiento y puesto; dos vecinos por arriba y dos por abajo en cada columna (el payload ya trae los 2 más cercanos, en orden ascendente); etiqueta de cohorte eliminada; gráfico de barras comparando el peso por mil entonces/hoy. Se mantiene la fiabilidad, la frase-resumen, los avisos y «Probar otro nombre». El nacimiento se muestra como año, sin inventar día ni mes; falta la decisión del usuario si quiere una fecha completa.

L20 (usuario, verbatim): «Vale, en la columna de la izquierda no pongas por encima y por debajo, sino pon rover con el puesto 251 y luego que por arriba haya dos nombres más y por abajo dos nombres más con sus posiciones. Quítalo de entonces rover, nacimiento, puesto, quita eso, simplemente pon la lista y que ponga. En este caso, ¿vale? Que he puesto Robert, es el puesto 251, pues que salga el mío en el medio y por arriba, más pequeño, 250 Luis Carlos, 249 José Joaquín. Y por abajo, 252, Samir, 253, Manuel Ángel. Y lo mismo en la derecha, que no sé por qué aquí no salen los nuevos de 2025.»

L21 (usuario, verbatim): «en el formulario quita lo de nombre exacto, que sea asi por defecto»

L22 (causa del fallo de la derecha): `src/lib/nombres.ts:412` devolvía `{ antes: [], despues: [] }` cuando el puesto actual caía fuera del top 100 (tier cohorte), mientras `datos/logic.py:221` calcula vecinos siempre. Corregido: ahora usa `neighbours("cohort", current.decade ?? PROXY_DECADE, ...)`. Evidencia: `Robert 1988` derecha antes `[[249,"IZEI",482],[250,"VICENTE",478]]` después `[[252,"ARON",464],[253,"DANEL",461]]`, y la izquierda coincide con los nombres que dio el usuario.

L23 (cambios): columnas convertidas en listas de ranking con el nombre propio destacado en el centro; se eliminan los rótulos «Entonces», «Nacimiento» y «Puesto» (queda solo el año como kicker); el modo estricto pasa a ser fijo y desaparece el toggle del formulario.

