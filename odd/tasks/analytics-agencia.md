# Panel privado /analytics para la agencia (v2: 3 secciones, filtro compartido, contenido y audiencia)

- **Feature**: `analytics-agencia` — segunda iteración sobre el rediseño en curso (`odd/tasks/analytics-redesign.md`, diff local sin commitear que se conserva).
- **Alcance**: navegación de agencia (3 secciones), filtro de plataforma compartido, Resumen priorizado con series comparables, Contenido (Clips/Episodios) y Audiencia sobre demografía existente.
- **No toca**: autenticación, permisos, `src/pages/api/**`, `src/middleware.ts`, área de administración (`/analytics/admin`), credenciales, despliegue.

## Specs

S1. Navegación.
> «Deja solo tres secciones activas en la barra lateral: Resumen (renombra «Analítica»), Contenido y Audiencia. Por ahora Monetización, Campañas y Ajustes quedan fuera de la navegación de la agencia y sin CTA hacia pantallas vacías. No elimines sus rutas ni toques el área de administración.»

S2. Filtro de plataforma compartido.
> «Arriba, junto al selector de fechas, pon un filtro de plataforma visible y compartido donde aplique: Todas, Instagram, TikTok, YouTube, Facebook y Spotify. Conserva filtros al cambiar de sección y deja el detalle por plataforma accesible desde la tabla de Resumen. En móvil puede ser un desplegable.»

S3. Uso del espacio.
> «Aprovecha mejor el espacio entre la barra lateral y el contenido; no centres una columna estrecha dejando medio escritorio vacío.»

S4. Resumen priorizado.
> «Prioriza Comunidad, Crecimiento neto, Vistas de vídeo y Escuchas del podcast. Pasa el número de publicaciones a un nivel secundario. Mantén la tabla por plataforma y el botón de exportar. Aclara que «Comunidad» suma seguidores y suscriptores de las plataformas con datos y no equivale a personas únicas. No mezcles escuchas de Spotify con vistas de vídeo.»

S5. Series comparables (corrección de la caída engañosa).
> «Corrige la caída engañosa de la línea de seguidores: ahora el total diario suma lo que esté disponible ese día. Solo compara la misma cobertura de plataformas; si falta un dato de esa base comparable, muestra un hueco o marca el dato como incompleto. Nunca lo conviertas en cero. No muestres variaciones entre periodos que no sean comparables.»

S6. Contenido: dos vistas.
> «Sustituye la pantalla en construcción por dos vistas: Clips y Episodios. Distingue Reels/Shorts y episodios largos; no mezcles sus rankings. En Clips, muestra la mediana de vistas por formato/plataforma y el número de piezas de la muestra. Si hay histórico comparable, usa el mismo plazo desde publicación (p. ej. primeros 7 días); si solo hay acumulados, etiquétalos como «Vistas acumuladas» y no inventes una ventana de 7 días.»
> «Debajo pon tres ejemplos destacados con miniatura, título, plataforma, fecha, dato principal y enlace a la pieza. Añade una lista compacta ordenable para el resto. Muestra compartidos y otras interacciones solo cuando la fuente los dé; evita un ranking global de engagement con fórmulas distintas. En Episodios, deja visibles las vistas de YouTube y las escuchas de Spotify por separado. Si puedes emparejarlos de forma fiable por número de capítulo, muéstralos juntos en una fila con dos columnas; si no, no fuerces el cruce.»

S7. Audiencia.
> «Reutiliza el componente de demografía existente. Arriba: % en España si está disponible, franja de edad principal y plataformas con datos. Debajo: barras fáciles de leer de edades y de países/ciudades, y género como dato secundario. Incluye la fuente, fecha y población medida (seguidores, espectadores u oyentes, según corresponda). No mezcles porcentajes de distintas plataformas. Si la demografía tiene su propia ventana, indícala aunque arriba se haya elegido otro periodo. Cuando falte una métrica, muestra «Sin datos» con una explicación breve, sin rellenarla con datos de ejemplo. Diferencia «Sin conectar», «Datos parciales» y «Datos de ejemplo».»

