import { compare } from "bcryptjs";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Nombre de la cookie de sesión del dashboard privado. */
export const SESSION_COOKIE = "knc_analytics_session";

/** Cookie de sesión de la administración (importación CSV), separada de la agencia. */
export const ADMIN_SESSION_COOKIE = "knc_analytics_admin";

/** Duración de la sesión: 7 días. */
export const SESSION_MAX_AGE_SECONDS = 604800;

const SESSION_VERSION = "v1";
const SESSION_KEY_LABEL = "knc-analytics-session-v1";

/**
 * Variables de entorno que configuran el acceso privado.
 * La firma de índice permite pasar directamente `import.meta.env`.
 */
export interface AnalyticsAuthEnv {
  ANALYTICS_PASSWORD_HASH?: string;
  ANALYTICS_SESSION_SECRET?: string;
  [key: string]: unknown;
}

/** Variables de entorno del acceso de administración (importación CSV). */
export interface AnalyticsAdminAuthEnv extends AnalyticsAuthEnv {
  ANALYTICS_ADMIN_PASSWORD_HASH?: string;
}

/** Configuración normalizada de autenticación. */
export interface AnalyticsAuthConfig {
  passwordHash: string;
  secret: string;
}

export interface SessionCookieOptions {
  secure?: boolean;
}

export interface CreateSessionTokenInput {
  expSeconds: number;
  nonce: string;
  passwordHash: string;
  secret: string;
}

export interface VerifySessionTokenOptions {
  passwordHash: string;
  secret: string;
  nowSeconds?: number;
}

/** Motivos de rechazo propios de la verificación de un token de sesión. */
export type SessionTokenFailureReason =
  | "malformed"
  | "expired"
  | "bad-signature"
  | "stale-password";

/** Motivos de rechazo al leer la sesión desde la cabecera Cookie. */
export type SessionFailureReason =
  | SessionTokenFailureReason
  | "missing"
  | "not-configured";

export interface VerifySessionResult {
  valid: boolean;
  reason?: SessionTokenFailureReason;
}

export interface SessionLookupResult {
  valid: boolean;
  reason?: SessionFailureReason;
}

export interface RateLimiterOptions {
  limit?: number;
  windowMs?: number;
  now?: () => number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  check(key: string): RateLimitResult;
  recordFailure(key: string): void;
  reset(key?: string): void;
}

const DEFAULT_RATE_LIMIT = 5;
const DEFAULT_RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED_RATE_KEYS = 10_000;

const BCRYPT_HASH_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

/** Quita espacios y comillas envolventes (al pegar una línea de `.env` en un panel web). */
function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 2) return trimmed;
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if ((first === "'" || first === '"') && first === last) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Normaliza `ANALYTICS_PASSWORD_HASH` al hash bcrypt en claro.
 *
 * Acepta:
 * - el hash bcrypt tal cual (`$2b$12$...`);
 * - el mismo hash con los `$` escapados (`\$2b\$12\$...`), que es lo que sobrevive
 *   a la expansión de variables que Vite aplica a los ficheros de entorno;
 * - el hash en base64url (sin `$`, inmune a esa expansión);
 * - cualquiera de los anteriores entre comillas.
 *
 * Devuelve `null` si el valor no contiene un hash bcrypt válido: así un hash
 * corrupto se trata como «acceso no configurado» (503) y no como contraseña
 * incorrecta (401).
 */
export function normalizePasswordHash(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let value = stripWrappingQuotes(raw);
  if (value.length === 0) return null;
  value = value.replace(/\\\$/g, "$");
  if (BCRYPT_HASH_RE.test(value)) return value;

  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    const decoded = Buffer.from(base64, "base64").toString("utf8");
    if (BCRYPT_HASH_RE.test(decoded)) return decoded;
  }
  return null;
}

function normalizeSecret(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = stripWrappingQuotes(raw);
  return value.length > 0 ? value : null;
}

/**
 * Lee y normaliza la configuración de autenticación.
 * Devuelve `null` cuando falta alguna de las dos variables o está vacía.
 */
export function readAuthConfig(
  env: AnalyticsAuthEnv | null | undefined,
): AnalyticsAuthConfig | null {
  if (!env) return null;
  const passwordHash = normalizePasswordHash(env.ANALYTICS_PASSWORD_HASH);
  const secret = normalizeSecret(env.ANALYTICS_SESSION_SECRET);
  if (!passwordHash || !secret) return null;
  return { passwordHash, secret };
}

/** `true` si están definidas `ANALYTICS_PASSWORD_HASH` y `ANALYTICS_SESSION_SECRET`. */
export function isAuthConfigured(
  env: AnalyticsAuthEnv | null | undefined,
): boolean {
  return readAuthConfig(env) !== null;
}

