import { describe, expect, test } from "bun:test";
import { hash } from "bcryptjs";
import {
  ADMIN_SESSION_COOKIE,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  buildAdminSessionCookie,
  buildClearAdminSessionCookie,
  buildClearSessionCookie,
  buildSessionCookie,
  createRateLimiter,
  createSessionNonce,
  createSessionToken,
  getAdminSessionFromCookieHeader,
  getSessionFromCookieHeader,
  isAdminAuthConfigured,
  isAuthConfigured,
  readAdminAuthConfig,
  readAuthConfig,
  verifyPassword,
  verifySessionToken,
} from "@/lib/analytics/auth";

const BCRYPT_COST = 4;
const SECRET = "s".repeat(40);
const NOW = 1_700_000_000;
/** Hash con forma bcrypt válida (60 caracteres) para las pruebas de configuración. */
const HASH_FIXTURE = `$2b$04$${"a".repeat(53)}`;

const hashPassword = (password: string) => hash(password, BCRYPT_COST);

const tokenFor = (
  passwordHash: string,
  { expSeconds = NOW + 600, nonce = "nonce-1", secret = SECRET } = {},
) => createSessionToken({ expSeconds, nonce, passwordHash, secret });

describe("configuración", () => {
  test("isAuthConfigured exige hash y secreto no vacíos", () => {
    expect(isAuthConfigured({})).toBe(false);
    expect(isAuthConfigured(undefined)).toBe(false);
    expect(isAuthConfigured({ ANALYTICS_PASSWORD_HASH: HASH_FIXTURE })).toBe(false);
    expect(
      isAuthConfigured({ ANALYTICS_PASSWORD_HASH: "   ", ANALYTICS_SESSION_SECRET: SECRET }),
    ).toBe(false);
    expect(isAuthConfigured({ ANALYTICS_PASSWORD_HASH: HASH_FIXTURE, ANALYTICS_SESSION_SECRET: "" })).toBe(
      false,
    );
    expect(
      isAuthConfigured({ ANALYTICS_PASSWORD_HASH: HASH_FIXTURE, ANALYTICS_SESSION_SECRET: SECRET }),
    ).toBe(true);
  });

  test("readAuthConfig devuelve null si falta configuración", () => {
    expect(readAuthConfig(null)).toBeNull();
    expect(readAuthConfig({ ANALYTICS_PASSWORD_HASH: HASH_FIXTURE })).toBeNull();
    expect(
      readAuthConfig({ ANALYTICS_PASSWORD_HASH: HASH_FIXTURE, ANALYTICS_SESSION_SECRET: SECRET }),
    ).toEqual({ passwordHash: HASH_FIXTURE, secret: SECRET });
  });
});

describe("verifyPassword", () => {
  test("acepta la contraseña correcta y rechaza la incorrecta", async () => {
    const hashed = await hashPassword("contrasena-correcta");

    expect(await verifyPassword("contrasena-correcta", hashed)).toBe(true);
    expect(await verifyPassword("otra-contrasena", hashed)).toBe(false);
    expect(await verifyPassword("", hashed)).toBe(false);
  });

  test("un hash inválido no lanza: devuelve false", async () => {
    expect(await verifyPassword("contrasena-correcta", "no-es-un-hash")).toBe(false);
    expect(await verifyPassword("contrasena-correcta", "")).toBe(false);
  });
});

