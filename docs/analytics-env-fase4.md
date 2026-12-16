# Analytics Fase 4 — variables de entorno, colectores diarios y cron

> Guía operativa de la **Fase 4 (T14/T15)**: colectores diarios de Meta
> (Instagram + Facebook), YouTube y TikTok, y endpoint de cron que los ejecuta y
> escribe en Supabase. Los nombres de variable de este documento son los
> **definitivos**. La auditoría de capacidades y límites reales de cada API está
> en `docs/research/analytics-integraciones.md`; la guía general del dashboard,
> en `docs/analytics.md`.
>
> El colector de **TikTok** está implementado en código y cubierto por tests con
> fixtures, pero sigue pendiente la aprobación de la app y las credenciales
> reales. **Spotify** no forma parte de esta entrega: es solo importación manual
> por CSV.

## 1. Variables de entorno

Todas son opcionales a nivel de código: una plataforma cuyos datos estén
incompletos se **salta** y su estado en
`analytics_platform_status` queda como `not-connected`.

### Almacenamiento (Supabase)

| Variable | Contenido | Dónde se obtiene |
|---|---|---|
| `SUPABASE_URL` | URL del proyecto Supabase (`https://<proyecto>.supabase.co`) | Supabase → Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Clave de servicio (solo servidor; nunca `PUBLIC_`/frontend) | Supabase → Project Settings → API |

Sin `SUPABASE_URL` o `SUPABASE_SERVICE_ROLE_KEY`, `runCollect` falla con error
explícito y el cron responde `500`. El cliente Supabase solo se usa a través de
`src/lib/analytics/store.ts` (`getStore`), nunca se instancia en los colectores.

### Meta (Instagram + Facebook, un solo cliente Graph API)

| Variable | Contenido |
|---|---|
| `META_APP_ID` | ID de la app en Meta for Developers |
| `META_APP_SECRET` | Clave secreta de la app (se usa para `appsecret_proof`) |
| `META_PAGE_ACCESS_TOKEN` | Token **de página** de larga duración (no de usuario) |
| `IG_USER_ID` | ID de la cuenta profesional de Instagram (Business/Creator) |
| `FB_PAGE_ID` | ID de la página de Facebook asociada |

- **Instagram** se considera configurado cuando están `META_APP_ID`,
  `META_APP_SECRET`, `META_PAGE_ACCESS_TOKEN` e `IG_USER_ID`.
- **Facebook** se considera configurado cuando están `META_APP_ID`,
  `META_APP_SECRET`, `META_PAGE_ACCESS_TOKEN` y `FB_PAGE_ID`.
- **Scopes**: `instagram_basic`, `instagram_manage_insights`,
  `pages_read_engagement` (Instagram vía Facebook Login) y `read_insights` +
  `pages_read_engagement` para la página (token de página de un usuario con la
  tarea `analyze`).
- **Seguridad**: el token de página viaja en la cabecera
  `Authorization: Bearer …` (nunca en la query) y **todas** las peticiones
  llevan `appsecret_proof = HMAC-SHA256(pageToken, appSecret)`.

### YouTube (Data API v3 + Analytics API v2)

| Variable | Contenido |
|---|---|
| `GOOGLE_REFRESH_TOKEN` | Credencial de larga duración del OAuth de Google (solo lectura) |
| `GOOGLE_CLIENT_ID` | Client ID del proyecto de Google Cloud |
| `GOOGLE_CLIENT_SECRET` | Client secret del proyecto |
| `YT_CHANNEL_ID` | ID del canal propietario de la cuenta que autorizó |

- **API a habilitar** en Google Cloud: *YouTube Data API v3* y *YouTube
  Analytics API* (+ *YouTube Reporting API* cuando se active el job de
  impresiones/CTR).
- **Scopes**: `yt-analytics.readonly` y `youtube.readonly`.
- El access token se renueva con `GOOGLE_REFRESH_TOKEN` en
  `POST https://oauth2.googleapis.com/token` y se **cachea en memoria por
  proceso** (con margen de caducidad de 60 s); nunca se persiste ni se registra.
- `GOOGLE_REFRESH_TOKEN` debe ser el token de refresco de la cuenta de Google
  propietaria del canal; si se revoca, el estado de YouTube pasa a `error`.

### TikTok (Business Accounts API v1.3)

