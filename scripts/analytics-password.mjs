#!/usr/bin/env node
/**
 * Genera las variables de entorno del acceso privado de /analytics.
 *
 * Uso:
 *   bun scripts/analytics-password.mjs ["contraseña"] ["secreto-sesion"]
 *
 * Sin argumento de contraseña se pide por consola (entrada oculta).
 * La contraseña debe tener al menos 12 caracteres.
 */
import { randomBytes } from "node:crypto";
import { stdin, stdout, stderr } from "node:process";
import bcrypt from "bcryptjs";

const COST = 12;
const MIN_LENGTH = 12;
const MIN_SECRET_LENGTH = 32;

const fail = (message) => {
  stderr.write(`${message}\n`);
  process.exit(1);
};

function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      // Entrada no interactiva (tubería): sin eco ni confirmación.
      let data = "";
      stdin.setEncoding("utf8");
      stdin.on("data", (chunk) => {
        data += chunk;
      });
      stdin.on("end", () => {
        const line = data.split(/\r?\n/)[0] ?? "";
        resolve(line);
      });
      stdin.resume();
      return;
    }

    stdout.write(question);
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    let value = "";

    const cleanup = () => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
    };

    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === "\u0003") {
          cleanup();
          stdout.write("\n");
          reject(new Error("Cancelado."));
          return;
        }
        if (char === "\r" || char === "\n" || char === "\u0004") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (char === "\u007f" || char === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        value += char;
      }
    };

    stdin.on("data", onData);
  });
}

const readPassword = async () => {
  const first = (await askHidden("Contraseña: ")).trim();
  if (first.length === 0) fail("La contraseña no puede estar vacía.");
  const second = (await askHidden("Repite la contraseña: ")).trim();
  if (first !== second) fail("Las contraseñas no coinciden.");
  return first;
};

const main = async () => {
  const argPassword = process.argv[2];
  const argSecret = process.argv[3];

  const password = argPassword ?? (await readPassword());

  if (password.length < MIN_LENGTH) {
    fail(
      `La contraseña debe tener al menos ${MIN_LENGTH} caracteres (actual: ${password.length}).`,
    );
  }

  const providedSecret =
    argSecret ?? process.env.ANALYTICS_SESSION_SECRET ?? "";
  let secret = providedSecret;
  if (secret.length > 0) {
    if (secret.length < MIN_SECRET_LENGTH) {
      fail(
        `ANALYTICS_SESSION_SECRET debe tener al menos ${MIN_SECRET_LENGTH} caracteres (actual: ${secret.length}).`,
      );
    }
  } else {
    secret = randomBytes(32).toString("base64url");
  }

  const hash = await bcrypt.hash(password, COST);
  // base64url: sin signos `$`, inmune a la expansión de variables que Vite
  // aplica a los ficheros de entorno. La app acepta este formato y el bcrypt tal cual.
  const hashBase64Url = Buffer.from(hash, "utf8").toString("base64url");

  stdout.write(`ANALYTICS_PASSWORD_HASH='${hashBase64Url}'\n`);
  if (providedSecret.length === 0) {
    stdout.write(`ANALYTICS_SESSION_SECRET='${secret}'\n`);
  } else {
    stderr.write(
      "ANALYTICS_SESSION_SECRET ya estaba definido: se reutiliza sin cambios.\n",
    );
  }
  stdout.write("\n");
  stdout.write(`# hash bcrypt de referencia: ${hash}\n`);
  stdout.write(
    "# ANALYTICS_PASSWORD_HASH admite el hash bcrypt o su forma base64url (la de arriba).\n",
  );
  stdout.write(
    "# Usa la línea base64url tal cual en .env y en Vercel: si pegas el hash bcrypt directo\n",
  );
  stdout.write(
    "# en un fichero .env, Vite expande los signos $ y la contraseña deja de coincidir.\n",
  );
  stdout.write("\n");
  stdout.write(
    "Nota: cambiar ANALYTICS_PASSWORD_HASH invalida todas las sesiones existentes al instante.\n",
  );
  stdout.write(
    "Cualquier cookie emitida con el hash anterior dejará de ser válida, sin tocar la sesión del servidor.\n",
  );
  stdout.write(
    "Copia las líneas en el entorno de despliegue (o en .env en local) y vuelve a desplegar.\n",
  );
};

await main();
