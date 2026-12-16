# Rediseño editorial de la vista de analíticas (panel de redes KNCELADOS)

- **Feature**: `analytics-redesign` — solo presentación: shell con sidebar, KPIs con gráficos integrados, tabla con progresos/sparklines, gráficos principales y cuadrícula de publicaciones destacadas.
- **No toca**: `src/lib/analytics/*` (cálculo, periodos, demo), middleware, auth, ni `/analytics/login`.
- **Estado**: implementado y verificado en el árbol de trabajo (sin commits).

## Specs

S1. Alcance: solo presentación, sin inventar datos ni cambiar la lógica de negocio.
> «No inventes datos reales ni cambies la lógica de negocio: conserva el estado actual de "Datos de ejemplo", rangos (`7d`, `30d`, `90d`, `Personalizado`), modo `Solo lectura` y los datos de ejemplo existentes salvo donde se indique añadir columnas o etiquetas visuales de apoyo.»
> «Revisa el código antes de editar: inspecciona primero los componentes, estilos, librerías de gráficos y rutas actuales de analíticas para reutilizar lo que ya existe y mantener la consistencia del proyecto.»

S2. Estética dark editorial.
> «Estética dark mode editorial / estudio de audio: fondo oscuro profundo (`#03030A` o los tokens de color ya definidos en el proyecto), superficies oscuras con bordes sutiles, acentos en magenta/rosa (`#FF2E93` / `#EC4899` o los acentos ya usados en la app), púrpura y verde/rojo semánticos para variaciones.»

S3. Barra lateral izquierda.
> «Añade una **barra lateral izquierda fija/colapsable** en escritorio con la marca `[ KNCELADOS ]` y un icono de onda de audio/ecualizador en la cabecera.»
> «Incluye las secciones de navegación: **Analítica** (activa), **Contenido**, **Audiencia**, **Monetización**, **Campañas** y **Ajustes**.»
> «En la parte inferior del sidebar, muestra el estado de **Solo lectura** y el badge de **Datos de ejemplo**, junto al botón de salir/acción.»

S4. Barra superior del área principal.
> «En la **barra superior** derecha del área principal, organiza los selectores de rango temporal (`7d`, `30d`, `90d`, `Personalizado`), el botón **Exportar Reporte** y el botón destacado **Insights con IA** con icono de destellos.»
Decisión del usuario (L2): **no se pinta ningún botón de IA**. `Exportar Reporte` sí, y debe funcionar con los datos ya calculados (CSV en cliente).

S5. Cabecera y 4 tarjetas de KPI.
> «Mantén el título **Resumen de redes** y el subtítulo con el rango de fechas, hora de actualización y `Datos de ejemplo`.»
> «Rediseña las **4 tarjetas de KPI** superiores con gráficos integrados más ricos y legibles:»
> «1. **Seguidores Totales** (`1.271.000`, `-6,2%`): curva suave con área degradada y punto destacado, más una nota corta al pie (ej. tendencia en plataformas tradicionales).»
> «2. **Nuevos Seguidores** (`-84.464`, `+0,7%`): gráfico de línea con área en verde/púrpura y pequeños indicadores de plataforma en la base (TikTok, Spotify, YouTube).»
> «3. **Visualizaciones de Video** (`52,37 M`, `-2,2%`, con referencia a escuchas de audio en Spotify): visualización tipo onda/ecualizador o área con picos para darle identidad de podcast.»
> «4. **Publicaciones / Impacto** (`343`, `+21,2%`): anillo/donut de progreso a la izquierda y matriz/mapa compacto de actividad por días de la semana (`L M X J V S D`) a la derecha.»
Las cifras de la imagen son referencia visual: se renderizan **siempre** los valores que ya calcula `view.summary[]` (demo determinista).

S6. Tabla "Rendimiento por plataforma".
> «Mantén las filas de **Instagram**, **TikTok**, **YouTube**, **Facebook** y **Spotify** con sus iconos y métricas base.»
> «Mejora la lectura visual añadiendo:»
> «- **Mini barras de progreso** horizontales bajo las cifras de reproducciones y alcance.»
> «- **Mini sparklines** (gráficos de línea diminutos) por fila en la columna de tendencia/actividad.»
> «- Una columna o etiqueta clara de **Mejor formato / Engagement** (ej. *Mejor formato: Reels*, *Mejor formato: Shorts*, *Mejor formato: Audio*) manteniendo el chevron (`>`) para navegar al detalle de cada plataforma si ya existe esa interacción.»