| Variable | Contenido |
|---|---|
| `TIKTOK_CLIENT_KEY` | Client key de la app de TikTok for Business |
| `TIKTOK_CLIENT_SECRET` | Client secret de la app (nunca se registra en logs) |
| `TIKTOK_REFRESH_TOKEN` | Opcional: refresh token de larga duración; si falta se usa `grant_type=client_credentials` |

- **Configuración**: TikTok se considera configurado cuando están
  `TIKTOK_CLIENT_KEY` y `TIKTOK_CLIENT_SECRET`; sin ellas (o sin la aprobación de
  la app) queda `not-connected` con el mensaje genérico de integración no
  configurada.
- **Token**: `POST https://business-api.tiktok.com/open_api/v1.3/oauth2/token/`
  con JSON `app_id`, `secret` y `grant_type` (`client_credentials` o
  `refresh_token`) + `refresh_token` si existe. El `access_token` se cachea en
  memoria por proceso (margen de 60 s), viaja en la cabecera `Access-Token` y
  nunca se persiste ni se registra.
- **Endpoints**: `GET /user/info/` (`fields=follower_count,likes_count,video_count`)
  y `GET /video/list/` paginado (`fields` con `item_id,title,view_count,like_count,comment_count,share_count,create_time,cover_image_url,share_url`).

### Cron

| Variable | Contenido |
|---|---|
| `CRON_SECRET` | Secreto aleatorio largo (`openssl rand -base64 32`) para el endpoint del cron |

Sin `CRON_SECRET` (o vacío), `POST/GET /api/cron/analytics` responde `503`.

### Acceso privado del dashboard (Fase 3, ya documentado)

`ANALYTICS_PASSWORD_HASH` y `ANALYTICS_SESSION_SECRET` siguen siendo necesarios
para `/analytics` y `/api/analytics/*`; ver `docs/analytics.md` §3.

## 2. Endpoint del cron

`src/pages/api/cron/analytics.ts` (`export const prerender = false`).

- **Forma de producción**: `POST /api/cron/analytics` con
  `Authorization: Bearer <CRON_SECRET>`. También se acepta `GET` con la misma
  cabecera (forma habitual de Vercel Cron).
- **Solo para pruebas manuales**: `?secret=<CRON_SECRET>` como query param.
  No lo uses en producción (puede quedar en logs de acceso).
- **Respuestas** (siempre con `Cache-Control: no-store` y JSON):
  - `503` si `CRON_SECRET` falta o está vacío en el entorno;
  - `401` si el secreto falta o no coincide (comparación en tiempo constante
    sobre SHA-256);
  - `409` `{ "error": "Colecta ya en curso." }` si ya hay una ejecución en
    marcha en este proceso (flag en memoria; en serverless es por instancia
    cálida);
  - `200` con el `CollectReport` cuando todas las plataformas terminan en
    `ok` o `not-connected`;
  - `500` `{ "error": "Colecta completada con errores.", "platform": … }` si
    alguna plataforma acaba en `error` (detalle por plataforma), o
    `{ "error": "Error en la colecta.", "detail": … }` si la colecta entera
    lanza (p. ej. Supabase sin configurar).

Ejemplo de `CollectReport`:

```json
{
  "platform": {
    "instagram": { "state": "ok", "daysWritten": 4 },
    "facebook": { "state": "ok", "daysWritten": 4 },
    "youtube": { "state": "ok", "daysWritten": 4 },
    "tiktok": { "state": "ok", "daysWritten": 4 }
  }
}
```

Ejemplos de prueba manual:

```bash
# Producción (cabecera Bearer)
curl -i -X POST -H "Authorization: Bearer $CRON_SECRET" \
  https://www.kncelados.com/api/cron/analytics

# Prueba manual en local
curl -i "http://localhost:4321/api/cron/analytics?secret=$CRON_SECRET"
```

**Programación**: una ejecución al día. Si se usa Vercel Cron, configurar en el
proyecto (p. ej. `0 6 * * *`) una petición a `/api/cron/analytics` con la
cabecera `Authorization: Bearer <CRON_SECRET>`; la configuración de
`vercel.json` no forma parte de esta entrega.

## 3. Qué hace cada ejecución (`collect.ts`)

