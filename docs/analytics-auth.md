# Autenticación del dashboard privado (/analytics)

Acceso por **contraseña única compartida** (agencia). No hay usuarios, correos,
registro ni recuperación de contraseña. Toda la validación ocurre en el servidor.

## Variables de entorno

| Variable | Contenido | Obligatoria |
|---|---|---|
| `ANALYTICS_PASSWORD_HASH` | Hash bcrypt (coste 12) de la contraseña única. El script lo imprime en **base64url** (sin `$`) para que Vite no lo expanda al cargar el fichero de entorno; también se acepta el bcrypt en claro o con los `$` escapados (`\$2b\$12\$…`) | Sí |
| `ANALYTICS_SESSION_SECRET` | Secreto aleatorio de 32 bytes o más (base64url) | Sí |

Si alguna falta o está vacía, el acceso privado se considera **no configurado**:
`POST /api/analytics/login` responde `503` (`El acceso privado no está configurado.`)
y cualquier cookie existente se trata como inválida.

Las variables se leen con `import.meta.env` (convención del repo) y nunca se
exponen al frontend.

## Generar el hash

```bash
bun scripts/analytics-password.mjs            # pide la contraseña por consola
bun scripts/analytics-password.mjs "mi contraseña larga"
```

- Mínimo 12 caracteres (el script rechaza longitudes menores).
- Hashea con `bcryptjs` y coste 12.
- Imprime `ANALYTICS_PASSWORD_HASH='...'` en **base64url** (sin `$`) y, si no se le
  pasa ni existe ya, `ANALYTICS_SESSION_SECRET='...'` (32 bytes aleatorios en
  base64url vía `node:crypto`). Imprime además el hash bcrypt de referencia como
  comentario.
- **Por qué base64url**: Vite expande los signos `$` de los ficheros de entorno, así
  que un hash `$2b$12$…` pegado tal cual en local llega mutilado y bcrypt responde
  «Contraseña incorrecta» siempre. El base64url no tiene `$`; en Vercel el bcrypt en
  claro también vale tal cual.
- `ANALYTICS_PASSWORD_HASH` acepta: base64url, bcrypt en claro, bcrypt con los `$`
  escapados (`\$`) o cualquiera de ellos entre comillas. Si el valor resultante no
  es un hash bcrypt válido, la configuración se considera incompleta (`503 El acceso
  privado no está configurado.`), nunca «contraseña incorrecta».
- Copia las líneas al entorno del despliegue (o a `.env` en local). No se versionan.

## Cambiar la contraseña e invalidar todas las sesiones

El token de sesión se firma siempre sobre la huella `sha256(ANALYTICS_PASSWORD_HASH)`.
Por tanto, **cambiar el hash invalida todas las cookies emitidas antes**, sin
necesidad de almacenar sesiones en el servidor:

1. Genera un hash nuevo: `bun scripts/analytics-password.mjs`.
2. Actualiza `ANALYTICS_PASSWORD_HASH` en el entorno del despliegue.
3. Vuelve a desplegar (o reinicia la instancia) para que las funciones carguen la
   variable nueva.

Opcionalmente, si sospechas que el secreto se ha filtrado, genera también un
`ANALYTICS_SESSION_SECRET` nuevo. Ese cambio invalida además las sesiones, pero por
sí solo no cambia la contraseña.

Las cookies antiguas no se borran del navegador: simplemente dejan de ser válidas
y el siguiente acceso redirige a la pantalla de acceso.

## Formato de la sesión

```
v1.<exp>.<nonce>.<sig>
```

- `exp`: caducidad en segundos Unix (`ahora + 604800`, 7 días).
- `nonce`: valor aleatorio (`randomBytes(18)` en base64url). Un token por login.
- `sig`: base64url de `HMAC-SHA256(key, "${exp}.${nonce}.${passwordFingerprint}")`.
  - `passwordFingerprint = base64url(sha256(passwordHash))` (32 bytes completos).
  - `key = HMAC-SHA256(secret, "knc-analytics-session-v1")`.
- La comparación de firmas usa `crypto.timingSafeEqual`.

`verifySessionToken` devuelve `valid` y, si falla, un motivo: `malformed`, `expired`
o `bad-signature`. El motivo `stale-password` está tipado en la unión, pero el
formato del token no viaja con la huella del hash, por lo que un token firmado con
un hash anterior es indistinguible de una firma manipulada y se reporta como
`bad-signature`; el efecto práctico (sesión inválida) es el mismo.