describe("tokens de sesión", () => {
  const passwordHash = "$2b$04$abcdefghijklmnopqrstuv";

  test("ida y vuelta: un token recién creado es válido", () => {
    const token = tokenFor(passwordHash);

    expect(token.startsWith("v1.")).toBe(true);
    expect(token.split(".")).toHaveLength(4);
    expect(
      verifySessionToken(token, { passwordHash, secret: SECRET, nowSeconds: NOW }),
    ).toEqual({ valid: true });
  });

  test("un token caducado se rechaza como expired", () => {
    const token = tokenFor(passwordHash, { expSeconds: NOW - 1 });

    expect(
      verifySessionToken(token, { passwordHash, secret: SECRET, nowSeconds: NOW }),
    ).toEqual({ valid: false, reason: "expired" });
  });

  test("la firma manipulada se rechaza como bad-signature", () => {
    const token = tokenFor(passwordHash);
    const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;

    expect(
      verifySessionToken(tampered, { passwordHash, secret: SECRET, nowSeconds: NOW }),
    ).toEqual({ valid: false, reason: "bad-signature" });
  });

  test("cambiar el exp sin refirmar invalida el token", () => {
    const token = tokenFor(passwordHash);
    const [version, exp, nonce, signature] = token.split(".");
    const forged = `${version}.${Number(exp) + 1000}.${nonce}.${signature}`;

    expect(
      verifySessionToken(forged, { passwordHash, secret: SECRET, nowSeconds: NOW }),
    ).toEqual({ valid: false, reason: "bad-signature" });
  });

  test("un token firmado con otro secreto se rechaza", () => {
    const token = tokenFor(passwordHash, { secret: `${SECRET}-otro` });

    expect(
      verifySessionToken(token, { passwordHash, secret: SECRET, nowSeconds: NOW }),
    ).toEqual({ valid: false, reason: "bad-signature" });
  });

  test("cambiar el hash de contraseña invalida los tokens anteriores", () => {
    const oldHash = "$2b$04$hashantiguo000000000000000000000000000000000000000";
    const newHash = "$2b$04$hashnuevo0000000000000000000000000000000000000000";
    const token = tokenFor(oldHash, { expSeconds: NOW + 604800 });

    expect(
      verifySessionToken(token, { passwordHash: oldHash, secret: SECRET, nowSeconds: NOW }),
    ).toEqual({ valid: true });
    expect(
      verifySessionToken(token, { passwordHash: newHash, secret: SECRET, nowSeconds: NOW }),
    ).toEqual({ valid: false, reason: "bad-signature" });
  });

  test("tokens malformados se rechazan como malformed", () => {
    const cases = [
      "",
      "garbage",
      "v1.123.nonce",
      "v1.123.nonce.sig.extra",
      "v2.123.nonce.sig",
      "v1.abc.nonce.sig",
      "v1.123..sig",
      "v1.123.nonce.",
      ".123.nonce.sig",
    ];

    for (const candidate of cases) {
      expect(
        verifySessionToken(candidate, { passwordHash, secret: SECRET, nowSeconds: NOW }),
      ).toEqual({ valid: false, reason: "malformed" });
    }
  });

  test("dos nonces distintos producen firmas distintas", () => {
    const a = tokenFor(passwordHash, { nonce: "nonce-a" });
    const b = tokenFor(passwordHash, { nonce: "nonce-b" });

    expect(a).not.toBe(b);
    expect(createSessionNonce()).not.toBe(createSessionNonce());
  });
});

describe("cookies de sesión", () => {
  test("la cookie de sesión contiene los atributos esperados", () => {
    const cookie = buildSessionCookie("v1.123.nonce.sig", { secure: false });

    expect(cookie.startsWith(`${SESSION_COOKIE}=v1.123.nonce.sig;`)).toBe(true);
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain(`Max-Age=${SESSION_MAX_AGE_SECONDS}`);
    expect(cookie).toContain("Max-Age=604800");
    expect(cookie).not.toContain("Secure");
  });

  test("Secure solo se añade cuando secure es true", () => {
    const secureCookie = buildSessionCookie("v1.123.nonce.sig", { secure: true });

    expect(secureCookie).toContain("; Secure");
    expect(secureCookie).toContain("HttpOnly");
    expect(secureCookie).toContain("SameSite=Strict");
  });

  test("la cookie de borrado caduca de inmediato", () => {
    const clear = buildClearSessionCookie({ secure: false });
    const clearSecure = buildClearSessionCookie({ secure: true });

    expect(clear.startsWith(`${SESSION_COOKIE}=;`)).toBe(true);
    expect(clear).toContain("Max-Age=0");
    expect(clear).toContain("HttpOnly");
    expect(clear).toContain("SameSite=Strict");
    expect(clear).not.toContain("Secure");
    expect(clearSecure).toContain("Max-Age=0");
    expect(clearSecure).toContain("; Secure");
  });
});

