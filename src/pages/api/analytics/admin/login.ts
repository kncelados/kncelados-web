import type { APIContext, APIRoute } from "astro";
import { serverEnv } from "@/lib/analytics/env";
import {
  SESSION_MAX_AGE_SECONDS,
  buildAdminSessionCookie,
  createRateLimiter,
  createSessionNonce,
  createSessionToken,
  readAdminAuthConfig,
  verifyPassword,
  type RateLimiter,
} from "@/lib/analytics/auth";

export const prerender = false;

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const FAILURE_DELAY_MS = 300;

export interface AdminLoginHandlerOptions {
  env?: Record<string, unknown> | (() => Record<string, unknown>);
  limiter?: RateLimiter;
  delay?: (ms: number) => Promise<void>;
  now?: () => Date;
}

const json = (
  data: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const defaultDelay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function readPassword(request: Request): Promise<string | null> {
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
}

function getClientIp(context: APIContext): string {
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
}

export function createAdminLoginHandlers(
  options: AdminLoginHandlerOptions = {},
) {
  const limiter =
    options.limiter ??
    createRateLimiter({ limit: MAX_ATTEMPTS, windowMs: WINDOW_MS });
  const delay = options.delay ?? defaultDelay;

  const readEnv = (): Record<string, unknown> => {
    if (typeof options.env === "function") return options.env();
    return options.env ?? serverEnv();
  };

  const POST = async (context: APIContext): Promise<Response> => {
    const env = readEnv();
    const config = readAdminAuthConfig(env);
    if (!config) {
      return json({ error: "La administración no está configurada." }, 503);
    }

    const password = await readPassword(context.request);
    if (password === null) {
      return json({ error: "Introduce la contraseña." }, 400);
    }

    const ip = getClientIp(context);
    const limit = limiter.check(ip);
    if (!limit.allowed) {
      return json(
        {
          error:
            "Demasiados intentos. Espera unos minutos antes de volver a intentarlo.",
        },
        429,
        { "Retry-After": String(limit.retryAfterSeconds) },
      );
    }

    const ok = await verifyPassword(password, config.passwordHash);
    if (!ok) {
      limiter.recordFailure(ip);
      await delay(FAILURE_DELAY_MS);
      return json({ error: "Contraseña incorrecta." }, 401);
    }

    limiter.reset(ip);

    const now = options.now ? options.now() : new Date();
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const token = createSessionToken({
      expSeconds: nowSeconds + SESSION_MAX_AGE_SECONDS,
      nonce: createSessionNonce(),
      passwordHash: config.passwordHash,
      secret: config.secret,
    });
    const secure =
      env.PROD === true || context.url.protocol === "https:";
    return json(
      { ok: true },
      200,
      { "Set-Cookie": buildAdminSessionCookie(token, { secure }) },
    );
  };

  return { POST };
}

const handlers = createAdminLoginHandlers();

export const POST: APIRoute = (context) => handlers.POST(context);

export const ALL: APIRoute = () =>
  json({ error: "Método no permitido." }, 405);
