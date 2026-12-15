# Integraciones de analítica social — auditoría de viabilidad (Fase 1)

> Auditoría realizada en **diciembre de 2026** sobre la documentación oficial de cada
> plataforma. Resume qué métricas son automatizables por API oficial, con qué permisos,
> coste y limitaciones reales, y fija el veredicto de automatización que consume
> `src/lib/analytics/availability.ts` (specs S1, S12, S15). No se documenta nada que no
> esté en las páginas consultadas; lo dudoso se marca como **verificar**.

## Fuentes consultadas (documentación oficial, diciembre de 2026)

- Instagram (Instagram Platform / Insights):
  - https://developers.facebook.com/docs/instagram-platform/insights
  - https://developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights
  - https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights
- Rate limiting de la Graph API:
  - https://developers.facebook.com/docs/graph-api/overview/rate-limiting
- Facebook Page Insights (disponibles y obsoletas):
  - https://developers.facebook.com/documentation/pages-api/platforminsights/page/
  - https://developers.facebook.com/documentation/pages-api/platforminsights/page/deprecated-metrics/
- TikTok for Developers — Display API:
  - https://developers.tiktok.com/docs/en/display-api-get-started
  - https://developers.tiktok.com/docs/en/tiktok-api-v2-get-user-info
  - https://developers.tiktok.com/docs/en/tiktok-api-v2-video-object
  - https://developers.tiktok.com/docs/en/tiktok-api-v2-rate-limit
- TikTok for Business — Business Accounts API (Organic):
  - https://business-api.tiktok.com/portal/docs/accounts-api/v1.3
  - https://business-api.tiktok.com/portal/docs/accounts-insights-data-latency/v1.3
  - https://business-api.tiktok.com/portal/docs/accounts-api-rate-limits/v1.3
- YouTube (Analytics API v2, Data API v3, Reporting API):
  - https://developers.google.com/youtube/analytics/metrics
  - https://developers.google.com/youtube/analytics/dimensions
  - https://developers.google.com/youtube/analytics/channel_reports
  - https://developers.google.com/youtube/reporting/v1/reports/channel_reports
  - https://developers.google.com/youtube/v3/determine_quota_cost
- Spotify for Creators:
  - https://support.spotify.com/us/creators/article/analytics-glossary/
  - https://support.spotify.com/us/creators/article/overview-analytics/
  - https://support.spotify.com/us/creators/article/audience-analytics/
  - https://support.spotify.com/us/creators/article/episode-analytics/
  - https://support.spotify.com/us/creators/article/downloading-your-shows-analytics-data/

---

## Instagram

- **Tipo de cuenta**: cuenta profesional de Instagram (Business o Creator).
- **Permisos / scopes**: vía Facebook Login → `instagram_basic`, `instagram_manage_insights`,
  `pages_read_engagement`; vía Instagram Login → `instagram_business_basic`,
  `instagram_business_manage_insights` (esta variante **pierde** `viewers`, `total_views`,
  `active_follower_count` y `follower_demographics_percentage`).
- **Revisión de app**: *Advanced Access* obligatorio cuando se sirven cuentas que no son
  propias. El caso de KNCELADOS es una cuenta propia gestionada por su app → acceso
  estándar es suficiente.
