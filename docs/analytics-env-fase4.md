# Analytics Fase 4 — variables de entorno, colectores diarios y cron

> Guía operativa de la **Fase 4 (T14/T15)**: colectores diarios de Meta
> (Instagram + Facebook) y YouTube, y endpoint de cron que los ejecuta y escribe
> en Supabase. Los nombres de variable de este documento son los **definitivos**.
> La auditoría de capacidades y límites reales de cada API está en
> `docs/research/analytics-integraciones.md`; la guía general del dashboard, en
> `docs/analytics.md`.
>
> TikTok y Spotify **no** forman parte de esta entrega: TikTok queda pendiente
> de su Business Accounts API y Spotify es solo importación manual por CSV.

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
    "youtube": { "state": "ok", "daysWritten": 4 }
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

Orden por familia: Meta (Instagram, Facebook) y después YouTube. Cada
plataforma está **aislada**: un fallo se registra como `state: "error"` con su
mensaje, conserva el `lastUpdated` del último éxito y **no** aborta las demás.

1. **Ventana de re-captura** por plataforma:
   `since = max(último día almacenado − 2, hoy − 3 días)` (fechas Europe/Madrid).
   Se reescriben los últimos 2-3 días para absorber la latencia de 24-48 h de
   las APIs. Sin histórico previo, `since = hoy − 3 días`.
2. **Escritura idempotente** vía `AnalyticsStore`:
   - `upsertDaily` (una fila por plataforma + día; métricas ausentes = `null`,
     nunca `0`),
   - `upsertPeriodReach` y `upsertPeriodExtras` para las tres ventanas preset
     que terminan hoy (7/30/90 días),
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
- **Seguidores de Instagram**: se pide la instantánea actual
  (`GET /{ig-user-id}?fields=followers_count`) y la serie diaria
  `active_follower_count` (`period=day`). Para `hoy` se guarda la serie si
  existe y, si no, la instantánea; el resto de días usa la serie. Si
  `active_follower_count` no está disponible (umbral de 100 seguidores o fecha
  anterior al 2026-07-07), solo se guarda la instantánea de hoy y se añade una
  nota al estado.
- **Alcance por ventana (fallback de integridad)**: Instagram y Facebook solo
  exponen alcance **diario** único. No se suma el alcance diario. Para las tres
  ventanas se escribe `analytics_period_reach.reach = null` y se añade a la
  nota de estado: «Alcance único por ventana no disponible en la API (solo
  alcance diario); se almacena null y se muestra —.». Por eso
  `engagementRate` de periodo queda `null` (depende del alcance).
- **Extras de periodo**: se calculan con consultas de Insights por la **ventana
  exacta** (`since`/`until` de cada ventana 7/30/90), sumando solo métricas
  aditivas (interacciones, me gusta, comentarios, compartidos, guardados,
  visitas al perfil, reacciones), nunca promedios ni alcances.
- **Demografía de Instagram**: una consulta
  `metric=follower_demographics&breakdown=age,gender,country,city&timeframe=last_30_days&timezone=Europe/Madrid`.
  Meta devuelve porcentajes 0-100 y se almacenan como share 0..1; si el
  `breakdown` trae varias dimensiones cruzadas, cada dimensión se marginaliza
  (suma de shares con el mismo valor) sin renormalizar. Si la cuenta no llega
  al umbral de 100 seguidores (error de umbral/subcódigo `2207001`), no se
  guardan filas y se añade nota «Demografía no disponible: umbral mínimo de
  100 seguidores no alcanzado.». Facebook no tiene demografía por API.
- **Publicaciones**: Instagram `/{ig-user-id}/media` (últimos 90 días) con
  tipos `REELS → reel`, `VIDEO → video`, `STORY → story`, `FEED/IMAGE/CAROUSEL →
  post`. La lista de media no incluye `views`; si no viene, `views` y
  `engagementRate` quedan `null` (nunca 0). Si la respuesta incluye
  `views`/`insights`, `engagementRate = (likes + comments) / views`.
  Facebook `/{page-id}/posts` (`reel`/`video` según el permalink, si no
  `post`); sin métricas de like/comentarios en esos campos quedan `null`.
- **Seguidores de Facebook (`page_follows`)**: se asume que la serie es el
  **total acumulado diario**. Si llega como **deltas** (heurística: con
  baseline conocido, todos los valores son menos de la mitad del último total
  almacenado antes de la ventana) se acumulan desde ese baseline y se añade al
  estado la nota «page_follows devuelto como deltas: acumulado desde el último
  total conocido (N seguidores el YYYY-MM-DD)». Sin baseline no se acumula.