Orden por familia: Meta (Instagram, Facebook), YouTube y TikTok. Cada
plataforma está **aislada**: un fallo se registra como `state: "error"` con su
mensaje, conserva el `lastUpdated` del último éxito y **no** aborta las demás.

1. **Ventana de re-captura** por plataforma:
   `since = max(último día almacenado − 2, hoy − 3 días)` (fechas Europe/Madrid).
   Se reescriben los últimos 2-3 días para absorber la latencia de 24-48 h de
   las APIs. **YouTube** usa una ventana más ancha (`max(último − 5, hoy − 5)`,
   es decir 6 días) porque su Analytics tarda 2-3 días: un día se guarda con
   `null` antes de que sus métricas se publiquen y hay que volver a pedirlo
   cuando llegan. **Sin histórico previo** la primera colecta hace un
   **backfill de 90 días** (`since = hoy − 89`): los colectores trocean las
   consultas de
   Instagram en ventanas de ≤ 30 días (límite de la Graph API) y así se
   reconstruyen la serie diaria y las ventanas 7/30/90.
2. **Escritura idempotente** vía `AnalyticsStore`:
   - `upsertDaily` (una fila por plataforma + día; métricas ausentes = `null`,
     nunca `0`),
   - `upsertPeriodReach` y `upsertPeriodExtras` para las tres ventanas preset
     que terminan hoy (7/30/90 días) y, en Instagram, también para la ventana
     anterior de igual duración (comparación de variaciones).
   - `upsertPosts` (solo publicaciones de los últimos 90 días, métricas
     refrescadas),
   - `upsertDemographics` (última distribución disponible por plataforma),
   - `setPlatformStatus` (`ok` + `last_updated` + notas, `error` + mensaje, o
     `not-connected` si faltan variables).
3. **Estado**: `ok` guarda `source: "api"`, `lastUpdated = now` y las notas
   (supuestos y métricas no disponibles) como `message`. `error` conserva el
   `lastUpdated` anterior.

## 4. Supuestos y decisiones de integridad (Meta)

- **Versión Graph API fijada**: `v23.0`
  (`META_GRAPH_API_VERSION` en `providers/meta.ts`). Es la versión vigente al
  escribir la auditoría; subirla requiere revisar antes las métricas obsoletas.
- **Métricas que nunca se piden** en Facebook: `page_impressions*`,
  `page_impressions_unique*`, `page_fans`, `page_engaged_users` y toda la
  demografía (`invalid-metric`). La lista diaria es exactamente
  `page_follows`, `page_daily_follows`, `page_media_view`,
  `page_total_media_view_unique`, `page_post_engagements`,
  `page_actions_post_reactions_total`.
- **Días UTC**: `since`/`until` de Insights se envían como límites de día UTC
  (`00:00:00Z` … `23:59:59Z`); el día de cada punto se toma de los primeros 10
  caracteres de `end_time`.
- **Errores por métrica**: si la petición combinada de Insights falla con error
  400 de métrica, se reintenta métrica a métrica. La que falla queda `null`
  (nunca `0`); si **todas** fallan, la plataforma pasa a `error`.
- **Seguidores de Instagram**: instantánea actual
  (`GET /{ig-user-id}?fields=followers_count`) + serie diaria
  `active_follower_count` (`period=day`), troceada en ventanas de ≤ 30 días. La
  serie es el **total acumulado** por día (no un delta). Para `hoy` se guarda
  la serie si existe y, si no (la métrica suele ir un día por detrás), la
  instantánea; el resto de días usa la serie. Si `active_follower_count` no está
  disponible (umbral de 100 seguidores o fecha anterior al 2026-07-07), solo se
  guarda la instantánea de hoy y se añade una nota al estado.
- **Alcance por ventana**: ver §5. En Facebook la API no ofrece alcance único de
  ventana (responde 200 a `metric_type=total_value` pero sin `total_value`), así
  que las tres ventanas se escriben con `analytics_period_reach.reach = null` y
  la nota «Alcance único por ventana no disponible en la API (solo alcance
  diario); se almacena null y se muestra —.». Nunca se suma el alcance diario.
