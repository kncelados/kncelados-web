import { describe, expect, test } from "bun:test";
import type { APIContext } from "astro";
import { hash } from "bcryptjs";
import { createRateLimiter, verifySessionToken } from "@/lib/analytics/auth";
import { createAdminLoginHandlers } from "./login";

const COST = 4;
const SECRET = "s".repeat(40);
const PASSWORD = "admin-de-prueba-larga";
const ADMIN_HASH = await hash(PASSWORD, COST);

const ADMIN_ENV = {
  ANALYTICS_ADMIN_PASSWORD_HASH: ADMIN_HASH,
  ANALYTICS_SESSION_SECRET: SECRET,
};

const contextWith = (
  body: unknown,
  { ip = "1.2.3.4", url = "http://localhost/api/analytics/admin/login" } = {},
): APIContext =>
  ({
    request: new Request(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify(body),
    }),
    url: new URL(url),
    clientAddress: ip,
  }) as unknown as APIContext;

const noopDelay = async (): Promise<void> => {};

describe("POST /api/analytics/admin/login", () => {
  test("sin ANALYTICS_ADMIN_PASSWORD_HASH responde 503 y no emite cookie", async () => {
    const handlers = createAdminLoginHandlers({
      env: { ANALYTICS_SESSION_SECRET: SECRET },
      delay: noopDelay,
    });
    const response = await handlers.POST(contextWith({ password: PASSWORD }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "La administración no está configurada.",
    });
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("contraseña incorrecta responde 401 y la correcta 200 con cookie de administración", async () => {
    const handlers = createAdminLoginHandlers({ env: ADMIN_ENV, delay: noopDelay });

    const wrong = await handlers.POST(contextWith({ password: "incorrecta" }));
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: "Contraseña incorrecta." });
    expect(wrong.headers.get("set-cookie")).toBeNull();

    const ok = await handlers.POST(contextWith({ password: PASSWORD }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });

    const cookie = ok.headers.get("set-cookie") ?? "";
    expect(cookie.startsWith("knc_analytics_admin=")).toBe(true);
    expect(cookie).not.toContain("knc_analytics_session=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Max-Age=604800");
    expect(cookie).not.toContain("Secure");

    const token = cookie.split(";")[0].split("=")[1];
    expect(
      verifySessionToken(token, { passwordHash: ADMIN_HASH, secret: SECRET }),
    ).toEqual({ valid: true });
  });

  test("emite Secure cuando la petición es HTTPS", async () => {
    const handlers = createAdminLoginHandlers({ env: ADMIN_ENV, delay: noopDelay });
    const response = await handlers.POST(
      contextWith(
        { password: PASSWORD },
        { url: "https://www.kncelados.com/api/analytics/admin/login" },
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("; Secure");
  });

  test("limita a 5 intentos por IP y bloquea el sexto con 429 y Retry-After", async () => {
    let clock = 1_000_000;
    const limiter = createRateLimiter({
      limit: 5,
      windowMs: 15 * 60 * 1000,
      now: () => clock,
    });
    const handlers = createAdminLoginHandlers({
      env: ADMIN_ENV,
      limiter,
      delay: noopDelay,
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await handlers.POST(
        contextWith({ password: "mala" }, { ip: "5.6.7.8" }),
      );
      expect(response.status).toBe(401);
      clock += 1000;
    }

    const blocked = await handlers.POST(
      contextWith({ password: PASSWORD }, { ip: "5.6.7.8" }),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    const body = (await blocked.json()) as { error: string };
    expect(body.error).toContain("Demasiados intentos");

    // Otra IP no está bloqueada.
    const otherIp = await handlers.POST(
      contextWith({ password: PASSWORD }, { ip: "9.9.9.9" }),
    );
    expect(otherIp.status).toBe(200);
  });

  test("sin contraseña en el cuerpo responde 400", async () => {
    const handlers = createAdminLoginHandlers({ env: ADMIN_ENV, delay: noopDelay });
    const response = await handlers.POST(contextWith({}));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Introduce la contraseña." });
  });
});
