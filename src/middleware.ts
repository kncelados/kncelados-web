import { defineMiddleware } from "astro:middleware";
import { getSessionFromCookieHeader } from "@/lib/analytics/auth";
import { serverEnv } from "@/lib/analytics/env";

const ANALYTICS_ROOT = "/analytics";
const LOGIN_PATH = "/analytics/login";
const API_ROOT = "/api/analytics";
const API_PREFIX = `${API_ROOT}/`;

/** Endpoints públicos de autenticación: nunca exigen sesión válida. */
const PUBLIC_AUTH_PATHS = new Set([`${API_ROOT}/login`, `${API_ROOT}/logout`]);

const PRIVATE_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["Cache-Control", "no-store, no-cache, must-revalidate, private"],
  ["Pragma", "no-cache"],
  ["Vary", "Cookie"],
  ["X-Robots-Tag", "noindex, nofollow"],
];

const isApiAnalyticsPath = (pathname: string): boolean =>
  pathname === API_ROOT || pathname.startsWith(API_PREFIX);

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

