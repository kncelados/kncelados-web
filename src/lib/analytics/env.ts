/**
 * Lector de variables de entorno del servidor.
 *
 * En desarrollo, Astro/Vite carga el fichero de entorno en `import.meta.env`.
 * En el runtime serverless de Vercel, las variables del proyecto llegan por
 * `process.env` y `import.meta.env` solo contiene lo que existía en tiempo de
 * compilación. Este lector combina ambos: `process.env` gana cuando define la
 * clave.
 */
export function serverEnv(): Record<string, unknown> {
  const meta =
    (import.meta as { env?: Record<string, unknown> }).env ?? {};
  const proc =
    typeof process !== "undefined" && process.env
      ? (process.env as Record<string, string | undefined>)
      : {};
  return { ...meta, ...proc };
}