S8. Entrega técnica y verificación.
> «Hazlo sobre los componentes actuales de Astro: Sidebar, PeriodSelector, TopPosts/PostRow y Demographics, y revisa cómo construye las series metrics.ts. Conserva la autenticación, permisos y exportación. Comprueba escritorio y móvil, que los filtros sobreviven a la navegación, y añade pruebas para días sin datos y para comparaciones con distinta cobertura. No toques credenciales ni despliegues. Al terminar, dime qué quedó implementado, qué métricas necesitan más datos y cómo lo verificaste.»

S9. Integración de TikTok (petición posterior del usuario).
> «falta conectar tiktok»
> Decisión del usuario: «Implementar el colector de TikTok ahora».

## Tasks

| ID | Tarea | Specs | Ruta | Commit | Estado |
|---|---|---|---|---|---|
| T1 | Capa de datos: serie de seguidores consciente de cobertura (huecos/incompleto, nunca 0), variaciones solo con cobertura comparable, resumen reordenado (Comunidad, Crecimiento neto, Vistas de vídeo, Escuchas del podcast, Publicaciones secundaria), filtro de plataforma resuelto en servidor, builders de Contenido (Clips/Episodios con mediana y muestra, «Vistas acumuladas», emparejamiento por capítulo solo si es fiable) y metadatos de demografía (fuente, fecha, ventana, población medida) + tests | S4, S5, S6, S7, S8 | writer A | sin commit | hecho |
| T2 | UI: sidebar con 3 secciones (rutas antiguas intactas), filtro de plataforma compartido en la barra superior con persistencia en enlaces, layout a todo el ancho, Resumen con las nuevas tarjetas y notas honestas | S1, S2, S3, S4 | writer B | sin commit | hecho |
| T3 | UI: `/analytics/contenido` con pestañas Clips/Episodios (mediana/muestra, 3 destacados con miniatura, título, plataforma, fecha, dato principal y enlace; lista compacta ordenable; interacciones solo si la fuente las da) | S6 | writer B | sin commit | hecho |
| T4 | UI: `/analytics/audiencia` sobre `Demographics` (cabecera con % España, franja de edad principal y plataformas con datos; barras de edad y países/ciudades; género secundario; fuente/fecha/población; «Sin datos» explicado; estados Sin conectar / Datos parciales / Datos de ejemplo) | S7 | writer B | sin commit | hecho |
| T5 | Verificación: `bun test`, `bun run build`, HTML servido en escritorio y móvil, filtros persistentes entre secciones y enlaces al detalle de plataforma | S8 | padre | sin commit | hecho |
| T6 | Proveedor TikTok: cliente Business Accounts API (`providers/tiktok.ts`), rama en `collect.ts`, estados y notas de disponibilidad honestos, tests con fixtures y documentación de variables | S9 | writer C | sin commit | hecho |

## Log

L1 (pedido del usuario, verbatim):