- **Extras de periodo**: en Instagram se consultan con
  `metric_type=total_value&period=day&since&until` sobre la **ventana exacta**
  (7/30/90 y la ventana anterior de cada una): `views`, `total_interactions`,
  `profile_views`, `accounts_engaged`, `likes`, `comments`, `shares`, `saves`,
  `replies` (claves almacenadas: `views`, `interactions`, `profileVisits`,
  `accountsEngaged`, `likes`, `comments`, `shares`, `saves`, `replies`). Las
  ventanas de más de 30 días se trocean en tramos de 30 días y solo se suman
  métricas aditivas; `accountsEngaged` queda `null` si hay más de un tramo. En
  Facebook se suman las series diarias de `page_post_engagements` y
  `page_actions_post_reactions_total` dentro de la ventana exacta.
- **Demografía de Instagram**: una petición por dimensión
  (`metric=follower_demographics&period=lifetime&metric_type=total_value&breakdown=age|gender|country|city&timeframe=last_30_days`),
  porque la API real responde 500 si se piden varias dimensiones juntas. La API
  devuelve **recuentos absolutos** dentro de `total_value.breakdowns[].results[]`
  (`dimension_values`, `value`); se guarda `share = value / suma(values de esa
  dimensión)` y las etiquetas **tal cual** las devuelve la API (`F`, `M`, `ES`,
  `Sabadell, Cataluña`). Si la cuenta no llega al umbral de 100 seguidores
  (subcódigo `2207001`), no se guardan filas y se añade la nota «Demografía no
  disponible: umbral mínimo de 100 seguidores no alcanzado.». Facebook no tiene
  demografía por API.
- **Publicaciones**: Instagram `/{ig-user-id}/media` (últimos 90 días) con
  campos `id,media_type,media_product_type,caption,permalink,thumbnail_url,timestamp,like_count,comments_count`
  (esa lista **no** incluye visualizaciones: `views` y `engagementRate` quedan
  `null`, nunca 0). Tipos `REELS → reel`, `VIDEO → video`, `STORY → story`,
  `FEED/IMAGE/CAROUSEL → post`. El título es el caption en una sola línea y
  truncado a 120 caracteres (`META_POST_TITLE_MAX_LENGTH`). Facebook
  `/{page-id}/posts` (`reel`/`video` según el permalink, si no `post`); sin
  métricas de like/comentarios en esos campos quedan `null`.
- **Seguidores de Facebook (`page_follows`)**: la serie real es el **total
  acumulado diario** (verificado 2026-12-15). Si llegara como **deltas**
  (heurística: con baseline conocido, todos los valores son menos de la mitad
  del último total almacenado antes de la ventana) se acumulan desde ese
  baseline y se añade al estado la nota «page_follows devuelto como deltas:
  acumulado desde el último total conocido (N seguidores el YYYY-MM-DD)». Sin
  baseline no se acumula.
- **HTTP**: timeout de 15 s (`AbortController`), **un** reintento con espera
  creciente en `429`/`5xx`; si viene `X-Business-Use-Case-Usage` se lee el
  porcentaje máximo (`total_time`/`total_cputime`), se registra en log (sin
  secretos) y la espera crece más si el uso es ≥ 75 %.

## 5. API real verificada (2026-12-15)

Sondeo de solo lectura contra la cuenta real (`kncelados`) con la Graph API
`v23.0`. Resumen de lo que la API devuelve de verdad:

- **Instagram — serie diaria (`period=day`, SIN `metric_type`)**: solo aceptan
  esta forma `reach`, `viewers`, `active_follower_count` y `follower_count`.
  `follower_count` es el delta diario (no se usa); `active_follower_count` es el
  total acumulado diario (p. ej. 462.313 → 463.662) y solo existe desde el
  2026-07-07 y con ≥ 100 seguidores. `GET /{igId}?fields=username,followers_count,media_count`
  devuelve la instantánea actual (463.646 seguidores).
- **Instagram — métricas `metric_type=total_value`**: `views`,
  `total_interactions`, `profile_views`, `accounts_engaged`, `likes`,
  `comments`, `shares`, `saves`, `replies` (y `reach`) **fallan** con
  `period=day` sin `metric_type` («should be specified with parameter
  metric_type=total_value») y con `period=lifetime`. Con
  `metric_type=total_value&period=day&since&until` devuelven **un único total
  por ventana** (verificado que cambia con la ventana: 3 días vs 7 días vs 30
  días). `follows_and_unfollows` responde 200 sin `total_value` y se descarta.