/**
 * Lee la configuración de la administración: `ANALYTICS_ADMIN_PASSWORD_HASH`
 * (mismos formatos que `ANALYTICS_PASSWORD_HASH`) + `ANALYTICS_SESSION_SECRET`.
 */
export function readAdminAuthConfig(
  env: AnalyticsAdminAuthEnv | null | undefined,
): AnalyticsAuthConfig | null {
  if (!env) return null;
  const passwordHash = normalizePasswordHash(env.ANALYTICS_ADMIN_PASSWORD_HASH);
  const secret = normalizeSecret(env.ANALYTICS_SESSION_SECRET);
  if (!passwordHash || !secret) return null;
  return { passwordHash, secret };
}

/** `true` si la administración está configurada. */
export function isAdminAuthConfigured(
  env: AnalyticsAdminAuthEnv | null | undefined,
): boolean {
  return readAdminAuthConfig(env) !== null;
}

/** Compara una contraseña en claro con el hash bcrypt almacenado en el entorno. */
export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  if (typeof password !== "string" || typeof hash !== "string" || hash.length === 0) {
    return false;
  }
  try {
    return await compare(password, hash);
  } catch {
    return false;
  }
}

/** Huella del hash de contraseña: `sha256(passwordHash)` en base64url completa. */
function passwordFingerprint(passwordHash: string): string {
  return createHash("sha256").update(passwordHash, "utf8").digest("base64url");
}

/** Clave de firma derivada del secreto de sesión. */
function deriveSessionKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(SESSION_KEY_LABEL, "utf8").digest();
}