> Pi, mejora el panel privado /analytics de kncelados-web para nuestra agencia. La idea es que en un minuto se vea cómo van las redes, qué piezas merece la pena enseñar a una marca y a quién llegamos. Parte del rediseño que ya está en curso: revisa el diff local, conserva los cambios existentes y reutiliza los componentes y los datos reales. Mantén el estilo oscuro de KNC y el acceso de solo lectura.
>
> 1. NAVEGACIÓN
> Deja solo tres secciones activas en la barra lateral: Resumen (renombra «Analítica»), Contenido y Audiencia. Por ahora Monetización, Campañas y Ajustes quedan fuera de la navegación de la agencia y sin CTA hacia pantallas vacías. No elimines sus rutas ni toques el área de administración.
> Arriba, junto al selector de fechas, pon un filtro de plataforma visible y compartido donde aplique: Todas, Instagram, TikTok, YouTube, Facebook y Spotify. Conserva filtros al cambiar de sección y deja el detalle por plataforma accesible desde la tabla de Resumen. En móvil puede ser un desplegable. Aprovecha mejor el espacio entre la barra lateral y el contenido; no centres una columna estrecha dejando medio escritorio vacío.
>
> 2. RESUMEN
> Prioriza Comunidad, Crecimiento neto, Vistas de vídeo y Escuchas del podcast. Pasa el número de publicaciones a un nivel secundario. Mantén la tabla por plataforma y el botón de exportar. Aclara que «Comunidad» suma seguidores y suscriptores de las plataformas con datos y no equivale a personas únicas. No mezcles escuchas de Spotify con vistas de vídeo.
> Corrige la caída engañosa de la línea de seguidores: ahora el total diario suma lo que esté disponible ese día. Solo compara la misma cobertura de plataformas; si falta un dato de esa base comparable, muestra un hueco o marca el dato como incompleto. Nunca lo conviertas en cero. No muestres variaciones entre periodos que no sean comparables.
>
> 3. CONTENIDO
> Sustituye la pantalla en construcción por dos vistas: Clips y Episodios. Distingue Reels/Shorts y episodios largos; no mezcles sus rankings. En Clips, muestra la mediana de vistas por formato/plataforma y el número de piezas de la muestra. Si hay histórico comparable, usa el mismo plazo desde publicación (p. ej. primeros 7 días); si solo hay acumulados, etiquétalos como «Vistas acumuladas» y no inventes una ventana de 7 días. Debajo pon tres ejemplos destacados con miniatura, título, plataforma, fecha, dato principal y enlace a la pieza. Añade una lista compacta ordenable para el resto. Muestra compartidos y otras interacciones solo cuando la fuente los dé; evita un ranking global de engagement con fórmulas distintas. En Episodios, deja visibles las vistas de YouTube y las escuchas de Spotify por separado. Si puedes emparejarlos de forma fiable por número de capítulo, muéstralos juntos en una fila con dos columnas; si no, no fuerces el cruce.
>
> 4. AUDIENCIA
> Reutiliza el componente de demografía existente. Arriba: % en España si está disponible, franja de edad principal y plataformas con datos. Debajo: barras fáciles de leer de edades y de países/ciudades, y género como dato secundario. Incluye la fuente, fecha y población medida (seguidores, espectadores u oyentes, según corresponda). No mezcles porcentajes de distintas plataformas. Si la demografía tiene su propia ventana, indícala aunque arriba se haya elegido otro periodo. Cuando falte una métrica, muestra «Sin datos» con una explicación breve, sin rellenarla con datos de ejemplo. Diferencia «Sin conectar», «Datos parciales» y «Datos de ejemplo».
>
> 5. ENTREGA
> Hazlo sobre los componentes actuales de Astro: Sidebar, PeriodSelector, TopPosts/PostRow y Demographics, y revisa cómo construye las series metrics.ts. Conserva la autenticación, permisos y exportación. Comprueba escritorio y móvil, que los filtros sobreviven a la navegación, y añade pruebas para días sin datos y para comparaciones con distinta cobertura. No toques credenciales ni despliegues. Al terminar, dime qué quedó implementado, qué métricas necesitan más datos y cómo lo verificaste.

L2 (hallazgos del reconocimiento previo, sin decisiones nuevas):

