# Dashboard privado de analítica (`/analytics`)

> Guía de instalación, operación y entrega del dashboard privado de estadísticas
> sociales de KNCELADOS. El detalle de autenticación, sesión y limitación de intentos
> está en `docs/analytics-auth.md`; la auditoría de integraciones por plataforma, en
> `docs/research/analytics-integraciones.md`.

## 1. Qué es

- Dashboard **privado de solo lectura** en `https://www.kncelados.com/analytics`,
  destinado a la agencia de representación.
- **Sin enlaces** desde la navegación pública ni desde el resto del sitio.
- **No indexable** por cuatro vías combinadas:
  1. `meta robots noindex` en la página privada;
  2. cabecera `X-Robots-Tag: noindex, nofollow` aplicada por `src/middleware.ts`;
  3. `Disallow: /analytics` en `public/robots.txt`;
  4. filtro `!page.includes("/analytics")` en la integración sitemap de
     `astro.config.mjs`.
- **Cabeceras privadas** en todas las respuestas bajo `/analytics` y
  `/api/analytics` (incluida la pantalla de acceso, los `401` y las
  redirecciones):
  `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`,
  `Vary: Cookie`, `X-Robots-Tag: noindex, nofollow`.
- La agencia tiene **solo lectura**: no conecta cuentas, no modifica datos, no publica
  contenido y no ve credenciales de las plataformas.

## 2. Arquitectura

| Pieza | Ruta | Papel |
|---|---|---|
| Páginas privadas (SSR) | `src/pages/analytics/index.astro`, `src/pages/analytics/login.astro`, `src/pages/analytics/[platform].astro` | Dashboard, pantalla de acceso y vista de detalle por plataforma |
| Layout privado | `src/layouts/AnalyticsLayout.astro` | Cabecera y estructura propias; **no** usa el `Layout.astro` público, así que la cabecera/pie públicos, el vídeo ni los estilos de mayúsculas se aplican aquí |
| Estilos | `src/styles/analytics.css` | CSS plano, sin Tailwind, solo para las páginas privadas |
| Capa de datos | `src/lib/analytics/index.ts` (`getDashboardView`), `metrics.ts`, `period.ts`, `format.ts`, `types.ts`, `demo.ts`, `availability.ts` | Agregación en servidor y contrato `AnalyticsDataset` |
| Autenticación | `src/lib/analytics/auth.ts`, `src/middleware.ts`, `src/pages/api/analytics/login.ts`, `src/pages/api/analytics/logout.ts` | Hash bcrypt, cookie firmada 7 días, limitador de intentos y protección de rutas |
| Gráficas | `chart.js` | Se empaqueta **solo** en las páginas privadas, nunca en la web pública |
| Hash de contraseña | `bcryptjs` | Verificación en servidor y script `scripts/analytics-password.mjs` |

- `AnalyticsDataset` es el contrato de entrada (series diarias, extras por plataforma,
  publicaciones, estado por plataforma). `getDashboardView` resuelve periodo, datos y
  agregados **en el servidor**; las páginas no hacen cálculos ni llaman a APIs externas.
- Detalle completo de autenticación, sesión, cookie y limitación de intentos →
  `docs/analytics-auth.md`.

## 3. Variables de entorno

| Variable | Contenido | Obligatoria |
|---|---|---|
| `ANALYTICS_PASSWORD_HASH` | Hash bcrypt (coste 12) de la contraseña única compartida con la agencia. El script lo imprime en base64url (sin `$`) porque Vite expande los `$` de los ficheros de entorno; también se acepta el bcrypt en claro o con los `$` escapados | Sí |
| `ANALYTICS_SESSION_SECRET` | Secreto aleatorio de 32 caracteres o más (base64url) para firmar la sesión | Sí |
| `ANALYTICS_DEMO_MODE` | `true` fuerza el conjunto de datos de ejemplo. **Solo válido fuera de producción** (ver §6) | No |

- Se leen con `import.meta.env` (convención del repo) y nunca se exponen al frontend.
- Si faltan las dos obligatorias, el acceso privado se considera no configurado: el
  login responde `503` y cualquier cookie existente se trata como inválida.
- `.env.example` recoge los **nombres** de las variables sin valores reales; el `.env`
  local está en `.gitignore` y no se versiona.