describe("getSessionFromCookieHeader", () => {
  const passwordHash = HASH_FIXTURE;
  const env = { ANALYTICS_PASSWORD_HASH: passwordHash, ANALYTICS_SESSION_SECRET: SECRET };

  test("lee la cookie de sesión entre otras cookies", () => {
    const token = tokenFor(passwordHash);
    const header = `otra=1; ${SESSION_COOKIE}=${token}; tema=oscuro`;

    expect(
      getSessionFromCookieHeader(header, env, { nowSeconds: NOW }),
    ).toEqual({ valid: true });
  });

  test("sin cookie o con basura devuelve inválido", () => {
    expect(getSessionFromCookieHeader(null, env)).toMatchObject({ valid: false });
    expect(getSessionFromCookieHeader("", env)).toMatchObject({ valid: false });
    expect(getSessionFromCookieHeader("otra=1; tema=oscuro", env)).toMatchObject({
      valid: false,
      reason: "missing",
    });
    expect(
      getSessionFromCookieHeader(`${SESSION_COOKIE}=basura`, env, { nowSeconds: NOW }),
    ).toMatchObject({ valid: false, reason: "malformed" });
    expect(
      getSessionFromCookieHeader("basura sin signo igual", env, { nowSeconds: NOW }),
    ).toMatchObject({ valid: false });
  });

  test("sin configuración devuelve inválido", () => {
    const token = tokenFor(passwordHash);

    expect(
      getSessionFromCookieHeader(`${SESSION_COOKIE}=${token}`, {}, { nowSeconds: NOW }),
    ).toMatchObject({ valid: false, reason: "not-configured" });
  });

  test("una cookie caducada no es válida", () => {
    const token = tokenFor(passwordHash, { expSeconds: NOW - 10 });

    expect(
      getSessionFromCookieHeader(`${SESSION_COOKIE}=${token}`, env, { nowSeconds: NOW }),
    ).toMatchObject({ valid: false, reason: "expired" });
  });
});