S7. Gráficos principales.
> «**Evolución de Seguidores**: mantén el selector de plataforma, mejora la línea y el área de tendencia y soporta tooltips/marcadores claros sobre puntos clave del periodo.»
> «**Vistas de video**: añade controles rápidos arriba a la derecha (ej. alternar entre vista de video/audio o por red) y mejora las barras verticales con una línea de referencia/media visible si aplica.»

S8. Sección inferior "Publicaciones Destacadas & Contenido Top".
> «Organiza las publicaciones destacadas en **tarjetas en cuadrícula (2 columnas en escritorio)** en lugar de una lista estrecha de una sola columna.»
> «Cada tarjeta debe incluir thumbnail/preview visual a la izquierda, plataforma, título del clip (ej. *Clip: confesiones del grupo de WhatsApp*, *Clip: respuestas del Knsultorio*), métricas clave (`visualizaciones`, `me gusta`, `comentarios`, `compartidos`, `Engagement`) y acciones rápidas/iconos a la derecha.»

S9. Entregables.
> «1. Explica brevemente qué archivos vas a tocar o crear.»
> «2. Implementa los cambios de forma limpia, modular y responsive (adaptándose bien a móvil y escritorio).»
> «3. Al terminar, resume qué quedó implementado, qué datos siguen siendo de ejemplo y si hace falta ajustar algún componente o librería.»

S10. No romper nada existente (extensión de S1 a los estados ya implementados): rangos como enlaces GET (`?period=` y `from`/`to`), ordenación de la tabla, filtro/orden y "Ver todas (n)" de publicaciones, demografía y su `<details>`, "Sin datos para este periodo", "Sin comparativa", `—` en huecos, `Datos de ejemplo`, `Solo lectura`, cierre de sesión, y `bun test` + `bun run build` en verde.

## Tasks

| ID | Tarea | Specs | Ruta | Commit | Estado |
|---|---|---|---|---|---|
| T1 | Shell privado: sidebar (`Sidebar.astro`) con marca, icono de onda, secciones y pie (solo lectura + datos de ejemplo + salir); `AnalyticsLayout.astro` con grid sidebar+contenido; rutas placeholder `/analytics/{contenido,audiencia,monetizacion,campanas,ajustes}` | S3, S9, S10 | por asignar | sin commit | hecho |
| T2 | Barra superior: `PeriodSelector` reubicado, botón `Exportar Reporte` con export CSV real de los datos ya calculados (payload JSON ampliado en `index.astro`), sin botón de IA | S4, L2 | por asignar | sin commit | hecho |
| T3 | 4 tarjetas KPI rediseñadas: curva con punto destacado, línea verde/púrpura con indicadores de plataforma, onda/ecualizador, donut + matriz `L M X J V S D` | S5 | por asignar | sin commit | hecho |
| T4 | Tabla de plataformas: barras de progreso en reproducciones/alcance, sparkline por fila, etiqueta `Mejor formato: X` derivada de `view.posts`, chevron y ordenación intactos | S6 | por asignar | sin commit | hecho |
| T5 | Gráficos principales: evolución con marcadores/tooltips, vistas con control rápido y línea de media | S7 | por asignar | sin commit | hecho |
| T6 | Publicaciones destacadas en cuadrícula 2 columnas con thumbnail/preview, métricas y acciones laterales | S8 | por asignar | sin commit | hecho |
| T7 | Tokens y responsive (móvil/tablet/escritorio), `bun test` y `bun run build` en verde | S2, S9, S10 | por asignar | sin commit | hecho |

## Log

L1 (pedido del usuario, verbatim):