- **Disponible por grupo de métrica**:
  - *Seguidores / crecimiento*: `active_follower_count` = total diario de seguidores
    (solo desde el 2026-07-07 y cuentas con ≥100 seguidores);
    `follows_and_unfollows` (≥100 seguidores) → crecimiento neto.
  - *Visualizaciones*: `views`, `total_views`, `viewers` (cuentas únicas del Accounts
    Center, estimado); por contenido, vistas de Reels.
  - *Alcance*: `reach` (estimado), a nivel de cuenta (`period=day`) y por contenido.
  - *Interacciones*: `accounts_engaged`, `total_interactions`, `likes`, `comments`,
    `saves`, `shares`, `replies`, `reposts`, `profile_links_taps`, `profile_views`.
  - *Retención / tiempo*: en Reels, `ig_reels_avg_watch_time` y
    `ig_reels_video_view_total_time`; `reels_skip_rate` está **en desarrollo**.
  - *Demografía*: `engaged_audience_demographics`, `follower_demographics`,
    `follower_demographics_percentage` (edad, ciudad, país, género). Solo por `timeframe`
    (`this_week`, `this_month`, `last_14_days`, `last_30_days`, `last_90_days`), top 45
    valores, solo usuarios con datos demográficos, los porcentajes pueden no sumar 100;
    umbrales: ≥100 seguidores y ≥100 interacciones para la audiencia comprometida.
  - *Publicaciones (por contenido)*: Reels → `reach`, `viewers`, `saved`, `shares`,
    `comments`, `likes`, `follows`, `profile_visits`, `navigation`, `link_clicks`.
    Stories → las métricas **caducan a las 24 h**. Álbumes → sin insights.
- **No disponible y por qué**: `impressions` (retirada para contenido creado después del
  2024-07-02; la métrica de cuenta quedó obsoleta desde el 2025-04-21). No hay impresiones
  de cuenta ni de contenido nuevo.
- **Histórico**: métricas de cuenta máx. 90 días (`viewers`: 200 días); insights de
  contenido hasta 2 años. Cálculo con hasta 48 h de retraso.
- **Límites / cuota**: llamadas cada 24 h = 4800 × impresiones de esa cuenta de Instagram
  en las últimas 24 h.
- **Coste**: gratuito.
- **Veredicto**: **automatizable a diario (API)** para una única cuenta propia mediante
  Facebook Login.

## Facebook

- **Tipo de cuenta**: página de Facebook con token de acceso de página (usuario con la
  tarea `analyze`).
- **Permisos / scopes**: `pages_read_engagement`, `read_insights`.
- **Revisión de app**: requiere app de Meta con los permisos concedidos sobre la página.
  La auditoría no detalló el nivel de revisión exigido para una página propia; el
  criterio general de *Advanced Access* de Meta se aplica si se sirven páginas de terceros.
- **Disponible por grupo de métrica**:
  - *Seguidores / crecimiento*: `page_follows`, `page_daily_follows`,
    `page_daily_follows_unique`, `page_daily_unfollows_unique`.
  - *Visualizaciones*: `page_media_view` (breakdowns `is_from_ads`, `is_from_followers`),
    `page_total_media_view_unique` (espectadores únicos de contenido), `page_video_views`,
    `page_video_complete_views_30s`, `page_video_view_time`, `page_views_total`.
  - *Alcance*: solo `page_total_media_view_unique` (personas únicas alcanzadas por el
    contenido). Las métricas clásicas de alcance están obsoletas.
  - *Interacciones*: `page_post_engagements`, `page_actions_post_reactions_total`,
    `page_total_actions` (periodos `day`, `week`, `days_28`).
  - *Retención / tiempo*: `page_video_view_time` y `page_video_complete_views_30s`
    (tiempo de vídeo, sin retención fina).
  - *Demografía*: ninguna.
  - *Publicaciones*: sin métricas de contenido orgánico equivalentes a las de Instagram
    en las páginas consultadas; reacciones y engagement sí se exponen agregadas.
- **No disponible y por qué**: obsoletas (`invalid-metric` si se piden):
  `page_impressions*`, `page_impressions_unique*`, `page_posts_impressions*`, `page_fans`,
  `page_fan_adds`/`page_fan_removes`, `page_engaged_users`, `page_impressions_viral*`
  y **todas** las demográficas (`page_fans_gender_age`, `page_follows_gender_age`,
  `page_follows_city`/`country`, etc.).
- **Fechas de retirada contradictorias**: las páginas dan 2024-03-14 / 2025-06-15 /
  2025-11-15 frente a «by June 15, 2026» en *Get Page Insights*, y la referencia marca
  `page_impressions_unique` como obsoleta tras v25 → **verificar métrica a métrica en la
  cuenta real** antes de conectar.
