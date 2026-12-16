import { defineMiddleware } from "astro:middleware";
import {
  getAdminSessionFromCookieHeader,
  getSessionFromCookieHeader,
} from "@/lib/analytics/auth";
import { serverEnv } from "@/lib/analytics/env";

const ANALYTICS_ROOT = "/analytics";
const LOGIN_PATH = "/analytics/login";
const ADMIN_ROOT = "/analytics/admin";
const API_ROOT = "/api/analytics";
const API_PREFIX = `${API_ROOT}/`;
const ADMIN_API_ROOT = "/api/analytics/admin";

/** Endpoints públicos de autenticación: nunca exigen sesión válida. */
const PUBLIC_AUTH_PATHS = new Set([`${API_ROOT}/login`, `${API_ROOT}/logout`]);

/** Login/logout de administración: públicos, igual que los de la agencia. */
const PUBLIC_ADMIN_AUTH_PATHS = new Set([
  `${ADMIN_API_ROOT}/login`,
  `${ADMIN_API_ROOT}/logout`,
]);

const PRIVATE_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["Cache-Control", "no-store, no-cache, must-revalidate, private"],
  ["Pragma", "no-cache"],
  ["Vary", "Cookie"],
  ["X-Robots-Tag", "noindex, nofollow"],
];

const isApiAnalyticsPath = (pathname: string): boolean =>
  pathname === API_ROOT || pathname.startsWith(API_PREFIX);

const isAdminPagePath = (pathname: string): boolean =>
  pathname === ADMIN_ROOT || pathname.startsWith(`${ADMIN_ROOT}/`);

const isAdminApiPath = (pathname: string): boolean =>
  pathname === ADMIN_API_ROOT || pathname.startsWith(`${ADMIN_API_ROOT}/`);

const isAnalyticsPath = (pathname: string): boolean =>
  pathname === ANALYTICS_ROOT ||
  pathname.startsWith(`${ANALYTICS_ROOT}/`) ||
  isApiAnalyticsPath(pathname);

const jsonResponse = (data: unknown, status: number): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

const redirectResponse = (location: string, status: number): Response =>
  new Response(null, { status, headers: { Location: location } });

/** Aplica las cabeceras privadas aunque las de la respuesta sean inmutables. */
function withPrivateHeaders(response: Response): Response {
  try {
    for (const [name, value] of PRIVATE_HEADERS) {
      response.headers.set(name, value);
    }
    return response;
  } catch {
    const headers = new Headers(response.headers);
    for (const [name, value] of PRIVATE_HEADERS) {
      headers.set(name, value);
    }
    const bodyless = [101, 204, 205, 304].includes(response.status);
    return new Response(bodyless ? null : response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  const env = serverEnv();

  if (!isAnalyticsPath(pathname)) return next();

  // Administración: usa su propia cookie/sesión. La cookie de la agencia nunca
  // da acceso a estas rutas y la de administración no abre las páginas normales.
  if (isAdminPagePath(pathname) || isAdminApiPath(pathname)) {
    if (PUBLIC_ADMIN_AUTH_PATHS.has(pathname)) {
      return withPrivateHeaders(await next());
    }
    // La página /analytics/admin se renderiza siempre: muestra su propio
    // formulario de acceso o el aviso de administración no configurada.
    if (isAdminPagePath(pathname)) {
      return withPrivateHeaders(await next());
    }
    const adminSession = getAdminSessionFromCookieHeader(
      context.request.headers.get("cookie"),
      env,
    );
    if (adminSession.valid) {
      return withPrivateHeaders(await next());
    }
    return withPrivateHeaders(jsonResponse({ error: "No autorizado." }, 401));
  }

  // Endpoints de login/logout: accesibles sin sesión (el logout es idempotente).
  if (PUBLIC_AUTH_PATHS.has(pathname)) {
    return withPrivateHeaders(await next());
  }

  const session = getSessionFromCookieHeader(
    context.request.headers.get("cookie"),
    env,
  );

  // Pantalla de acceso: si ya hay sesión válida se vuelve al dashboard.
  if (pathname === LOGIN_PATH) {
    if (session.valid) {
      return withPrivateHeaders(redirectResponse(ANALYTICS_ROOT, 302));
    }
    return withPrivateHeaders(await next());
  }

  if (session.valid) {
    return withPrivateHeaders(await next());
  }

  if (isApiAnalyticsPath(pathname)) {
    return withPrivateHeaders(jsonResponse({ error: "No autorizado." }, 401));
  }

  if (typeof context.rewrite === "function") {
    const rewritten = await context.rewrite(LOGIN_PATH);
    return withPrivateHeaders(rewritten);
  }

  return withPrivateHeaders(redirectResponse(LOGIN_PATH, 302));
});