- **Añadirlas en Vercel**: Project Settings → Environment Variables. Crea
  `ANALYTICS_PASSWORD_HASH` y `ANALYTICS_SESSION_SECRET` en el entorno
  *Production* (y en *Preview* si quieres probar el acceso en previews). Los cambios
  no se aplican hasta el siguiente despliegue.

## 4. Instalación local

```bash
bun install
bun run analytics:password "frase-larga-de-al-menos-12"   # imprime el hash y el secreto
bun run dev
```

1. Copia las dos líneas que imprime el script
   (`ANALYTICS_PASSWORD_HASH='...'`, `ANALYTICS_SESSION_SECRET='...'`) en `.env`
   (no versionado). Si `ANALYTICS_SESSION_SECRET` ya existe en el entorno, el script
   lo reutiliza sin cambiarlo. La línea del hash va **tal cual la imprime** (base64url,
   sin `$`): si pegas el hash bcrypt en claro en un fichero de entorno, Vite expande
   los `$` y la contraseña deja de coincidir (síntoma: «Contraseña incorrecta»
   siempre). En Vercel el bcrypt en claro también funciona; si el hash llega mal
   formado, el login responde `503` (no configurado) en lugar de `401`.
2. Abre `http://localhost:4321/analytics`.
3. En desarrollo se muestra el conjunto de datos de ejemplo; el modo demo nunca se
   renderiza en producción (§6).
4. En local la cookie se emite sin `Secure` porque no hay HTTPS; en el despliegue (o
   bajo HTTPS) sí lo lleva.

## 5. Cambiar la contraseña e invalidar sesiones

1. Genera un hash nuevo:

   ```bash
   bun run analytics:password "<nueva contraseña de al menos 12 caracteres>"
   ```

2. Sustituye `ANALYTICS_PASSWORD_HASH` en el entorno del despliegue (Vercel →
   Environment Variables). Opcionalmente, rota también `ANALYTICS_SESSION_SECRET` si
   sospechas que el secreto se ha filtrado; pasar un secreto nuevo invalida las
   sesiones sin cambiar la contraseña.
3. Vuelve a desplegar para que las funciones carguen los valores nuevos.

- **Toda sesión existente queda invalidada al instante**: el token de sesión se firma
  sobre la huella `sha256(ANALYTICS_PASSWORD_HASH)`, así que las cookies emitidas con
  el hash anterior dejan de ser válidas sin almacenar sesiones en el servidor.
- Duración de sesión: **7 días** (`Max-Age=604800`). Cookie
  `knc_analytics_session`, `HttpOnly`, `SameSite=Strict`, `Path=/`, con `Secure` en
  HTTPS.
- No hay usuarios, registro, correo ni recuperación de contraseña: si se pierde,
  genera una nueva con este procedimiento.

## 6. Modo demostración

- La UI lo etiqueta de forma explícita como **«Datos de ejemplo»**.
- Las cifras son ficticias y deterministas para un mismo día
  (`src/lib/analytics/demo.ts`): el mismo día produce siempre las mismas cifras.
- Regla efectiva (`isDemoMode()` en `src/lib/analytics/index.ts`):
  1. si `VERCEL_ENV === "production"` → **siempre desactivado**;
  2. si `ANALYTICS_DEMO_MODE === "true"` → activado (útil en local o en previews);
  3. en cualquier otro caso → activado solo si `import.meta.env.DEV === true`.
- En producción el modo demo nunca se renderiza, aunque alguien defina
  `ANALYTICS_DEMO_MODE=true`.
- En desarrollo el demo está activo por defecto porque `DEV` es `true`. Para ver el
  estado sin datos en local, arranca una build de producción en preview:
  `bun run build && bun run preview` (`DEV` es `false` y no hay `VERCEL_ENV`). Ten en
  cuenta que `ANALYTICS_DEMO_MODE=false` **no** desactiva el demo en `bun run dev`:
  el paso 3 vuelve a activarlo por `DEV === true`.
- En producción sin integraciones conectadas el dashboard muestra «Sin datos» / «—»
  y el estado de cada plataforma es `not-connected`. Nunca ceros ni históricos
  inventados.

## 7. Integraciones (Fase 4) — guía paso a paso

> La auditoría de viabilidad, permisos, límites y métricas disponibles de cada
> plataforma está en `docs/research/analytics-integraciones.md`.
>
> **Los nombres de variable de esta sección son PROPUESTOS para la Fase 4**: todavía
> no existen en el repositorio ni en `.env.example`. Se fijarán al implementar las
> integraciones.

