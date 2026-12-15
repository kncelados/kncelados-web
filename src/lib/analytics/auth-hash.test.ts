import { describe, expect, test } from "bun:test";
import { hash } from "bcryptjs";
import {
  createSessionToken,
  isAuthConfigured,
  normalizePasswordHash,
  readAuthConfig,
  verifyPassword,
  verifySessionToken,
} from "@/lib/analytics/auth";

const COST = 4;
const SECRET = "s".repeat(40);
const BCRYPT_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

describe("normalización de ANALYTICS_PASSWORD_HASH", () => {
  test("acepta el hash bcrypt en claro", async () => {
    const h = await hash("contrasena-de-prueba-larga", COST);
    expect(BCRYPT_RE.test(h)).toBe(true);
    expect(normalizePasswordHash(h)).toBe(h);
  });

  test("acepta el hash con los $ escapados para el fichero de entorno", async () => {
    const h = await hash("contrasena-de-prueba-larga", COST);
    const escaped = h.replace(/\$/g, "\\$");
    expect(normalizePasswordHash(escaped)).toBe(h);
    expect(normalizePasswordHash(`'${escaped}'`)).toBe(h);
  });

  test("acepta el hash en base64url, la forma que imprime el script", async () => {
    const h = await hash("contrasena-de-prueba-larga", COST);
    const b64 = Buffer.from(h, "utf8").toString("base64url");
    expect(b64).not.toContain("$");
    expect(normalizePasswordHash(b64)).toBe(h);
    expect(normalizePasswordHash(`'${b64}'`)).toBe(h);
  });

  test("un hash mutilado no se confunde con una contraseña incorrecta", () => {
    // Lo que Vite entrega cuando el fichero de entorno lleva el bcrypt sin
    // escapar: 46 caracteres y sin el prefijo $2b$12$ (los $ se expandieron).
    const mangled = "b/uiWPkjbKAM59upFueeAvie.QF0d5E4Khwa9QyoOUqpf4vrs9W";
    expect(normalizePasswordHash(mangled)).toBeNull();
    expect(
      isAuthConfigured({
        ANALYTICS_PASSWORD_HASH: mangled,
        ANALYTICS_SESSION_SECRET: SECRET,
      }),
    ).toBe(false);
    expect(
      readAuthConfig({
        ANALYTICS_PASSWORD_HASH: mangled,
        ANALYTICS_SESSION_SECRET: SECRET,
      }),
    ).toBeNull();
  });

  test("el secreto acepta comillas envolventes y espacios", () => {
    const config = readAuthConfig({
      ANALYTICS_PASSWORD_HASH: Buffer.from("x", "utf8").toString("base64url"),
      ANALYTICS_SESSION_SECRET: ` '${SECRET}' `,
    });
    // "x" no es un hash bcrypt: la configuración se rechaza por el hash.
    expect(config).toBeNull();
  });

  test("readAuthConfig normaliza el secreto con comillas y el hash en base64url", async () => {
    const h = await hash("contrasena-de-prueba-larga", COST);
    const b64 = Buffer.from(h, "utf8").toString("base64url");
    const config = readAuthConfig({
      ANALYTICS_PASSWORD_HASH: `'${b64}'`,
      ANALYTICS_SESSION_SECRET: ` '${SECRET}' `,
    });
    expect(config).toEqual({ passwordHash: h, secret: SECRET });
  });

  test("una sesión sobrevive a cambiar la representación del hash", async () => {
    const h = await hash("contrasena-de-prueba-larga", COST);
    const b64 = Buffer.from(h, "utf8").toString("base64url");
    const token = createSessionToken({
      expSeconds: 1000,
      nonce: "n1",
      passwordHash: h,
      secret: SECRET,
    });
    const config = readAuthConfig({
      ANALYTICS_PASSWORD_HASH: b64,
      ANALYTICS_SESSION_SECRET: SECRET,
    });
    expect(config).not.toBeNull();
    const result = verifySessionToken(token, {
      passwordHash: config!.passwordHash,
      secret: config!.secret,
      nowSeconds: 999,
    });
    expect(result.valid).toBe(true);
  });

  test("verifyPassword funciona con el hash recuperado desde base64url", async () => {
    const password = "contrasena-de-prueba-larga";
    const h = await hash(password, COST);
    const b64 = Buffer.from(h, "utf8").toString("base64url");
    const config = readAuthConfig({
      ANALYTICS_PASSWORD_HASH: b64,
      ANALYTICS_SESSION_SECRET: SECRET,
    });
    expect(
      await verifyPassword(password, config!.passwordHash),
    ).toBe(true);
    expect(
      await verifyPassword("otra-contrasena-distinta", config!.passwordHash),
    ).toBe(false);
  });
});
