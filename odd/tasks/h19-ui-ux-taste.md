# H19 — UI/UX pública con taste-skill (unidades 1+2)

- **Feature**: `h19-ui-ux-taste`
- **Rama**: `h19-ui-ux-taste` (creada desde `master`)
- **Objetivo**: corregir los defectos objetivos que la auditoría de `design-taste-frontend` v2.5.1 encontró en la web pública, sin cambiar la estética aprobada por el usuario.
- **Herramienta**: `design-taste-frontend` (Leonxlnx/taste-skill v2.5.1, ya instalada en `~/.agents/skills/design-taste-frontend`). Auditoría con `consistency.mjs --quick --widths 1440,390` sobre las páginas prerenderizadas de `dist/client/`.

## Specs

S1. Accesibilidad de foco y teclado (transversal, todas las páginas):
> FAIL focus-ring  `.focus\:outline-none:focus`  (aparece en /, /podcast, /contacto, /descargas, /tu-nombre, /kncine-awards, /mystery)
> FAIL focus-visible  (enlaces de nav, tarjetas de episodios, botones, footer)
> WARN skip-link  a#header-logo
El anillo de foco debe ser visible y coherente con el tema; sin quitar el estilo de otros estados.

S2. Menú de navegación (Header compartido):
> FAIL tilt  button#menu-btn  "[MENU]"  (todas las páginas)
> WARN tap-size  button#menu-btn  "a 83x32px tap target: under the 44px a phone needs"
> FAIL text-contrast  span#menu-bracket-l  "["  (todas las páginas)
> FAIL text-contrast  nav … li:nth-of-type(1) > a  "INICIO"  (/ y /tu-nombre, /mystery)
> FAIL a11y-name  a#header-logo  (todas las páginas)
Botón ≥44 px de alto sin giro; corchetes y enlaces con contraste suficiente; logo con nombre accesible.

S3. Textos pegados (copy real roto):
> FAIL run-on  h2  "METE TU MARCAEN LA CONVERSACIÓN"  (/)
> FAIL run-on  h2  "QUÉ PODEMOSHACER JUNTOS"  (/contacto)
Restaurar el espacio perdido entre las dos partes del titular.

S4. Miniaturas de YouTube rotas (/ y /podcast):
> FAIL empty-visual / visual-empty  picture > img  "maxresdefault.jpg"  (8-10 tarjetas por página)
Algunos vídeos no tienen miniatura `maxresdefault.jpg`; la card se ve vacía. Añadir fallback a `hqdefault.jpg` (siempre existe) sin inventar URLs.

S5. Contraste de texto (tarjetas y botones):
> FAIL text-contrast  a.bg-knc-600  "COMPRAR EN AMAZON"  (/), "DESCARGAR PDF"  (/descargas), "VOLVER AL INICIO"  (/kncine-awards)
> FAIL contrast  "13 de junio", a "VER"  (/)
> FAIL text-contrast  "De vez en cuando salimos del estudio a q…"  (/), "Colaboramos con marcas…"  (/contacto)
> WARN contrast  "SOLD OUT"  (/)
Subir el contraste sin cambiar la paleta corporativa (knc-600 sigue siendo el acento).

S6. Desbordes y cortes (/, 390 px):
> FAIL spill  img  "Taza Kncelados" (scale-150), "Libro Mystery" (book-float), h1 "KNCELADOS" (hero)
> FAIL off-viewport  img  "zeemo.svg" / "Temu" (carrusel de logos, w-screen)
> WARN cut-text / FAIL spill  a  "VER PODCAST"  (botón del hero a 390 px)
> FAIL flush  div#image-container > img  "knsultorio-bg.webp"
Nada debe salir de su marco ni de la pantalla; el corte del botón en móvil se corrige.

S7. Etiquetas y nombres accesibles de medios:
> FAIL img-alt  img  "knsultorio-bg.webp"  (/)
> FAIL a11y-name  a  (5 botones de reproducción rápida en los sliders de episodios)
Alt/aria-label en lo que falta; los botones de reproducción anuncian el episodio.

S8. Contenido /mystery:
> FAIL placeholder  li#id_todo-al-rojo-no  "TODO AL ROJO, NO ? PÁGINA 75"
> FAIL field-label  form#search-form > input  (buscador sin etiqueta)
Corregir el marcador literal y dar label accesible al buscador.