- **Límite de 30 días**: Instagram rechaza cualquier ventana con más de 30 días
  entre `since` y `until` («There cannot be more than 30 days (2592000 s)
  between since and until»). Todas las consultas se trocean en tramos de ≤ 30
  días; la ventana de 90 días son 3 tramos.
- **Backfill de 90 días**: `active_follower_count` y `reach`/`viewers` diarios
  devuelven la serie completa dentro de la retención de 90 días cuando se piden
  en tramos de 30 días (probado con 3 tramos: 2026-09-17 → 2026-12-15). La
  primera colecta pide `since = hoy − 89` para reconstruir esa serie.
- **Visualizaciones de Instagram**: `views` solo existe como total de ventana
  (`total_value`); **no hay serie diaria de visualizaciones**. Por eso la gráfica
  diaria de visualizaciones de Instagram queda **vacía por diseño** (el panel
  muestra «Sin datos para este periodo»), mientras que la tarjeta de
  «Visualizaciones de vídeo» y la columna «Reproducciones» usan el total exacto
  de la ventana (`dataset.extras.instagram(from, to).views`, con la ventana
  anterior para la variación). Nunca se inventa una serie diaria.
- **Alcance de Instagram**: `reach` con `metric_type=total_value` es alcance
  único real de la ventana (crece de forma sublineal: 3 días 324.771, 7 días
  523.500, 30 días 1.711.586; siempre ≥ el máximo diario y < la suma de los días,
  p. ej. 3 días diarios 236.002 + 82.888 + 23.647 = 342.537). Se guarda en
  `analytics_period_reach` para ventanas de ≤ 30 días (7d y 30d, actual y
  anterior); para 90d son 3 tramos y no se puede sumar alcance único → `null` +
  nota. Guardia de integridad: si una métrica devolviera el mismo valor no nulo
  en todas las ventanas/tramos (ignorando `since`/`until`), se descarta a `null`
  con nota en el estado.
- **Demografía de Instagram**: `follower_demographics` con
  `period=lifetime&metric_type=total_value&timeframe=last_30_days` y **una**
  dimensión por petición (`breakdown=age`, `gender`, `country`, `city`); con
  `breakdown=age,gender,country,city` la API responde 500. La forma real es
  `data[0].total_value.breakdowns[0] = { dimension_keys: ["age"], results: [{
  dimension_values: ["18-24"], value: 37384 }, …] }` con **recuentos
  absolutos** (no porcentajes). `share = value / suma(values de la dimensión)`.
- **Facebook**: `page_follows` es el total acumulado diario (124.829 → 125.018
  en 7 días), `page_daily_follows` el delta diario, `page_media_view`,
  `page_post_engagements` y `page_total_media_view_unique` funcionan con
  `period=day` (también hasta 90 días en una sola petición), y
  `page_actions_post_reactions_total` devuelve un objeto por día
  (`{like, love, haha}`) que se suma. `metric_type=total_value` responde 200
  pero sin `total_value`, así que no hay alcance único de ventana: `null` + nota.
  `page_media_view_unique` es métrica inválida.
- **Publicaciones**: `GET /{igId}/media` y `GET /{pageId}/posts` responden 200
  con los campos usados; `view_count` en media devuelve error 36104 (Business
  Discovery), así que las visualizaciones por publicación quedan `null`.

### API real verificada — YouTube (2026-12-15)

Sondeo de solo lectura contra el canal real `Kncelados`
(`UCE-eoLCXj4QYxuA2zaBquew`, 153.000 suscriptores, 1.656 vídeos) con YouTube
Data API v3 y YouTube Analytics API v2:

- **Token**: `POST https://oauth2.googleapis.com/token` (refresh) responde 200
  con `access_token` y `expires_in: 3599`.
- **Data API v3**: `channels?part=contentDetails,statistics&id=<canal>` →
  200 con `subscriberCount: "153000"` (redondeado a 3 cifras significativas) y
  `contentDetails.relatedPlaylists.uploads`. `playlistItems` devuelve 50 ítems
  por página en orden inverso al cronológico (`nextPageToken`; 1.823 ítems
  totales, 6 páginas y 250 vídeos dentro de los últimos 90 días en el sondeo).
  `videos?part=snippet,statistics,contentDetails&id=…` acepta 50 ids por
  petición.