### Cookie

```
knc_analytics_session=<token>; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800[; Secure]
```

- `Secure` se añade cuando `import.meta.env.PROD === true` o la petición es HTTPS.
- El cierre de sesión reenvía la misma cookie con `Max-Age=0`.

## Limitación de intentos

- 5 intentos fallidos máximo por IP cada 15 minutos (`x-forwarded-for` primer valor,
  `x-real-ip`, `clientAddress` de Astro, si no `"unknown"`).
- El registro del fallo ocurre **después** de verificar la contraseña; cuando se supera
  el límite, la petición se rechaza antes de verificar con `429` y cabecera
  `Retry-After` (segundos).
- Un login correcto reinicia el contador de esa IP.
- Cada intento fallido espera ~300 ms antes de responder (retardo constante).
- **Limitación en serverless**: el limitador vive en memoria del proceso, así que con
  `@astrojs/vercel` el conteo es **por instancia** (cada lambda cálida tiene su propio
  mapa y se reinicia en frío). Frena el abuso trivial y los ataques de diccionario
  lentos, pero no es un límite global distribuido. Un límite exacto requeriría un
  almacén compartido (por ejemplo Redis/KV), fuera del alcance actual.

## Rutas protegidas

- `/analytics` y todo `/analytics/...` (páginas).
- `/api/analytics` y todo `/api/analytics/...` (endpoints de datos).
- Rutas públicas de autenticación, accesibles sin sesión válida:
  `POST /api/analytics/login` y `POST /api/analytics/logout` (el logout es idempotente).
- `/analytics/login`: sin sesión muestra la pantalla de acceso (URL `/analytics`
  reescrita internamente a `/analytics/login`, manteniendo la URL visible); con sesión
  válida redirige con `302` a `/analytics`.
- Sin sesión válida: los endpoints `/api/analytics/*` responden `401`
  (`{ "error": "No autorizado." }`) y las páginas se reescriben a la pantalla de acceso
  (o `302` a `/analytics/login` si `context.rewrite` no estuviera disponible).
- El resto del sitio público no pasa por ninguna lógica de autenticación.

Todas las respuestas bajo esas rutas (incluida la pantalla de acceso, los `401` y las
redirecciones) llevan: `Cache-Control: no-store, no-cache, must-revalidate, private`,
`Pragma: no-cache`, `Vary: Cookie` y `X-Robots-Tag: noindex, nofollow`.

## Respuestas del login

| Caso | JSON (fetch con `Accept: application/json`) | Formulario HTML nativo |
|---|---|---|
| Éxito | `200 { "ok": true }` + cookie | `303` a `/analytics` + cookie |
| Contraseña incorrecta | `401 { "error": "Contraseña incorrecta." }` | `303` a `/analytics/login?error=bad` |
| Contraseña vacía o cuerpo inválido | `400 { "error": "Introduce la contraseña." }` | `303` a `/analytics/login?error=bad` |
| Límite superado | `429` + `Retry-After` | `303` a `/analytics/login?error=limit` |
| Sin configurar | `503` | `303` a `/analytics/login?error=config` |
| Otros métodos | `405 { "error": "Método no permitido." }` | `405` |

## Permisos de la agencia

La agencia tiene **solo lectura**: la sesión únicamente da acceso a las consultas del
dashboard. No existe conexión de cuentas, edición de datos, publicación de contenido
ni acceso a credenciales de las plataformas desde el dashboard. La importación manual
de CSV y la gestión de tokens viven en una utilidad privada de administración ajena a
`/analytics`.

## Desarrollo local

1. Genera el hash: `bun scripts/analytics-password.mjs "contraseña-de-prueba-larga"`.
2. Crea `.env` (no versionado) con las dos líneas que imprime el script.
3. Arranca: `bun run dev` (o `bun run host` para probar desde el móvil).
4. Visita `http://localhost:4321/analytics`. En local no se añade `Secure` a la cookie
   porque no es HTTPS; en el despliegue, o por HTTPS, sí.
5. Para cerrar sesión: `POST /api/analytics/logout` (botón de la cabecera del dashboard)
   o borra la cookie `knc_analytics_session`.

Tests de la capa de autenticación:

```bash
bun test src/lib/analytics/auth.test.ts
```