- `metrics.ts:99` `sumKnown` suma lo disponible cada día; `buildCharts` (`metrics.ts:515`) lo usa para `all` → la serie total cae cuando falta una plataforma un día. Es la causa a corregir (S5).
- `aggregateWindow` (`metrics.ts:57`) toma `followersEnd`/`followersStart` solo del día exacto; un día ausente da `null` honesto.
- `PostRecord` solo guarda `views` acumuladas del periodo; no hay instantáneas «primeros N días» → el etiquetado honesto de S6 es «Vistas acumuladas».
- `PlatformDemographics` (`types.ts:93`) tiene `source`, `available`, `reason`, `spainShare`, `gender/age/countries/cities`; **no** tiene fecha, ventana ni población medida → se añaden como campos opcionales y, si la fuente no los da, la UI muestra «Sin datos» con explicación (nunca inventa).
- `PostRecord` de Spotify no existe en datos reales (Spotify entra por CSV agregado): el emparejamiento por capítulo solo se hará si ambas plataformas tienen episodios con la misma clave normalizada de capítulo; si no, columnas separadas.
- El área de administración vive en `src/pages/analytics/admin/**` y su propia cookie; no se toca.

L3 (2026-12-16): el usuario señala «falta conectar tiktok». Estado verificado: no existe `providers/tiktok.ts`; `docs/analytics.md:172-183` exige app de TikTok for Developers con Business Accounts API aprobada y `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET`. Decisión del usuario: implementar el colector ahora (código + tests con fixtures), pendiente de credenciales y aprobación de la app; nunca inventar series diarias que la API no dé.

L4 (cierre, evidencia observada el 2026-12-16):

- Implementado y commiteado en la rama `feature/analytics-agencia` (push a origin hecho; `master` intacto, sin despliegue a producción):
  - `463217c` capa de datos v2 (cobertura comparable, huecos null, `variationReason`, filtro `?platform=`, `content.ts`, metadatos de demografía, estados de audiencia, tests).
  - `65167a0` panel de agencia: sidebar de 3 secciones, `PlatformFilter.astro` + `nav.ts` con persistencia de filtros, ancho completo, Resumen con Comunidad/Crecimiento neto/Vistas de vídeo/Escuchas del podcast y Publicaciones secundaria, notas de serie comparable, `ClipsPanel.astro`/`EpisodesPanel.astro` en `/analytics/contenido`, `Demographics` ampliado en `/analytics/audiencia`, CSS y cliente.
  - `cff2aa4` colector de TikTok (`providers/tiktok.ts`, dispatcher aislado en `collect.ts`, `availability.ts`, docs y 13 tests con fixtures).
  - `080d548` actualización de `docs/ARCHITECTURE.md` y `docs/ROADMAP.md`.
- Verificación: `bun test` 220 pass / 0 fail (15 archivos, 1509 expectativas); `bun run build` Complete!; HTML servido con sesión firmada contra el dev server reiniciado: `/analytics`, `/analytics?platform=instagram&period=7d`, `/analytics/contenido`, `/analytics/contenido?platform=tiktok&vista=episodes`, `/analytics/audiencia` y `/analytics/tiktok?platform=youtube&period=7d` → 200; etiquetas nuevas (Comunidad, Crecimiento neto, Vistas de vídeo, Escuchas del podcast), 3 enlaces de nav sin Monetización/Campañas/Ajustes, `platform=` propagado en los enlaces de sección, «Vistas acumuladas» en Clips, selector `name="platform"` presente y ningún `platform=undefined`.
- Bug detectado y corregido antes de commitear: con el dev server antiguo (arrancado antes de los cambios) los módulos SSR salían cacheados; además `filtersQuery` emitía `platform=undefined` cuando `view.platformFilter` llegaba indefinido → `const filter = view.platformFilter ?? "all"` en `src/components/analytics/nav.ts`. Tras reiniciar el dev server, todo correcto.
- Métricas que siguen necesitando más datos: ventana y población medida de la demografía (la fuente no las expone → «Sin datos»), series diarias de TikTok y su demografía/visitas/tiempo medio (Business API no las da con `user/info` + `video/list`), TikTok sin credenciales ni app aprobada, Spotify sin posts de episodio (no hay emparejamiento por capítulo), y enlaces/miniaturas de piezas demo (null → preview generado y acción deshabilitada).