describe("limitador de intentos", () => {
  test("permite 5 intentos y bloquea el sexto con retryAfterSeconds > 0", () => {
    let clock = 1_000_000;
    const limiter = createRateLimiter({
      limit: 5,
      windowMs: 15 * 60 * 1000,
      now: () => clock,
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(limiter.check("1.1.1.1")).toEqual({ allowed: true, retryAfterSeconds: 0 });
      limiter.recordFailure("1.1.1.1");
      clock += 1000;
    }

    const blocked = limiter.check("1.1.1.1");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  test("las claves son independientes entre sí", () => {
    let clock = 0;
    const limiter = createRateLimiter({ limit: 5, windowMs: 1000, now: () => clock });

    for (let attempt = 0; attempt < 6; attempt += 1) limiter.recordFailure("a");

    expect(limiter.check("a").allowed).toBe(false);
    expect(limiter.check("b")).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });

  test("vuelve a permitir cuando pasa la ventana", () => {
    let clock = 0;
    const limiter = createRateLimiter({ limit: 5, windowMs: 1000, now: () => clock });

    for (let attempt = 0; attempt < 5; attempt += 1) limiter.recordFailure("a");
    expect(limiter.check("a").allowed).toBe(false);

    clock += 1000;
    expect(limiter.check("a")).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });

  test("reset(key) desbloquea solo esa clave y reset() las limpia todas", () => {
    const limiter = createRateLimiter({ limit: 5, windowMs: 1000, now: () => 0 });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      limiter.recordFailure("a");
      limiter.recordFailure("b");
    }

    expect(limiter.check("a").allowed).toBe(false);
    limiter.reset("a");
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(false);

    limiter.reset();
    expect(limiter.check("b").allowed).toBe(true);
  });

  test("check() no registra intentos por sí solo", () => {
    const limiter = createRateLimiter({ limit: 5, windowMs: 1000, now: () => 2040 });

    for (let attempt = 0; attempt < 10; attempt += 1) limiter.check("a");

    expect(limiter.check("a")).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });
});

describe("administración: configuración y cookie separada", () => {
  const adminHash = `$2b$04$${"b".repeat(53)}`;
  const agencyHash = HASH_FIXTURE;
  const adminEnv = {
    ANALYTICS_ADMIN_PASSWORD_HASH: adminHash,
    ANALYTICS_SESSION_SECRET: SECRET,
  };
  const agencyEnv = {
    ANALYTICS_PASSWORD_HASH: agencyHash,
    ANALYTICS_SESSION_SECRET: SECRET,
  };

  test("readAdminAuthConfig exige ANALYTICS_ADMIN_PASSWORD_HASH válido y secreto", () => {
    expect(readAdminAuthConfig(null)).toBeNull();
    expect(readAdminAuthConfig({})).toBeNull();
    expect(
      readAdminAuthConfig({
        ANALYTICS_PASSWORD_HASH: agencyHash,
        ANALYTICS_SESSION_SECRET: SECRET,
      }),
    ).toBeNull();
    expect(
      readAdminAuthConfig({
        ANALYTICS_ADMIN_PASSWORD_HASH: "no-es-un-hash",
        ANALYTICS_SESSION_SECRET: SECRET,
      }),
    ).toBeNull();
    expect(
      readAdminAuthConfig({ ANALYTICS_ADMIN_PASSWORD_HASH: adminHash }),
    ).toBeNull();
    expect(
      readAdminAuthConfig({
        ANALYTICS_ADMIN_PASSWORD_HASH: Buffer.from(adminHash, "utf8").toString(
          "base64url",
        ),
        ANALYTICS_SESSION_SECRET: SECRET,
      }),
    ).toEqual({ passwordHash: adminHash, secret: SECRET });
    expect(isAdminAuthConfigured(adminEnv)).toBe(true);
  });

  test("la cookie de administración tiene los mismos atributos y nombre propio", () => {
    const cookie = buildAdminSessionCookie("v1.123.nonce.sig", { secure: false });
    expect(cookie.startsWith(`${ADMIN_SESSION_COOKIE}=v1.123.nonce.sig;`)).toBe(
      true,
    );
    expect(ADMIN_SESSION_COOKIE).not.toBe(SESSION_COOKIE);
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Max-Age=604800");
    expect(cookie).not.toContain("Secure");
    expect(
      buildAdminSessionCookie("v1.123.nonce.sig", { secure: true }),
    ).toContain("; Secure");

    const clear = buildClearAdminSessionCookie({ secure: true });
    expect(clear.startsWith(`${ADMIN_SESSION_COOKIE}=;`)).toBe(true);
    expect(clear).toContain("Max-Age=0");
    expect(clear).toContain("; Secure");
  });

  test("la cookie de administración se valida con su hash y nunca con la de agencia", () => {
    const adminToken = tokenFor(adminHash, { expSeconds: NOW + 604800 });
    const agencyToken = tokenFor(agencyHash, { expSeconds: NOW + 604800 });

    expect(
      getAdminSessionFromCookieHeader(
        `otra=1; ${ADMIN_SESSION_COOKIE}=${adminToken}`,
        adminEnv,
        { nowSeconds: NOW },
      ),
    ).toEqual({ valid: true });

    // La cookie de la agencia no abre la administración.
    expect(
      getAdminSessionFromCookieHeader(
        `${SESSION_COOKIE}=${agencyToken}`,
        { ...adminEnv, ANALYTICS_PASSWORD_HASH: agencyHash },
        { nowSeconds: NOW },
      ),
    ).toMatchObject({ valid: false, reason: "missing" });

    // Un token de agencia metido en la cookie de administración no vale.
    expect(
      getAdminSessionFromCookieHeader(
        `${ADMIN_SESSION_COOKIE}=${agencyToken}`,
        { ...adminEnv, ANALYTICS_PASSWORD_HASH: agencyHash },
        { nowSeconds: NOW },
      ),
    ).toEqual({ valid: false, reason: "bad-signature" });

    // La cookie de administración no abre las páginas normales.
    expect(
      getSessionFromCookieHeader(
        `${ADMIN_SESSION_COOKIE}=${adminToken}; ${SESSION_COOKIE}=${agencyToken}`,
        { ...agencyEnv, ANALYTICS_ADMIN_PASSWORD_HASH: adminHash },
        { nowSeconds: NOW },
      ),
    ).toEqual({ valid: true });
    expect(
      getSessionFromCookieHeader(
        `${ADMIN_SESSION_COOKIE}=${adminToken}`,
        { ...agencyEnv, ANALYTICS_ADMIN_PASSWORD_HASH: adminHash },
        { nowSeconds: NOW },
      ),
    ).toMatchObject({ valid: false, reason: "missing" });

    // Sin ANALYTICS_ADMIN_PASSWORD_HASH la administración no está configurada.
    expect(
      getAdminSessionFromCookieHeader(
        `${ADMIN_SESSION_COOKIE}=${adminToken}`,
        agencyEnv,
        { nowSeconds: NOW },
      ),
    ).toMatchObject({ valid: false, reason: "not-configured" });
  });
});