- **Analytics diaria (latencia 2-3 días)**: `dimensions=day` con `views`,
  `estimatedMinutesWatched`, `averageViewDuration`, `averageViewPercentage`,
  `likes`, `comments`, `subscribersGained`, `subscribersLost` → 200, pero la
  última fila disponible era 2026-12-12 en un sondeo del 2026-12-15. Los días
  sin fila se guardan `null` (nunca 0). `likes` puede ser negativo en un día
  (se guarda tal cual lo devuelve la API).
- **Sin límite de 30 días**: a diferencia de la Graph API de Meta, YouTube
  Analytics responde 200 a rangos largos con `dimensions=day` (probado 90 días
  → 87 filas, y 365 días → 363 filas en una sola petición). No hace falta
  trocear rangos.
- **Shorts vs episodios (dimensión, no filtro)**: `filters=creatorContentType==SHORTS`
  responde **400** «Invalid value (SHORTS) given in field parameters.filters».
  La forma válida es la **dimensión**:
  `dimensions=day,creatorContentType&metrics=views,estimatedMinutesWatched` →
  200 (174 filas para 90 días) y `dimensions=creatorContentType` sin día → 200
  con 2 filas. Valores distintos observados: `shorts` y `videoOnDemand` (no
  había `liveStream` en la ventana). La suma de ambos coincide con el total del
  canal (p. ej. 2026-11-16: 76.336 + 4.993 = 81.329 vistas; 30 días:
  1.049.818 + 98.750 = 1.148.568). Cualquier valor distinto de `shorts` se
  cuenta como formato largo.
- **Demografía**: `dimensions=ageGroup&metrics=viewerPercentage` → 200 (7 filas:
  `age13-17` … `age65-`); `dimensions=gender` → 200 (`female`, `male`,
  `genderUserSpecified`). **`dimensions=country` → 400 «The query is not
  supported»**: no hay demografía por país por API (se omite con nota de estado;
  nunca se inventa ni se deduce el porcentaje de audiencia española).
- **Impresiones y CTR**: `metrics=impressions,impressionsCtr` en Analytics →
  **400 «Unknown identifier (impressions)»**. Siguen aplazadas a los informes
  masivos de la YouTube Reporting API
  (`impressions: pendiente (informes masivos)`).
- **Duración de Shorts**: el límite actual de YouTube Shorts es de 3 minutos,
  así que el tipo se decide con `duración ≤ 180 s` → `short` (p. ej. `PT3M` es
  un Short y `PT3M1S` un vídeo).

## 6. Supuestos y decisiones de integridad (YouTube)

- **Token**: `POST /token` con `grant_type=refresh_token`,
  `refresh_token`, `client_id`, `client_secret` (form-urlencoded). Caché en
  memoria por proceso.
- **Suscriptores**: `channels?part=contentDetails,statistics&id=<canal>` →
  `subscriberCount`. YouTube lo **redondea a 3 cifras significativas**
  (comportamiento de la plataforma); se guarda tal cual. La serie diaria hacia
  atrás se deriva de la instantánea de hoy restando el neto
  (`subscribersGained − subscribersLost`) de Analytics de cada día; los días sin
  fila de Analytics (latencia de 2-3 días) arrastran el último total conocido
  (el redondeo de la instantánea deja ese desfase por debajo de su granularidad)
  y sus métricas quedan `null`, nunca 0.
- **Analytics diaria**: `dimensions=day` con `views`,
  `estimatedMinutesWatched`, `averageViewDuration`, `averageViewPercentage`,
  `likes`, `comments`, `subscribersGained`, `subscribersLost`. Las horas se
  guardan como `estimatedMinutesWatched / 60`. Se escribe una fila por cada día
  del rango pedido (`since` … hoy), con `null` en los días sin datos.
- **Shorts vs episodios**: una sola consulta diaria con la dimensión
  `dimensions=day,creatorContentType` (`views`, `estimatedMinutesWatched`) →
  `shortsViews`, `longViews`, `shortsWatchHours`, `longWatchHours` en los
  `extras` diarios. Los valores distintos de `shorts` (`videoOnDemand`,
  `liveStream`, futuros) se agrupan en formato largo; un bucket ausente un día
  concreto queda `null` (no 0). `filters=creatorContentType==SHORTS` está
  prohibido: la API lo rechaza con 400.