- **Histórico**: páginas públicas 2 años; páginas no publicadas 5 días.
- **Límites / cuota**: 200 × llamadas de usuarios/hora por app; las llamadas de página
  entran en los límites de *Business Use Case*.
- **Coste**: gratuito.
- **Veredicto**: **parcial** — impresiones/alcance clásicos y demografía deben obtenerse
  de la interfaz o de la exportación CSV.

## TikTok

- **Tipo de cuenta / acceso**:
  - *Display API*: cuenta de desarrollador de TikTok, Login Kit + aprobación de TikTok API.
  - *Business Accounts API (Organic, TikTok for Business)*: scope de app «TikTok Accounts»,
    autorización del titular de la cuenta y, desde el 2026-03-20, **formulario de solicitud
    de acceso a Accounts API** antes de enviar la app o ampliar el scope. Las páginas no
    indican qué nivel de cuenta es obligatorio → **verificar**.
- **Permisos / scopes (Display)**: `user.info.basic`, `user.info.profile`,
  `user.info.stats`, `video.list`.
- **Revisión de app**: sí: Login Kit + aprobación de TikTok API (Display); formulario de
  acceso + revisión de app (Accounts API).
- **Disponible por grupo de métrica**:
  - *Seguidores / crecimiento*: Display → solo total actual `follower_count` (más
    `following_count`, `likes_count`, `video_count`). Accounts API `/business/get/` →
    `followers_count` en tiempo real y `followers_count` diario (neto ganado en el día).
  - *Visualizaciones*: Display → `view_count` de por vida por vídeo. Accounts API →
    `video_views` diario.
  - *Alcance*: solo por vídeo en Accounts API (`reach` en `/business/video/list/`); no hay
    alcance agregado de cuenta.
  - *Interacciones*: Display → `like_count`, `comment_count`, `share_count` de por vida
    por vídeo. Accounts API → `likes`, `comments`, `shares` diarios; `profile_views` diario.
  - *Retención / tiempo*: solo Accounts API y solo por vídeo: `video_duration`,
    `full_video_watched_rate`, `total_time_watched`, `average_time_watched`,
    `impression_sources`.
  - *Demografía*: Accounts API → `audience_countries`, `audience_genders`,
    `audience_activity` (sin edad).
  - *Publicaciones*: métricas por vídeo de `/business/video/list/` (arriba) y de Display
    (acumulados de por vida).
- **No disponible y por qué**: la Display API no da histórico diario, ni alcance, ni
  visitas al perfil, ni demografía, ni tiempo de visualización/finalización: solo totales
  actuales y acumulados por vídeo. En Accounts API no hay alcance agregado (solo por
  vídeo; no se suma para no duplicar usuarios) ni demografía por edad.
- **Latencia**: los campos no en tiempo real se retrasan 24-48 h.
- **Histórico**: no documentado en las páginas de Accounts API → **verificar**.
- **Límites / cuota**: Display 600 req/min por endpoint. Accounts API 40 QPM por cuenta
  autorizada y endpoint, 600 QPM combinadas por app (plan básico).
- **Coste**: gratuito; requiere revisión de app.
- **Veredicto**: **métricas diarias solo vía Business Accounts API**; la Display API da
  únicamente capturas del momento. Finalización y tiempo de visualización solo como
  valores por vídeo de por vida.

## YouTube

- **Tipo de cuenta**: cualquier canal propiedad de la cuenta de Google que autoriza.
- **Permisos / scopes**: OAuth `yt-analytics.readonly` (+ `youtube.readonly`).
- **Revisión de app**: OAuth de Google; la auditoría no detalla requisitos de revisión
  para permisos de solo lectura sobre un canal propio.