function signSession(
  expSeconds: number,
  nonce: string,
  passwordHash: string,
  secret: string,
): string {
  const key = deriveSessionKey(secret);
  const message = `${expSeconds}.${nonce}.${passwordFingerprint(passwordHash)}`;
  return createHmac("sha256", key).update(message, "utf8").digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/** Genera un nonce aleatorio apto para el token de sesión. */
export function createSessionNonce(): string {
  return randomBytes(18).toString("base64url");
}

/**
 * Crea un token de sesión `v1.<exp>.<nonce>.<sig>`.
 * La firma incluye la huella del hash de contraseña, de modo que cambiar
 * `ANALYTICS_PASSWORD_HASH` invalida todas las sesiones existentes.
 */
export function createSessionToken({
  expSeconds,
  nonce,
  passwordHash,
  secret,
}: CreateSessionTokenInput): string {
  if (!isNonEmptyString(secret) || !isNonEmptyString(passwordHash)) {
    throw new Error("Falta configuración para firmar la sesión.");
  }
  if (!isNonEmptyString(nonce) || nonce.includes(".")) {
    throw new Error("Nonce de sesión inválido.");
  }
  if (!Number.isFinite(expSeconds)) {
    throw new Error("Caducidad de sesión inválida.");
  }
  const exp = Math.floor(expSeconds);
  const signature = signSession(exp, nonce, passwordHash, secret);
  return `${SESSION_VERSION}.${exp}.${nonce}.${signature}`;
}

/** Verifica formato, caducidad y firma de un token de sesión. */
export function verifySessionToken(
  token: string,
  { passwordHash, secret, nowSeconds }: VerifySessionTokenOptions,
): VerifySessionResult {
  if (typeof token !== "string" || token.length === 0) {
    return { valid: false, reason: "malformed" };
  }
  const parts = token.split(".");
  if (parts.length !== 4) return { valid: false, reason: "malformed" };

  const [version, expPart, nonce, signature] = parts;
  if (version !== SESSION_VERSION) return { valid: false, reason: "malformed" };
  if (!/^\d+$/.test(expPart)) return { valid: false, reason: "malformed" };
  if (nonce.length === 0 || signature.length === 0) {
    return { valid: false, reason: "malformed" };
  }
  if (!isNonEmptyString(passwordHash) || !isNonEmptyString(secret)) {
    return { valid: false, reason: "malformed" };
  }

  const now =
    typeof nowSeconds === "number" && Number.isFinite(nowSeconds)
      ? nowSeconds
      : Math.floor(Date.now() / 1000);
  const exp = Number(expPart);
  if (!Number.isFinite(exp) || exp <= now) {
    return { valid: false, reason: "expired" };
  }

  const expected = signSession(exp, nonce, passwordHash, secret);
  if (!safeEqual(expected, signature)) {
    // Una firma emitida con un hash de contraseña anterior es indistinguible
    // de una firma manipulada: el formato del token no transporta la huella.
    return { valid: false, reason: "bad-signature" };
  }
  return { valid: true };
}

/** Construye la cabecera `Set-Cookie` de la sesión. */
export function buildSessionCookie(
  token: string,
  { secure = false }: SessionCookieOptions = {},
): string {
  const base = `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_AGE_SECONDS}`;
  return secure ? `${base}; Secure` : base;
}

/** Construye la cabecera `Set-Cookie` que elimina la sesión. */
export function buildClearSessionCookie(
  { secure = false }: SessionCookieOptions = {},
): string {
  const base = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
  return secure ? `${base}; Secure` : base;
}

/** Construye la cabecera `Set-Cookie` de la sesión de administración. */
export function buildAdminSessionCookie(
  token: string,
  { secure = false }: SessionCookieOptions = {},
): string {
  const base = `${ADMIN_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_AGE_SECONDS}`;
  return secure ? `${base}; Secure` : base;
}

/** Construye la cabecera `Set-Cookie` que elimina la sesión de administración. */
export function buildClearAdminSessionCookie(
  { secure = false }: SessionCookieOptions = {},
): string {
  const base = `${ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
  return secure ? `${base}; Secure` : base;
}

function parseCookies(cookieHeader: string): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    if (name.length === 0 || cookies.has(name)) continue;
    let value = part.slice(separator + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    try {
      value = decodeURIComponent(value);
    } catch {
      // Valor no codificado: se usa tal cual.
    }
    cookies.set(name, value);
  }
  return cookies;
}

/**
 * Lee la cookie de sesión desde una cabecera `Cookie` y la valida.
 * No depende de APIs de Astro: es apta para tests y para el middleware.
 */
export function getSessionFromCookieHeader(
  cookieHeader: string | null,
  env: AnalyticsAuthEnv | null | undefined,
  options: { nowSeconds?: number } = {},
): SessionLookupResult {
  const config = readAuthConfig(env);
  if (!config) return { valid: false, reason: "not-configured" };
  if (typeof cookieHeader !== "string" || cookieHeader.length === 0) {
    return { valid: false, reason: "missing" };
  }
  const token = parseCookies(cookieHeader).get(SESSION_COOKIE);
  if (!token) return { valid: false, reason: "missing" };
  return verifySessionToken(token, {
    passwordHash: config.passwordHash,
    secret: config.secret,
    nowSeconds: options.nowSeconds,
  });
}

/**
 * Lee la cookie de sesión de administración y la valida contra
 * `ANALYTICS_ADMIN_PASSWORD_HASH`. La cookie de la agencia nunca se acepta aquí.
 */
export function getAdminSessionFromCookieHeader(
  cookieHeader: string | null,
  env: AnalyticsAdminAuthEnv | null | undefined,
  options: { nowSeconds?: number } = {},
): SessionLookupResult {
  const config = readAdminAuthConfig(env);
  if (!config) return { valid: false, reason: "not-configured" };
  if (typeof cookieHeader !== "string" || cookieHeader.length === 0) {
    return { valid: false, reason: "missing" };
  }
  const token = parseCookies(cookieHeader).get(ADMIN_SESSION_COOKIE);
  if (!token) return { valid: false, reason: "missing" };
  return verifySessionToken(token, {
    passwordHash: config.passwordHash,
    secret: config.secret,
    nowSeconds: options.nowSeconds,
  });
}

/**
 * Limitador de intentos en memoria: `limit` fallos por ventana `windowMs` y clave.
 * El reloj es inyectable para poder testearlo sin esperas reales.
 */
export function createRateLimiter({
  limit = DEFAULT_RATE_LIMIT,
  windowMs = DEFAULT_RATE_WINDOW_MS,
  now = Date.now,
}: RateLimiterOptions = {}): RateLimiter {
  const failures = new Map<string, number[]>();

  const prune = (key: string, at: number): number[] => {
    const entries = failures.get(key);
    if (!entries) return [];
    const kept = entries.filter((timestamp) => at - timestamp < windowMs);
    if (kept.length === 0) failures.delete(key);
    else failures.set(key, kept);
    return kept;
  };

  return {
    check(key) {
      const at = now();
      const entries = prune(key, at);
      if (entries.length < limit) return { allowed: true, retryAfterSeconds: 0 };
      const oldest = entries[0] ?? at;
      const remainingMs = oldest + windowMs - at;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
      };
    },
    recordFailure(key) {
      const at = now();
      const entries = prune(key, at);
      entries.push(at);
      failures.set(key, entries);
      if (failures.size > MAX_TRACKED_RATE_KEYS) {
        const oldestKey = failures.keys().next().value;
        if (oldestKey !== undefined) failures.delete(oldestKey);
      }
    },
    reset(key) {
      if (key === undefined) failures.clear();
      else failures.delete(key);
    },
  };
}