- **Extras de periodo (7/30/90)**: dos consultas de Analytics sobre la **ventana
  exacta**: una sin dimensiones (`views`, `estimatedMinutesWatched`,
  `averageViewDuration`, `averageViewPercentage`, `likes`, `comments`) para
  `watchHours`, `avgViewDuration`, `audienceRetention`, `likes`, `comments`, y
  otra con `dimensions=creatorContentType` para Shorts/episodios. No se suman
  promedios diarios. Las claves de `extras` coinciden con los ids de métrica de
  `availability.ts` (`watchHours`, `avgViewDuration`, `audienceRetention`,
  `likes`, `comments`, `shortsViews`, `longViews`, `shortsWatchHours`,
  `longWatchHours`, `impressions: null`, `thumbnailCtr: null`).
- **Impresiones y CTR — APLAZADO**: solo existen en los informes masivos de la
  Reporting API (`channel_reach_basic_a1` / `channel_reach_combined_a1`), que
  requieren un job programado propio; la Analytics API responde 400 «Unknown
  identifier» a `impressions` / `impressionsCtr`. Hasta entonces se guardan como
  `null`, `availability.ts` las marca `unavailable` y el estado incluye la nota
  exacta `impressions: pendiente (informes masivos)`.
- **Alcance**: YouTube Analytics no expone personas únicas; `period_reach` se
  guarda `null` (las impresiones no son alcance).
- **Demografía**: dos consultas de los últimos 30 días con
  `dimensions=ageGroup` y `dimensions=gender`, `metrics=viewerPercentage`.
  `dimensions=country` responde 400 «The query is not supported»: se omite la
  consulta (sin filas de país y, por tanto, sin `spainShare`) y el estado lleva
  la nota «demografía por país: no disponible (YouTube Analytics rechaza
  dimensions=country: «The query is not supported»).». Etiquetas traducidas
  (`age` se elimina, `65-` → `65+`, `male` → `Hombres`, `female` → `Mujeres`,
  `genderUserSpecified` → `Sin especificar`; cualquier otra se guarda tal cual
  recortada) y `share = viewerPercentage / 100`; no se renormaliza.
- **Publicaciones**: se descubre la playlist de subidas
  (`channels?part=contentDetails,statistics` → `relatedPlaylists.uploads`), se
  pagina con `playlistItems` (50 por página) hasta encontrar un vídeo anterior
  a `hoy − 89` o agotar las páginas (tope de 20 páginas → nota de truncado) y se
  enriquece con `videos?part=snippet,statistics,contentDetails` en lotes de 50
  ids. El tipo se decide con la duración ISO-8601: `≤ 180 s` → `short`,
  `> 180 s` → `video` (los Shorts pueden durar hasta 3 minutos; el parser admite
  días/horas/minutos/segundos y decimales). Solo se guardan vídeos de los
  últimos 90 días; `engagementRate = (likes + comments) / views` y `shares`
  queda `null`.
- **Límites**: Data API v3 tiene 10.000 unidades/día por defecto (una colecta
  completa gasta ~25: 1 `channels` + ~6 `playlistItems` + ~5 `videos`); la
  cuota de Analytics API conviene comprobarla en el proyecto (ver auditoría).

## 6 bis. Supuestos y decisiones de integridad (TikTok)

- **Sin verificación contra cuenta real**: no hay credenciales todavía; los
  endpoints y formas de respuesta se implementaron según la documentación de la
  Business Accounts API v1.3 y se cubren con fixtures. Al conectar credenciales
  hay que verificar los nombres exactos de los campos devueltos.
- **Seguidores**: `follower_count` de `user/info` se guarda **solo como
  instantánea del día de hoy**. No se rellena una serie histórica hacia atrás:
  los días anteriores quedan `null` y el estado incluye la nota de instantánea.
- **Sin serie diaria de visualizaciones**: `daily[].views` siempre es `null`.
  Los acumulados por vídeo (`view_count`) se guardan en `analytics_posts` y se
  suman para las ventanas de periodo (vídeos publicados dentro de la ventana),
  pero **nunca** se reparten por días.
- **Publicaciones**: `video/list` se pagina con `cursor`/`has_more` (20 por
  página, tope de 20 páginas con nota de truncado). Cada vídeo se mapea a
  `StoredPostRow` con `type: "short"`, `publishedAt` derivado de `create_time`
  en Europe/Madrid, contadores `view_count`/`like_count`/`comment_count`/`share_count`
  (`null` si faltan), miniatura `cover_image_url` y URL `share_url`; solo se
  guardan los de los últimos 90 días. `engagementRate = (likes + comments + shares) / views × 100`.