> Actúa como un desarrollador frontend senior y diseñador UI/UX. Necesito que rediseñes y amplíes la vista actual de analíticas de redes del podcast **KNCELADOS** para que se parezca a la imagen de referencia adjunta, manteniendo la coherencia con el código existente del repositorio y sin romper datos, filtros ni estados.
>
> ### 1. Principios clave y restricciones
> - **No inventes datos reales ni cambies la lógica de negocio**: conserva el estado actual de "Datos de ejemplo", rangos (`7d`, `30d`, `90d`, `Personalizado`), modo `Solo lectura` y los datos de ejemplo existentes salvo donde se indique añadir columnas o etiquetas visuales de apoyo.
> - **Revisa el código antes de editar**: inspecciona primero los componentes, estilos, librerías de gráficos y rutas actuales de analíticas para reutilizar lo que ya existe y mantener la consistencia del proyecto.
> - **Estética dark mode editorial / estudio de audio**: fondo oscuro profundo (`#03030A` o los tokens de color ya definidos en el proyecto), superficies oscuras con bordes sutiles, acentos en magenta/rosa (`#FF2E93` / `#EC4899` o los acentos ya usados en la app), púrpura y verde/rojo semánticos para variaciones.
>
> ### 2. Estructura y cambios visuales a implementar
>
> #### A. Navegación lateral izquierda + barra superior
> - Añade una **barra lateral izquierda fija/colapsable** en escritorio con la marca `[ KNCELADOS ]` y un icono de onda de audio/ecualizador en la cabecera.
> - Incluye las secciones de navegación: **Analítica** (activa), **Contenido**, **Audiencia**, **Monetización**, **Campañas** y **Ajustes**.
> - En la parte inferior del sidebar, muestra el estado de **Solo lectura** y el badge de **Datos de ejemplo**, junto al botón de salir/acción.
> - En la **barra superior** derecha del área principal, organiza los selectores de rango temporal (`7d`, `30d`, `90d`, `Personalizado`), el botón **Exportar Reporte** y el botón destacado **Insights con IA** con icono de destellos.
>
> #### B. Cabecera y 4 tarjetas de KPI superiores
> - Mantén el título **Resumen de redes** y el subtítulo con el rango de fechas, hora de actualización y `Datos de ejemplo`.
> - Rediseña las **4 tarjetas de KPI** superiores con gráficos integrados más ricos y legibles:
>   1. **Seguidores Totales** (`1.271.000`, `-6,2%`): curva suave con área degradada y punto destacado, más una nota corta al pie (ej. tendencia en plataformas tradicionales).
>   2. **Nuevos Seguidores** (`-84.464`, `+0,7%`): gráfico de línea con área en verde/púrpura y pequeños indicadores de plataforma en la base (TikTok, Spotify, YouTube).
>   3. **Visualizaciones de Video** (`52,37 M`, `-2,2%`, con referencia a escuchas de audio en Spotify): visualización tipo onda/ecualizador o área con picos para darle identidad de podcast.
>   4. **Publicaciones / Impacto** (`343`, `+21,2%`): anillo/donut de progreso a la izquierda y matriz/mapa compacto de actividad por días de la semana (`L M X J V S D`) a la derecha.
>
> #### C. Tabla "Rendimiento por plataforma"
> - Mantén las filas de **Instagram**, **TikTok**, **YouTube**, **Facebook** y **Spotify** con sus iconos y métricas base.
> - Mejora la lectura visual añadiendo:
>   - **Mini barras de progreso** horizontales bajo las cifras de reproducciones y alcance.
>   - **Mini sparklines** (gráficos de línea diminutos) por fila en la columna de tendencia/actividad.
>   - Una columna o etiqueta clara de **Mejor formato / Engagement** (ej. *Mejor formato: Reels*, *Mejor formato: Shorts*, *Mejor formato: Audio*) manteniendo el chevron (`>`) para navegar al detalle de cada plataforma si ya existe esa interacción.
>
> #### D. Gráficos principales ("Evolución de Seguidores" y "Vistas de video")
> - **Evolución de Seguidores**: mantén el selector de plataforma, mejora la línea y el área de tendencia y soporta tooltips/marcadores claros sobre puntos clave del periodo.
> - **Vistas de video**: añade controles rápidos arriba a la derecha (ej. alternar entre vista de video/audio o por red) y mejora las barras verticales con una línea de referencia/media visible si aplica.
>
> #### E. Sección inferior ("Publicaciones Destacadas & Contenido Top")
> - Organiza las publicaciones destacadas en **tarjetas en cuadrícula (2 columnas en escritorio)** en lugar de una lista estrecha de una sola columna.
> - Cada tarjeta debe incluir thumbnail/preview visual a la izquierda, plataforma, título del clip (ej. *Clip: confesiones del grupo de WhatsApp*, *Clip: respuestas del Knsultorio*), métricas clave (`visualizaciones`, `me gusta`, `comentarios`, `compartidos`, `Engagement`) y acciones rápidas/iconos a la derecha.
>
> ### 3. Entregables esperados
> 1. Explica brevemente qué archivos vas a tocar o crear.
> 2. Implementa los cambios de forma limpia, modular y responsive (adaptándose bien a móvil y escritorio).
> 3. Al terminar, resume qué quedó implementado, qué datos siguen siendo de ejemplo y si hace falta ajustar algún componente o librería.