- **Disponible por grupo de métrica**:
  - *Seguidores / crecimiento*: Data API v3 `channels.list` statistics
    (`subscriberCount`, `viewCount`, `videoCount`) y `videos.list` (estadísticas de por
    vida). Analytics API: `subscribersGained`, `subscribersLost`.
  - *Visualizaciones*: Analytics API diaria con dimensiones `day`, `video`, `country`,
    `province`, `city` (desde 2022-01-01), `ageGroup`, `gender`, `creatorContentType`
    (`SHORTS`, `VIDEO_ON_DEMAND`, `LIVE_STREAM`, `STORY`, `UNSPECIFIED`), `youtubeProduct`,
    `subscribedStatus`; métricas `views`, `engagedViews`, `estimatedMinutesWatched`,
    `averageViewDuration`, `averageViewPercentage`, `likes`, `dislikes`, `comments`,
    `shares`, `subscribersGained`, `subscribersLost`, `viewerPercentage` (demografía),
    CTR de tarjetas/anotaciones.
  - *Alcance*: **no** hay alcance único de personas. `impressions` (impresiones de
    miniaturas) no equivalen a personas alcanzadas.
  - *Interacciones*: `likes`, `dislikes`, `comments`, `shares` en Analytics API diaria.
  - *Retención / tiempo*: `estimatedMinutesWatched`, `averageViewDuration`,
    `averageViewPercentage`. Informe de retención de audiencia: dimensión
    `elapsedVideoTimeRatio` con filtro `video` obligatorio (un solo vídeo), métricas
    `audienceWatchRatio`, `relativeRetentionPerformance`, `startedWatching`,
    `stoppedWatching`, `totalSegmentImpressions`.
  - *Demografía*: `ageGroup`, `gender`, `country`, `province`, `city`, `subscribedStatus`
    con `viewerPercentage` (ya en la lista de dimensiones de Analytics API).
  - *Publicaciones*: `videos.list` (estadísticas de por vida); separación Shorts vs.
    episodios completos mediante `creatorContentType` en las métricas de actividad
    (`views`, `estimatedMinutesWatched`, etc.), no en los informes de alcance.
  - *Impresiones y CTR de miniaturas*: **no** están en Analytics API; solo mediante
    informes masivos de la Reporting API (`channel_reach_basic_a1` /
    `channel_reach_combined_a1` → `video_thumbnail_impressions`,
    `video_thumbnail_impressions_ctr`).
- **No disponible y por qué**: impresiones/CTR de miniaturas y retención de listas de
  reproducción solo están en la Reporting API (informes masivos programados). La curva de
  retención no se agrega entre vídeos: exige `video` como filtro. El alcance por personas
  no existe en Analytics API.
- **Histórico**: no se documenta truncado a 90 días; la fecha mínima disponible no aparece
  en las páginas consultadas → **verificar**.
- **Límites / cuota**: Data API v3, 10.000 unidades/día por defecto. La cuota de
  Analytics API no figura en las páginas consultadas → **verificar**.
- **Coste**: gratuito.
- **Veredicto**: **la plataforma mejor cubierta**; solo el CTR de miniaturas (e
  impresiones) requiere un job programado de la Reporting API.

## Spotify

- **Tipo de cuenta**: login de Spotify for Creators con el programa (show) en propiedad o
  reclamado.
- **Permisos / scopes**: no aplica — **no hay API pública de analítica**.
- **Revisión de app**: no aplica.
- **Disponible por grupo de métrica** (panel en creators.spotify.com y exportación CSV por
  gráfica/sección, solo web):
  - *Seguidores / crecimiento*: **Followers** = personas que **empezaron a seguir en el
    periodo**, no un total acumulado. No hay métrica de total acumulado de seguidores.
    Audiencia nueva / recurrente.
  - *Visualizaciones / escuchas*: Plays (≥30 s), Plays & downloads, y Downloads (solo en
    programas alojados en Spotify).
  - *Alcance*: Audience (Spotify / Off-Platform / All-Platform) = personas distintas.
  - *Interacciones*: clics y plays procedentes de compartidos; impresiones (se refrescan a
    las 48 h); tasa de conversión.
  - *Retención / tiempo*: tasa media/de episodio de finalización (≥95 % del episodio,
    primeros 7 días), cuartiles de finalización (25 / 50 / 75 %), tiempo medio y de
    consumo, tasa de retención; en vídeo, tiempo de visualización medio, total y
    porcentaje de tiempo visto.
  - *Demografía*: ubicaciones, plataformas, géneros y edades (género y edad solo cuentan
    audiencia de Spotify).
  - *Publicaciones*: rendimiento por episodio.