- **HTTP**: timeout de 15 s (`AbortController`), **un** reintento con espera
  creciente en `429`/`5xx`; si viene `X-Business-Use-Case-Usage` se lee el
  porcentaje máximo (`total_time`/`total_cputime`), se registra en log (sin
  secretos) y la espera crece más si el uso es ≥ 75 %.

## 5. Supuestos y decisiones de integridad (YouTube)

- **Token**: `POST /token` con `grant_type=refresh_token`,
  `refresh_token`, `client_id`, `client_secret` (form-urlencoded). Caché en
  memoria por proceso.
- **Suscriptores**: `channels?part=statistics` → `subscriberCount`. YouTube lo
  **redondea a 3 cifras significativas** (comportamiento de la plataforma); se
  guarda tal cual. La serie diaria hacia atrás se deriva de la instantánea
  restando el neto (`subscribersGained − subscribersLost`) de Analytics de cada
  día; los días sin fila de Analytics aportan 0.
- **Analytics diaria**: `dimensions=day` con `views`,
  `estimatedMinutesWatched`, `averageViewDuration`, `averageViewPercentage`,
  `likes`, `comments`, `subscribersGained`, `subscribersLost`. Las horas se
  guardan como `estimatedMinutesWatched / 60`.
- **Shorts vs episodios**: dos consultas diarias con
  `filters=creatorContentType==SHORTS` y `creatorContentType==VIDEO_ON_DEMAND`
  (`views`, `estimatedMinutesWatched`) → `shortsViews`, `longViews`,
  `shortsWatchHours`, `longWatchHours` en los `extras` diarios.
- **Extras de periodo (7/30/90)**: consultas de Analytics sobre la **ventana
  exacta** (sin dimensiones) para `watchHours`, `avgViewDuration`,
  `audienceRetention`, `likes`, `comments`, y consultas filtradas por
  `creatorContentType` para Shorts/episodios. No se suman promedios diarios.
- **Impresiones y CTR — APLAZADO**: solo existen en los informes masivos de la
  Reporting API (`channel_reach_basic_a1` / `channel_reach_combined_a1`), que
  requieren un job programado propio. Hasta entonces se guardan como `null` y
  el estado incluye la nota exacta
  `impressions: pendiente (informes masivos)`.
- **Alcance**: YouTube Analytics no expone personas únicas; `period_reach` se
  guarda `null` (las impresiones no son alcance).
- **Demografía**: tres consultas de los últimos 30 días con
  `dimensions=ageGroup`, `dimensions=gender` y `dimensions=country`,
  `metrics=viewerPercentage`. Se guarda el **código etiqueta tal cual** lo
  devuelve la API (`age18-24`, `male`, `ES`) y `share = viewerPercentage / 100`;
  no se inventan nombres ni se renormaliza.
- **Publicaciones**: se descubre la playlist de subidas
  (`channels?part=contentDetails` → `relatedPlaylists.uploads`), se leen sus
  últimos 50 `playlistItems` y se enriquecen con
  `videos?part=snippet,statistics,contentDetails`. El tipo se decide con la
  duración ISO-8601: `≤ 60 s` → `short`, `> 60 s` → `video` (el parser admite
  días/horas/minutos/segundos y decimales). Solo se guardan vídeos de los
  últimos 90 días; `engagementRate = (likes + comments) / views`.
- **Límites**: Data API v3 tiene 10.000 unidades/día por defecto; la cuota de
  Analytics API conviene comprobarla en el proyecto (ver auditoría).

## 6. Comprobaciones y pruebas

- `bun test` cubre los proveedores con `fetch` simulado (sin red): parseo de
  series multi-métrica y error por métrica → `null`, instantánea + serie de
  seguidores, fallback de alcance de periodo, umbral demográfico, mapeo de
  publicaciones y engagement, `appsecret_proof`, reintento en 429 con cabecera
  de uso, timeout abortado, refresco y caché de token de YouTube, Analytics
  diaria, filtros Shorts/episodios, demografía, duración ISO-8601, playlist de
  subidas; `collect.ts` (aislamiento, ventana `since`, secuencia de escrituras
  con store espía, reporte y `not-connected`); y el endpoint de cron
  (503/401/409/200/500, cabecera `Cache-Control: no-store`).
- `bun run build` ejecuta `astro check` + build.
- No se registran secretos: los errores y logs usan solo origen + ruta (sin
  query) y nunca el token ni el `appsecret_proof`.

## 7. Pendiente / fuera de alcance

- TikTok (Business Accounts API con revisión de app) y Spotify (CSV manual).
- Job programado de la Reporting API de YouTube para impresiones y CTR.
- Reintento/backfill histórico más allá de los últimos 3 días si se quiere
  reconstruir un rango antiguo (hoy la ventana sigue la fórmula de 2-3 días).
- Configuración del cron en `vercel.json` y alta de las variables en Vercel
  (paso de despliegue).