L2 (comandos de parada / decisiones del usuario, verbatim):

- «Crear rutas placeholder /analytics/contenido, etc.» → las 5 secciones sin ruta propia navegan a `/analytics/<slug>` con el mismo layout privado y un estado vacío honesto ("En construcción").
- «no pongas boton de ia» → no se renderiza ningún botón de IA ni panel de insights. El botón de la imagen queda fuera de alcance.
- «como de dificil y costoso sería incluirlo?» → respondido; sin backend de IA ni SDK en el repo, se descarta en esta entrega.

L3 (decisiones técnicas del orquestador, sin datos nuevos):

- `Mejor formato: X` se **deriva** de `view.posts` (tipo de publicación con más visualizaciones por plataforma en el periodo, etiqueta de `POST_TYPE_LABELS`); si no hay datos, se muestra `—`. No se escribe ninguna tabla de formato a mano.
- `Exportar Reporte` genera un CSV en cliente con el resumen y la tabla de plataformas ya calculados en servidor (mismo payload JSON que usan los gráficos, ampliado).
- Los posts de demo tienen `thumbnail: null` y `url: null`: la tarjeta muestra un preview generado (icono/tipo) y el icono de enlace se pinta deshabilitado cuando no hay URL; nunca se inventa una imagen ni un enlace.
- Acento magenta `#EC4899` como token nuevo (`--an-accent-magenta`) para el punto destacado del KPI y el botón de exportar; nada de neón ni sombras exageradas, coherente con la estética existente.

L4 (cierre, evidencia observada):

- Implementación (working tree, sin commitear): shell con `Sidebar.astro` + `AnalyticsLayout.astro` + `Header.astro` como top bar, 5 rutas placeholder (`contenido`, `audiencia`, `monetizacion`, `campanas`, `ajustes`), `SummaryCards.astro` con KPI integrados (curva+ punto, área+iconos de plataforma, ecualizador, anillo+matriz L M X J V S D), `PlatformTable.astro` con medidores/sparkline/`Mejor formato: X`, `OverviewCharts.astro` con control rápido Vídeo/Audio, `PostRow.astro` + `TopPosts.astro` en cuadrícula de 2 columnas, `analytics-client.ts` con exportación CSV real (`initReportExport`), y `analytics.css` con ~850 líneas nuevas y tokens `--an-accent-magenta: #ec4899`.
- Verificación propia: `bun test` → 184 pass / 0 fail (13 archivos, incluido el nuevo `src/lib/analytics/ui.test.ts` con 11 tests de regresión de los helpers); `bun run build` (astro check + build) → Complete!; HTML renderizado con sesión firmada vía proxy local → 200 en `/analytics`, sidebar + "Exportar Reporte" + 5 "Mejor formato" + `Datos de ejemplo` + `Solo lectura`, y 0 marcado/botón de IA (la única aparición de "Insights" es una nota heredada de Facebook en `demo.ts`).
- Verificación independiente (`gentle-ai-verify`, Risk item 6): PASS en S1–S10 sin cambios en métricas/demo/store/period/auth/api/middleware; `buildSparklineGeometry` mantiene `linePath`/`areaPath` idénticos a baseline y solo añade `points`.
- No verificado: click-through en navegador real (Edge headless abortó y el servidor MCP de navegador devolvió `socket hang up` en este entorno). Queda para revisión visual del usuario.
- Ruido preexistente del workspace no tocado: `datos/**/__pycache__` borrados y `undefined/` sin trackear.

L5 (petición del usuario): «lo de resumen de redes puede estar en destacado en una caja que una todo?» → eligió la opción «Caja que envuelve toda la vista».

- S11: la vista entera vive dentro de un panel destacado `.an-view`; su cabecera `.an-view-head` (título + subtítulo + controles de rango y Exportar Reporte) va separada por una línea y con acento degradado magenta/púrpura. El slot `toolbar` del layout pasa de la barra superior a la cabecera del panel; `Header.astro` solo pinta el bloque derecho si recibe contenido. Aplicado a las 8 páginas privadas (índice, detalle de plataforma y 5 placeholders) mediante los slots `head` y `toolbar`.
- Evidencia: `bun test` 184 pass / 0 fail; `bun run build` Complete!; HTML servido (dev del usuario en `[::1]:4321`) → 200 en `/analytics`, `/analytics/tiktok` y `/analytics/contenido` con `.an-view`, `.an-view-head` y `.an-view-tools` presentes.