- **No disponible y por qué**: no existe **ningún acceso por API**; el total acumulado de
  seguidores no está definido como métrica; no hay curva de retención por episodio (solo
  tasa de finalización y cuartiles); la granularidad diaria de las exportaciones CSV no
  está documentada → **verificar**. Los *benchmarks* exigen ≥10 episodios publicados y solo
  cubren 30 días.
- **Histórico**: no documentado; soportado por las exportaciones que se descarguen.
- **Límites / cuota**: no aplica (sin API).
- **Coste**: gratuito.
- **Veredicto**: **solo importación manual por CSV** (utilidad privada de administración
  inaccesible para la agencia).

---

## Tabla de viabilidad (resumen)

| Plataforma | Automatizable | Métricas clave disponibles | Métricas no disponibles | Permisos | Coste | Veredicto |
|---|---|---|---|---|---|---|
| Instagram | Sí, a diario para una cuenta propia | Seguidores diarios (`active_follower_count` ≥100 seguidores y desde 2026-07-07), crecimiento neto, views, viewers, reach, interacciones, likes, comentarios, saves, shares, replies, profile_views, tiempo de Reels, demografía (timeframe, top 45) | `impressions` (retirada para contenido posterior a 2024-07-02; métrica de cuenta obsoleta desde 2025-04-21), `reels_skip_rate` (en desarrollo), insights de álbumes, Stories más allá de 24 h | `instagram_basic`, `instagram_manage_insights`, `pages_read_engagement` (Facebook Login); variante Instagram Login pierde viewers/total_views/active_follower_count/follower_demographics_percentage | Gratuito | API diaria (Facebook Login). Histórico de cuenta 90 días; latencia 48 h; issued rate = 4800 × impresiones 24 h |
| Facebook | Parcial | `page_follows`, altas/bajas diarias, `page_media_view`, `page_total_media_view_unique`, `page_post_engagements`, `page_actions_post_reactions_total`, `page_video_views`, `page_video_view_time`, `page_views_total`, `page_total_actions` | `page_impressions*`, `page_impressions_unique*`, `page_fans`, `page_engaged_users`, `page_impressions_viral*` y **toda** la demografía (obsoletas, `invalid-metric`); fechas de retirada contradictorias → verificar en la cuenta real | `pages_read_engagement`, `read_insights` (token de página, tarea `analyze`) | Gratuito | Parcial: impresiones/alcance clásicos y demografía por UI o CSV. Histórico 2 años (páginas públicas) |
| TikTok | Parcial (solo con Business Accounts API) | Display: totales actuales (`follower_count`, `likes_count`, `video_count`) y acumulados por vídeo de por vida. Accounts API: `followers_count` diario, `profile_views`, `video_views`, `likes`, `comments`, `shares`, `reach` por vídeo, `average_time_watched`, `total_time_watched`, `full_video_watched_rate`, `impression_sources`, `audience_countries`, `audience_genders`, `audience_activity` | Histórico diario, alcance agregado, visitas al perfil, demografía y tiempo/finalización en Display API; edad y retención agregada incluso en Accounts API. Histórico de Accounts API sin documentar → verificar | Display: `user.info.basic`, `user.info.profile`, `user.info.stats`, `video.list`. Accounts API: scope «TikTok Accounts» + formulario de acceso (desde 2026-03-20) | Gratuito (revisión de app) | API diaria solo vía Business Accounts API; Display da capturas del momento. Latencia 24-48 h; Display 600 req/min por endpoint; Accounts 40 QPM/cuenta y 600 QPM/app |
| YouTube | Sí (casi completo) | Suscriptores, `subscribersGained`/`Lost`, views, engagedViews, minutos vistos, duración media y porcentaje medio visto, likes, dislikes, comentarios, shares, demografía, `creatorContentType` (Shorts vs. episodios), retención con `elapsedVideoTimeRatio` (un vídeo) | Impresiones y CTR de miniaturas **no** en Analytics API (solo Reporting API: `channel_reach_basic_a1` / `channel_reach_combined_a1`); retención de listas solo en informes masivos; alcance único de personas inexistente (impresiones ≠ alcance) | OAuth `yt-analytics.readonly` (+ `youtube.readonly`) | Gratuito | Mejor cobertura. Solo CTR/impresiones de miniaturas requieren job programado de Reporting API. Data API 10.000 unidades/día; cuota de Analytics API sin documentar → verificar |
| Spotify | No | Panel de creators.spotify.com + CSV por gráfica/sección: plays (≥30 s), plays & downloads, downloads (solo alojados), audiencia (personas distintas), altas de seguidores del periodo, audiencia nueva/recurrente, finalización media y por episodio (≥95 %, 7 días), cuartiles 25/50/75, tiempo de consumo, tasa de retención, impresiones (refresco 48 h), conversión, clics/plays de compartidos, tiempo de vídeo, ubicaciones, plataformas, género y edad | **Ningún acceso por API**; total acumulado de seguidores no definido como métrica; curva de retención por episodio; granularidad diaria del CSV sin documentar → verificar | No aplica (sin API); requiere login de Spotify for Creators del show | Gratuito | Importación manual por CSV (utilidad privada de administración) |