- **Alcance**: `periodReach.reach` siempre `null`; TikTok solo expone alcance
  por vídeo y sumarlo duplicaría usuarios.
- **Extras de periodo**: se escriben `views`, `likes`, `comments`, `shares` y
  `engagementRate` sumando los acumulados por vídeo publicados en cada ventana
  7/30/90; `profileVisits`, `avgWatchTime` y `completionRate` se guardan `null`
  porque requieren endpoints de insights no consultados en esta colecta.
- **Fallos parciales**: si `user/info` o `video/list` falla pero el otro
  responde, se conserva la colección parcial y la nota de estado contiene
  «Recolecta parcial: …». El vocabulario de `IntegrationState` no tiene estado
  `partial`, así que el estado queda `ok` con ese mensaje; un fallo de
  autenticación o de ambas llamadas lanza error y queda `error`.
- **HTTP**: un único reintento con espera creciente en `429`/`5xx` mediante el
  helper compartido; `401`/`403` no se reintentan y limpian la caché de token.

## 7. Comprobaciones y pruebas

- `bun test` cubre los proveedores con `fetch` simulado (sin red): parseo de
  series multi-métrica y error por métrica → `null`, instantánea + serie de
  seguidores, fallback de alcance de periodo, umbral demográfico, mapeo de
  publicaciones y engagement, `appsecret_proof`, reintento en 429 con cabecera
  de uso, timeout abortado, refresco y caché de token de YouTube, Analytics
  diaria, separación Shorts/episodios con la dimensión `creatorContentType`
  (nunca `filters`), días con latencia en `null`, demografía traducida y omisión
  de país con nota, paginación y lotes de 50 de la playlist de subidas, duración
  ISO-8601 y umbral de 180 s; troceado de ventanas de 30 días y backfill de
  90 días de Instagram,
  guardia de semántica de ventana (`total_value` idéntico en todas las ventanas
  → `null` + nota), demografía por dimensión con recuentos absolutos; TikTok
  (configuración ausente sin red, `client_credentials`/`refresh_token`, caché de
  token, `user/info`, paginación de `video/list`, fechas Europe/Madrid, nulos
  preservados, extras de periodo, fallos parciales, 401 sin reintento y
  429/5xx con un único reintento); `collect.ts`
  (aislamiento, ventana `since` con backfill de 90 días en la primera colecta,
  secuencia de escrituras con store espía, reporte y `not-connected`); y el
  endpoint de cron (503/401/409/200/500, cabecera `Cache-Control: no-store`).
- `metrics.ts`: la tarjeta y la fila de «Visualizaciones» usan
  `agg.views ?? extras.views` (y la ventana anterior para la variación); con
  ambos ausentes queda `null`, nunca 0.
- `bun run build` ejecuta `astro check` + build.
- No se registran secretos: los errores y logs usan solo origen + ruta (sin
  query) y nunca el token ni el `appsecret_proof`.

## 8. Pendiente / fuera de alcance

- **TikTok**: colector implementado, pero pendiente de aprobación de la app y
  credenciales reales (`TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET`). Métricas
  pendientes de endpoints de insights adicionales: visitas al perfil, tiempo
  medio de visualización, porcentaje de finalización, demografía y series
  diarias históricas si la API las ofrece; verificar los campos reales al
  conectar.
- Spotify (CSV manual).
- Job programado de la Reporting API de YouTube para impresiones y CTR.
- Demografía por país de YouTube: la Analytics API rechaza
  `dimensions=country` (400), así que no hay países ni porcentaje de audiencia
  española de YouTube hasta que exista otra fuente oficial.
- Reconstruir un rango histórico antiguo más allá de la retención de la API
  (la primera colecta ya hace un backfill de 90 días; después se refrescan los
  últimos 2-3 días).
- Alcance único de Instagram para ventanas de más de 30 días (la API limita la
  consulta a 30 días; se guarda `null` + nota).
- Visualizaciones por publicación de Instagram: la lista de media no las expone
  (error 36104 en `view_count`); quedan `null`.
- Configuración del cron en `vercel.json` y alta de las variables en Vercel
  (paso de despliegue).