Reglas comunes a todas las plataformas:

- Solo APIs oficiales gratuitas; sin scraping, sin automatización de login ni
  contraseñas de las redes.
- Las credenciales y tokens viven **solo en el servidor** (variables de entorno o
  tablas privadas de Supabase accesibles con la clave de servicio). Nunca en el
  frontend ni en el repositorio.
- La agencia nunca ve ni introduce credenciales: las conexiones las hace la
  administración. El dashboard solo lee datos ya almacenados.
- Latencia: muchas métricas se recalculan con 24-48 h de retraso. Cada ejecución
  diaria vuelve a capturar los **últimos 2-3 días** en lugar de darlos por cerrados.
- Pedir siempre el menor scope posible y tokens de solo lectura de estadísticas.

### Instagram y Facebook (Meta)

- **App**: crear una app en Meta for Developers (developers.facebook.com) con los
  productos *Facebook Login* / *Instagram* y *Pages API*. Cuenta de Instagram
  profesional (Business o Creator) y página de Facebook asociada.
- **Credenciales**: `META_APP_ID`, `META_APP_SECRET` (panel de la app), `IG_USER_ID`
  (ID de la cuenta profesional), `FB_PAGE_ID`.
- **Scopes**: `instagram_basic`, `instagram_manage_insights`,
  `pages_read_engagement` (Instagram vía Facebook Login; la variante Instagram Login
  pierde `viewers`, `total_views`, `active_follower_count` y
  `follower_demographics_percentage`); `read_insights` y `pages_read_engagement` para
  la página de Facebook (token de página de un usuario con la tarea `analyze`).
- **Revisión de app**: *Advanced Access* solo es necesario si se sirven cuentas que no
  son propias; con la cuenta propia de KNCELADOS basta el acceso estándar. Los
  permisos de página se conceden durante la autorización.
- **Verificar antes de conectar**: las métricas obsoletas de Facebook
  (`page_impressions*`, `page_fans`, demografía...) devuelven `invalid-metric` y las
  fechas de retiro que publica Meta son contradictorias. Comprobar métrica a métrica
  en la cuenta real; impresiones/alcance clásicos y demografía de Facebook no salen
  de la API y quedan como «—» (proceden de UI/CSV).

### TikTok

- **App**: crear una app en TikTok for Developers (developers.tiktok.com) con
  Login Kit y aprobación de la TikTok API. Para métricas diarias hace falta la
  **Business Accounts API** (portal de TikTok for Business): scope «TikTok Accounts»,
  autorización del titular de la cuenta y, desde el 2026-03-20, presentar el
  formulario de solicitud de acceso a Accounts API antes de enviar la app o ampliar
  el scope. El nivel de cuenta exigido no está documentado: verificarlo.
- **Credenciales**: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.
- **Scopes (Display)**: `user.info.basic`, `user.info.profile`, `user.info.stats`,
  `video.list`.
- **Revisión de app**: obligatoria (Login Kit + aprobación de TikTok API; Accounts API
  añade su propio formulario y revisión).
- **Límites**: Display 600 req/min por endpoint; Accounts API 40 QPM por cuenta
  autorizada y endpoint y 600 QPM combinadas por app (plan básico).

### YouTube

- **App / acceso**: proyecto en Google Cloud (console.cloud.google.com) con
  *YouTube Data API v3*, *YouTube Analytics API* y, si se quiere el CTR de
  miniaturas, *YouTube Reporting API*. Cuenta de Google propietaria del canal.
- **Credenciales**: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `YT_CHANNEL_ID`.
- **Scopes**: `yt-analytics.readonly` (+ `youtube.readonly`).
- **Revisión de app**: OAuth de Google; los permisos son de solo lectura sobre el
  canal autorizado.
- **Cuota**: Data API 10.000 unidades/día por defecto. La cuota de la Analytics API no
  figura en la documentación consultada: comprobar en el proyecto antes de programar
  la frecuencia.
- **Miniaturas**: impresiones y CTR solo salen de la Reporting API (informes masivos
  `channel_reach_basic_a1` / `channel_reach_combined_a1`), que exige un job programado
  aparte. Hasta que exista, esas métricas se muestran como «—».