---

## Implicaciones de integridad

Reglas de agregación y presentación que el dashboard debe respetar (spec S14):

- **El alcance no se suma entre días.** El `reach` diario son cuentas únicas de ese día;
  sumar varios días sobrecuenta personas. Se usa el alcance del periodo que ofrezca la API
  o se muestra «—» con el motivo.
- **Seguidores agregados ≠ personas únicas.** La suma de seguidores/suscriptores entre
  plataformas cuenta varias veces a quien sigue en varias redes; el resumen debe indicarlo.
- **Spotify «Followers» no es un total acumulado.** En Spotify for Creators, Followers son
  las personas que **empezaron a seguir en el periodo**. Cualquier cifra de seguidores al
  cierre debe construirse a partir del histórico importado, no leerse como total del panel.
- **Latencia de 24-48 h.** Varias métricas (Instagram, TikTok Accounts API, impresiones de
  Spotify y de Facebook) se recalculan con retraso. Cada ejecución debe volver a capturar
  los últimos 2-3 días en lugar de darlos por cerrados.
- **Umbrales de privacidad y recortes demográficos.** Instagram solo da demografía con
  ≥100 seguidores y ≥100 interacciones (audiencia comprometida), solo usuarios con datos,
  top 45 valores, y los porcentajes pueden no sumar 100. Los géneros y edades de Spotify
  solo cubren audiencia de Spotify; TikTok no da edad. Nunca se inventan distribuciones
  agregadas ni se normalizan para «cuadrar» al 100 %.
- **Impresiones de YouTube ≠ alcance.** Las impresiones de miniaturas cuentan veces que se
  muestra la miniatura, no personas alcanzadas; no se etiquetan como alcance ni se
  comparan con el `reach` de otras plataformas.
- **Impresiones y CTR de miniaturas de YouTube solo vía Reporting API (informes masivos).**
  No salen de la Analytics API: requieren un job programado de
  `channel_reach_basic_a1` / `channel_reach_combined_a1`. Si ese job no ha corrido, la
  métrica es «—», nunca 0.
- **Publicaciones y vistas por contenido.** Las Stories de Instagram solo viven 24 h en la
  API: su histórico depende de capturas diarias propias. Los acumulados de por vida de
  TikTok (Display API) no equivalen a las vistas del periodo.
