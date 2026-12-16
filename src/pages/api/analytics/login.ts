import type { APIContext, APIRoute } from "astro";
import { serverEnv } from "@/lib/analytics/env";
import {
  SESSION_MAX_AGE_SECONDS,
  buildSessionCookie,
  createRateLimiter,
  createSessionNonce,
  createSessionToken,
  readAuthConfig,
  verifyPassword,
} from "@/lib/analytics/auth";

export const prerender = false;

const LOGIN_PATH = "/analytics/login";
const DASHBOARD_PATH = "/analytics";
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const FAILURE_DELAY_MS = 300;

// Limitador por instancia del servidor (en serverless es por lambda cálida).
const loginLimiter = createRateLimiter({
  limit: MAX_ATTEMPTS,
  windowMs: WINDOW_MS,
});

const json = (
  data: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const seeOther = (
  location: string,
  headers: Record<string, string> = {},
): Response =>
  new Response(null, { status: 303, headers: { Location: location, ...headers } });

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Formulario HTML nativo: acepta `text/html` y no pide JSON explícitamente. */
const wantsHtmlResponse = (request: Request): boolean => {
  const accept = (request.headers.get("accept") ?? "").toLowerCase();
  if (accept.includes("application/json")) return false;
  return accept.includes("text/html");
};

const readPassword = async (request: Request): Promise<string | null> => {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  const fromPayload = (payload: unknown): unknown =>
    typeof payload === "object" && payload !== null
      ? (payload as { password?: unknown }).password
      : null;

  let value: unknown = null;
  try {
    if (contentType.includes("application/json")) {
      value = fromPayload(await request.json());
    } else if (contentType.includes("form")) {
      const form = await request.formData();
      value = form.get("password");
    } else {
      const raw = await request.text();
      if (raw.trim().length === 0) return null;
      try {
        value = fromPayload(JSON.parse(raw));
      } catch {
        value = new URLSearchParams(raw).get("password");
      }
    }
  } catch {
    return null;
  }

  if (typeof value !== "string" || value.length === 0) return null;
  return value;
};

const getClientIp = (context: APIContext): string => {
  const headers = context.request.headers;

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  try {
    const address = context.clientAddress;
    if (typeof address === "string" && address.trim().length > 0) {
      return address.trim();
    }
  } catch {
    // clientAddress no está disponible en todos los runtimes.
  }

  return "unknown";
};

export const POST: APIRoute = async (context) => {
  const { request } = context;
  const htmlMode = wantsHtmlResponse(request);
  const config = readAuthConfig(serverEnv());

  if (!config) {
    return htmlMode
      ? seeOther(`${LOGIN_PATH}?error=config`)
      : json(
          { error: "El acceso privado no está configurado." },
          503,
        );
  }

  const password = await readPassword(request);
  if (password === null) {
    return htmlMode
      ? seeOther(`${LOGIN_PATH}?error=bad`)
      : json({ error: "Introduce la contraseña." }, 400);
  }

  const ip = getClientIp(context);
  const limit = loginLimiter.check(ip);
  if (!limit.allowed) {
    const retryAfter = String(limit.retryAfterSeconds);
    return htmlMode
      ? seeOther(`${LOGIN_PATH}?error=limit`, { "Retry-After": retryAfter })
      : json(
          {
            error:
              "Demasiados intentos. Espera unos minutos antes de volver a intentarlo.",
          },
          429,
          { "Retry-After": retryAfter },
        );
  }

  const ok = await verifyPassword(password, config.passwordHash);
  if (!ok) {
    loginLimiter.recordFailure(ip);
    await delay(FAILURE_DELAY_MS);
    return htmlMode
      ? seeOther(`${LOGIN_PATH}?error=bad`)
      : json({ error: "Contraseña incorrecta." }, 401);
  }

  loginLimiter.reset(ip);

  const nowSeconds = Math.floor(Date.now() / 1000);
  const token = createSessionToken({
    expSeconds: nowSeconds + SESSION_MAX_AGE_SECONDS,
    nonce: createSessionNonce(),
    passwordHash: config.passwordHash,
    secret: config.secret,
  });
  const secure =
    serverEnv().PROD === true || context.url.protocol === "https:";
  const headers = { "Set-Cookie": buildSessionCookie(token, { secure }) };

  if (htmlMode) return seeOther(DASHBOARD_PATH, headers);
  return json({ ok: true }, 200, headers);
};

export const ALL: APIRoute = () =>
  json({ error: "Método no permitido." }, 405);