### Spotify

- **Sin API pública de analítica**: no hay credenciales que obtener.
- **Procedimiento**: la administración descarga el CSV por gráfica/sección desde
  creators.spotify.com (solo web) y lo importa mediante una **utilidad privada de
  administración**, inaccesible para la agencia. La agencia nunca conecta cuentas ni
  escribe datos.
- **Ojo con «Followers»**: en Spotify for Creators son las personas que empezaron a
  seguir **en el periodo**, no un total acumulado; el total al cierre solo puede
  construirse desde el histórico importado.

### Almacenamiento (propuesta de variables para Fase 4)

- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` — base de datos y clave de servicio
  (solo servidor).
- `CRON_SECRET` — protección del endpoint del cron (§8).
- `.env.example` se ampliará con estos nombres cuando se implementen; hoy solo figuran
  las variables de acceso privado.

## 8. Almacenamiento y actualización automática (Fase 4/5)

**Estado actual (implementado)**:

- Contrato de datos `AnalyticsDataset` y capa de agregación en servidor
  (`src/lib/analytics/*`), incluida la tabla de disponibilidad
  (`availability.ts`) y el generador determinista de demo.
- Acceso privado completo: hash bcrypt, cookie firmada 7 días, limitación de intentos,
  middleware de protección y endpoints `login`/`logout`.
- UI privada del dashboard (páginas, layout, estilos y gráficas) sobre ese contrato.

**Diseño previsto (Fase 4/5, todavía no implementado)**:

- **Supabase** (plan gratuito, compatible con Vercel) como almacén:
  - métricas diarias por plataforma y fecha;
  - instantáneas de publicaciones (para refrescar estadísticas de publicaciones ya
    existentes);
  - estado y última actualización correcta por plataforma;
  - tokens de plataforma, accesibles solo con la clave de servicio del servidor y
    nunca expuestos al cliente.
- **Cron diario de Vercel**: `GET /api/cron/analytics`, protegido con `CRON_SECRET`,
  una ejecución al día. Cada plataforma se procesa aislada: si una falla, se conservan
  sus últimos datos válidos con su marca de tiempo y el fallo queda en su estado, sin
  bloquear a las demás. Fetch de los últimos 2-3 días para absorber la latencia de
  24-48 h, escrituras idempotentes (upsert por plataforma + fecha) para no duplicar
  registros, reintentos con espera creciente y renovación de tokens cuando la
  plataforma lo permita.
- **El dashboard lee solo la base de datos**: ninguna llamada a APIs externas al
  renderizar una página. `loadDataset` de `src/lib/analytics/index.ts` es el único
  punto a conectar; se mantiene el contrato `AnalyticsDataset` y la UI no cambia.
- El modo demo sigue **desactivado en producción** también tras conectar las
  integraciones.

## 9. Métricas disponibles y pendientes

Fuente única de verdad: `src/lib/analytics/availability.ts` (estados `api`, `partial`,
`manual`, `unavailable`). «—» con tooltip sustituye siempre a cualquier dato no
disponible; nunca se muestra 0.

### Instagram

| Métrica | Estado | Origen y motivo |
|---|---|---|
| Seguidores | API | `active_follower_count` diario (API desde el 2026-07-07; cuentas con ≥100 seguidores) |
| Crecimiento | API | Variación % frente al cierre del periodo anterior |
| Visualizaciones | API | Métrica `views`, agregado diario |
| Cuentas alcanzadas | API | `reach` estimado del periodo; no es la suma del alcance diario |
| Interacciones | API | `total_interactions` (me gusta + comentarios + compartidos + guardados) |
| Me gusta / Comentarios / Compartidos / Guardados | API | Métricas `likes`, `comments`, `shares`, `saved` |
| Visitas al perfil | API | `profile_views` |
| Engagement | API | Cálculo propio: interacciones ÷ cuentas alcanzadas |
| Reproducciones de Reels | API | Insights por contenido de los Reels del periodo |
| Tiempo medio de visualización en Reels | API | `ig_reels_avg_watch_time` |
| Impresiones de Stories | Parcial | La API solo conserva las Stories 24 h; el histórico depende de capturas diarias |
| Cuentas alcanzadas en Stories | Parcial | Mismo motivo |
| Respuestas a Stories | Parcial | Mismo motivo |

### TikTok

| Métrica | Estado | Origen y motivo |
|---|---|---|
| Seguidores | API | `follower_count` (Display API) |
| Crecimiento | Parcial | Altas y bajas diarias de la Business Accounts API |
| Visualizaciones | Parcial | Display API solo da el acumulado por vídeo; el dato diario requiere Business Accounts API o capturas propias |
| Visitas al perfil | Parcial | Display API no lo expone; requiere cuenta TikTok for Business con Business Accounts API |
| Me gusta / Comentarios / Compartidos | Parcial | Business Accounts API o acumulados por vídeo de la Display API |
| Tiempo medio de visualización | Parcial | `average_time_watched`, solo Business Accounts API |
| Porcentaje de finalización | Parcial | `full_video_watched_rate`, solo Business Accounts API |
| Engagement | Parcial | Cálculo propio: (me gusta + comentarios + compartidos) ÷ visualizaciones |
| Alcance | No disponible | La API solo expone alcance por vídeo; no se agrega para no duplicar usuarios |

### YouTube

| Métrica | Estado | Origen y motivo |
|---|---|---|
| Suscriptores | API | Data API v3, `subscriberCount` |
| Nuevos suscriptores | API | Analytics API: `subscribersGained` − `subscribersLost` |
| Visualizaciones | API | Analítica: métrica `views` |
| Horas de reproducción | API | `estimatedMinutesWatched` ÷ 60 |
| Duración media de visualización | API | `averageViewDuration` |
| Impresiones | API | `video_thumbnail_impressions` del informe masivo `channel_reach_combined_a1` (Reporting API); una impresión no equivale a una persona alcanzada |
| CTR de miniaturas | API | `video_thumbnail_impressions_ctr` del mismo informe masivo |
| Retención de audiencia | API | `averageViewPercentage`; la curva de retención por vídeo no se agrega |
| Me gusta / Comentarios | API | Métricas `likes`, `comments` |
| Visualizaciones de Shorts / de episodios completos | API | `creatorContentType` = `SHORTS` / `VIDEO_ON_DEMAND` |
| Horas de reproducción en Shorts / en episodios completos | API | `estimatedMinutesWatched` por `creatorContentType` ÷ 60 |
| Alcance | No disponible | YouTube Analytics no expone alcance único de personas; las impresiones no equivalen a personas alcanzadas |

### Facebook

| Métrica | Estado | Origen y motivo |
|---|---|---|
| Seguidores | API | `page_follows` |
| Crecimiento | API | `page_daily_follows` y bajas diarias |
| Alcance | Parcial | `page_total_media_view_unique` (personas únicas alcanzadas por el contenido); las métricas clásicas de alcance (`page_impressions_unique`) están obsoletas |
| Visualizaciones | API | `page_media_view` |
| Interacciones | API | `page_post_engagements` (reacciones + comentarios + compartidos) |
| Reacciones | API | `page_actions_post_reactions_total` |
| Comentarios / Compartidos | API | Comentarios y compartidos de las publicaciones del periodo |
| Reproducciones de Reels | API | `page_video_views` |
| Impresiones, alcance clásico y demografía | No disponible | Métricas obsoletas en la API (`invalid-metric`); proceden de la interfaz o de exportación CSV |

### Spotify (solo CSV manual)

| Métrica | Estado | Origen y motivo |
|---|---|---|
| Seguidores | CSV manual | Acumulados a partir de las importaciones de Spotify for Creators, que informa de altas del periodo, no del total |
| Oyentes | CSV manual | Oyentes únicos estimados del periodo; no es audiencia deduplicada entre periodos |
| Reproducciones | CSV manual | Reproducciones de audio de más de 30 s; no son visualizaciones de vídeo |
| Horas de consumo | CSV manual | Tiempo de consumo del periodo |
| Retención | CSV manual | Porcentaje medio del episodio escuchado; no hay curva por episodio accesible por API |
| Evolución de audiencia | CSV manual | Variación % de oyentes frente al periodo anterior |
| Alcance | No disponible | Spotify no expone alcance de cuentas; publica oyentes únicos, que no son lo mismo |

### Pendientes de esta relación

- **Integraciones reales** de Instagram, Facebook, TikTok, YouTube (Fase 4).
- **Histórico persistido** en Supabase (hoy solo demo o estado vacío) (Fase 4).
- **Cron diario** de actualización y reintentos (Fase 5).
- **Importación CSV de administración** para Spotify (utilidad privada) (Fase 4).
- **Tokens OAuth**: emisión, almacenamiento en servidor y renovación (Fase 4).
- **Informe masivo de Reporting API** para impresiones y CTR de YouTube (Fase 4).
- **Demografía** (S11): Instagram (API, con umbrales y top 45), YouTube (API); el
  dashboard debe respetar la disponibilidad real por plataforma; en Facebook no hay
  demografía y en Spotify solo hay CSV.

## 10. Pruebas

### Automáticas (`bun test`)

- `src/lib/analytics/analytics.test.ts` — formato es-ES y cifras compactas, porcentajes
  con coma decimal y signo, ausencia como «—» (nunca 0), periodos (30 días por defecto,
  7 y 90 días, rango personalizado, rangos inválidos → por defecto, comparación con el
  periodo anterior de igual duración), `todayInMadrid` independiente de la zona horaria
  de la máquina, agregación (crecimiento neto, cobertura parcial sin inventar días
  ausentes, series vacías → null, cuatro tarjetas del resumen, visualizaciones de vídeo
  sin las escuchas de Spotify, alcance nunca sumado, Shorts separados de episodios
  completos, engagement calculado, recálculo al cambiar de periodo), reglas de
  integridad (sin variación sin periodo comparable), dataset vacío sin ceros y
  determinismo del demo.
- `src/lib/analytics/auth.test.ts` — comprobación bcrypt, hash inválido sin lanzar,
  ida y vuelta del token, caducidad (`expired`), firma manipulada u otro secreto
  (`bad-signature`), cambio de hash que invalida tokens anteriores, tokens malformados,
  nonces distintos, atributos de la cookie y `Secure` solo cuando corresponde, cookie
  de borrado inmediato, lectura de la cookie entre otras, sesión inválida sin cookie,
  basura o sin configuración, limitador (5 intentos y bloqueo del sexto con
  `retryAfterSeconds`), ventana temporal, claves independientes y `reset`.
- `bun run build` ejecuta `astro check` + build (verifica tipos y empaquetado).

### Manuales (acceso no autorizado y funcionamiento)

```bash
# 1. GET /analytics sin sesión → pantalla de acceso, la URL visible sigue en /analytics
curl -i http://localhost:4321/analytics

# 2. Endpoint privado sin cookie → 401 {"error":"No autorizado."}
curl -i -H 'Accept: application/json' http://localhost:4321/api/analytics/cualquier-cosa

# 3. Contraseña incorrecta → 401 {"error":"Contraseña incorrecta."}
curl -i -X POST -H 'Accept: application/json' -H 'Content-Type: application/json' \
  -d '{"password":"incorrecta"}' http://localhost:4321/api/analytics/login

# 4. Sexto intento → 429 con cabecera Retry-After
for i in 1 2 3 4 5 6; do
  curl -s -o /dev/null -w "%{http_code} " -X POST -H 'Accept: application/json' \
    -H 'Content-Type: application/json' -d '{"password":"mala"}' \
    http://localhost:4321/api/analytics/login
done; echo

# 5. Login correcto → 200 {"ok":true} + Set-Cookie knc_analytics_session
curl -i -X POST -H 'Accept: application/json' -H 'Content-Type: application/json' \
  -d '{"password":"<contraseña real>"}' http://localhost:4321/api/analytics/login

# 6. Logout → Set-Cookie con Max-Age=0
curl -i -X POST -H 'Accept: application/json' http://localhost:4321/api/analytics/logout
```

Comprobar en las respuestas de las rutas privadas la presencia de
`Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`,
`Vary: Cookie` y `X-Robots-Tag: noindex, nofollow`. En la UI: entrar con la contraseña,
navegar por los periodos y plataformas, comprobar que «Datos de ejemplo» aparece en
local y que «Cerrar sesión» devuelve a la pantalla de acceso y borra la cookie.

## 11. Checklist de entrega (S16)

| Punto de S16 | Estado |
|---|---|
| Dashboard funcional | Hecho — dashboard privado en `/analytics` con resumen, tabla, detalle, gráficas, publicaciones y audiencia sobre el contrato `AnalyticsDataset` |
| Acceso protegido mediante contraseña | Hecho — bcrypt coste 12, cookie firmada 7 días, limitación de intentos, middleware en todas las rutas `/analytics` y `/api/analytics` |
| Código integrado en el proyecto | Hecho — `src/pages/analytics/*`, `src/layouts/AnalyticsLayout.astro`, `src/styles/analytics.css`, `src/lib/analytics/*`, `src/middleware.ts`, `src/pages/api/analytics/*` |
| `.env.example` sin credenciales reales | Hecho — solo nombres de variables |
| Documentación de instalación | Hecho — este documento (§4) |
| Instrucciones para cambiar la contraseña | Hecho — este documento (§5) y `docs/analytics-auth.md` |
| Instrucciones para conectar cada plataforma | Hecho — guía de Fase 4 (§7) y auditoría `docs/research/analytics-integraciones.md`; las credenciales reales son de Fase 4 |
| Documentación de las tareas automáticas | Hecho — diseño del cron diario y del almacenamiento (§8); su implementación es Fase 4/5 |
| Relación de métricas disponibles y pendientes | Hecho — §9, derivada de `src/lib/analytics/availability.ts` |
| Pruebas de acceso no autorizado y de funcionamiento | Hecho — pruebas automáticas y comprobaciones manuales (§10) |
| Integraciones reales de Instagram, Facebook, TikTok y YouTube | **Pendiente — Fase 4** |
| Persistencia histórica en Supabase | **Pendiente — Fase 4** |
| Cron diario y reintentos en Vercel | **Pendiente — Fase 5** |
| Importación CSV de administración para Spotify | **Pendiente — Fase 4** |
| Tokens OAuth y renovación automática | **Pendiente — Fase 4** |
| Informe masivo de Reporting API (impresiones/CTR de YouTube) | **Pendiente — Fase 4** |

## 12. Actualización de `docs/ARCHITECTURE.md` y `docs/ROADMAP.md`

Este documento no modifica `docs/ARCHITECTURE.md` ni `docs/ROADMAP.md`: los actualiza
el cierre del hito (checklist de estado y resumen de arquitectura) al terminar las
tareas del dashboard.

## Puesta en producción (Vercel)

### Variables de entorno (Production, y Preview si se quiere probar)
Obligatorias para el dashboard y la colecta diaria (los valores están en el fichero de entorno local; nunca en el repo):

| Variable | Para qué |
|---|---|
| `ANALYTICS_PASSWORD_HASH` | acceso privado (hash base64url que imprime `bun run analytics:password`) |
| `ANALYTICS_SESSION_SECRET` | firma de la cookie de sesión (≥32 caracteres) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | base de datos de métricas (esquema en `supabase/migrations/`) |
| `META_APP_ID`, `META_APP_SECRET`, `META_PAGE_ACCESS_TOKEN`, `FB_PAGE_ID`, `IG_USER_ID` | Instagram + Facebook (token de página derivado de un token de usuario de larga duración) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `YT_CHANNEL_ID` | YouTube (Data + Analytics API) |
| `CRON_SECRET` | protección del endpoint de cron (Vercel lo envía como `Authorization: Bearer` si existe la variable) |

No se define `ANALYTICS_DEMO_MODE` en producción: con `VERCEL_ENV=production` la demo queda desactivada siempre.

### Cron diario
- `vercel.json` declara el cron: `/api/cron/analytics` a las 05:00 UTC (06:00 en Madrid en invierno).
- Vercel invoca el endpoint con `Authorization: Bearer <CRON_SECRET>` (la variable debe existir en el proyecto).
- El cron re-colecta los últimos 2-3 días (6 en YouTube por su retraso), refresca las ventanas de 7/30/90 días, las publicaciones y la demografía, y actualiza el estado por plataforma. Primera ejecución sin datos: backfill de 90 días.
- `maxDuration: 60` en el adaptador de Vercel: la colecta completa tarda ~22 s.
- Disparo manual (útil tras el primer despliegue): `curl -H "Authorization: Bearer <CRON_SECRET>" https://www.kncelados.com/api/cron/analytics`.

### Orden de despliegue recomendado
1. Subir y fusionar la rama en `master` (dispara el deploy de producción).
2. Cargar las variables en Vercel → Production.
3. Abrir `/analytics` en producción e iniciar sesión.
4. Lanzar el cron manualmente una vez y comprobar que el estado de Instagram, Facebook y YouTube pasa a OK y que las cifras aparecen.