S9. Restricciones:
> «No modifiques el diseño ni el funcionamiento de la web pública» (brief original del proyecto) — las correcciones no cambian paleta, tipografía, estructura de secciones ni copy aprobado; solo lo listado arriba.
> Las unidades 3 (ritmo de secciones, apariciones escalonadas, visuales en Números, tamaño de productos) quedan FUERA de este hito, pendientes de decisión del usuario.

## Tasks

| ID | Tarea | Specs | Ruta | Commit | Estado |
|---|---|---|---|---|---|
| T1 | Transversal: anillo de foco global visible, botón de menú ≥44px sin tilt, contraste de corchetes y nav, logo con nombre accesible, skip link, espacios de S3 | S1, S2, S3 | writer A | c41568a | hecho |
| T2 | Medios y contenido: fallback de miniaturas YouTube, alt/aria de S7, contrastes de S5, desbordes de S6, marcador y label de S8 | S4, S5, S6, S7, S8 | writer B | c41568a | hecho |
| T3 | Rebuild + re-auditoría con consistency de las páginas afectadas + correcciones residuales pequeñas | S1-S8 | padre | 30e2ce9 | hecho |
| T4 | Commits por unidad, ROADMAP/ARCHITECTURE, informe final con antes/después | — | padre | c41568a | hecho |

## Log

L1 (usuario, verbatim):
> «puedes instalar la taste skill de github y mejorar la ui/ux de la web?»

L2 (2026-12-15): El skill ya estaba instalado y era la última versión de GitHub (v2.5.1, `Leonxlnx/taste-skill`); no hizo falta instalar nada. El usuario eligió auditar el resto de páginas antes de decidir, y después aprobó ejecutar las unidades 1+2 (transversal + medios/contenido), dejando la unidad 3 pendiente.

L3 (evidencia de auditoría, `consistency.mjs --quick --widths 1440,390` sobre `dist/client`):
- `/`: 120 FAIL / 50 WARN · `/podcast`: 62/19 · `/contacto`: 41/10 · `/descargas`: 26/7 · `/tu-nombre`: 28/5 · `/kncine-awards`: 27/5 · `/mystery`: 27/16.
- Detalle por finding con selector y crop en `.taste-skill/quick.log` y `.taste-skill/audit-resto.log`.
- `copy-lint`: 0 FAIL en todas; WARN de exclamaciones en copy de episodios (copy del brief, se respeta).

L4 (cierre de la unidades 1+2, 2026-12-15):
- Resultado medido (1440px, `consistency.mjs --quick`): home 120→56 FAIL (y 390px: 35→15 WARN), podcast 62→50, contacto 41→35, descargas 26→23, kncine-awards 27→22, mystery 27→22, tu-nombre 28→24.
- Clearados en home: a11y-name, img-alt, tap-size, off-viewport, contrast, empty-area, section-tile, product-shown, photo-repeat, visual-empty (miniaturas), focus-ring.
- Decisión del usuario (opción A): solo los 5 enlaces del mapa del sitio del pie pasan a texto claro; el resto del pie rojo (©, iconos) queda como está y se registra la excepción de contraste 3.79:1.
- Residuales deferidos a la unidad 3 (decisión del usuario): ritmo de secciones (section-height/one-section/hero-screen), titulares sin sustantivo (copy-headline/heading-scale/run-on por dos partes de color), apariciones escalonadas (top-stagger), tilt estáticos aprobados (Knsultorio h2, Taza, contacto), visuales en "Nuestros números" y tamaño de productos en /descargas.
- Heurísticas del checker documentadas sin arreglo: logo del hero (el spill lo causa el carrusel decorativo detrás), imágenes fuera del viewport del slider (lazy + fuera de pantalla) y focus-visible en enlaces dentro del slider (posible recorte del anillo por overflow).
- Título de Mystery «Todo al rojo, no» (antes «Todo al rojo, no ?»): confirmar copy exacto con el usuario.
- La rama incluye desde el 2026-12-15 el merge de `feature/kncelados-analytics` (decisión de trabajo local para poder servir /analytics y las correcciones a la vez; `master` sigue intacto hasta decisión de merge del usuario).
