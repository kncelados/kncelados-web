/**
 * Daily analytics collection cron endpoint.
 *
 * Production form: `POST /api/cron/analytics` with
 * `Authorization: Bearer <CRON_SECRET>` (Vercel Cron sends GET with the header
 * when configured; GET is also accepted with the same Bearer header).
 * `?secret=<CRON_SECRET>` is accepted ONLY as a manual-testing convenience.
 *
 * - Missing/empty CRON_SECRET in the environment -> 503.
 * - Missing/wrong secret -> 401.
 * - A collection already running in this process -> 409.
 * - Success -> 200 with the CollectReport JSON.
 * - Any platform in `error` -> 500 with per-platform detail.
 */

import type { APIContext, APIRoute } from "astro";
import { createHash, timingSafeEqual } from "node:crypto";
import { serverEnv } from "@/lib/analytics/env";
import {
  readCronSecret,
  runCollect,
  type CollectReport,
} from "@/lib/analytics/collect";
import type { CollectEnv } from "@/lib/analytics/providers/types";

export const prerender = false;

export interface CronHandlerOptions {
  /** Env bag (defaults to the runtime server env read at request time). **/
  env?: Record<string, unknown>;
  /** Injectable collector for tests (defaults to `runCollect`). */
  runCollectImpl?: (
    env: CollectEnv,
    options: { now: Date },
  ) => Promise<CollectReport>;
  now?: () => Date;
}

const json = (data: unknown, status: number): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });

function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function readProvidedSecret(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match) return match[1].trim();
  }
  try {
    const secret = new URL(request.url).searchParams.get("secret");
    if (secret !== null) return secret.trim();
  } catch {
    // URL inválida: se trata como sin secreto.
  }
  return null;
}

export function createCronHandlers(options: CronHandlerOptions = {}) {
  // In-memory flag: in serverless this is per warm lambda instance.
  let inProgress = false;

  const handleRequest = async (request: Request): Promise<Response> => {
    const env = (options.env ?? serverEnv()) as unknown as Record<
      string,
      unknown
    >;
    const expectedSecret = readCronSecret(env);
    if (!expectedSecret) {
      return json({ error: "CRON_SECRET no está configurado." }, 503);
    }

    const provided = readProvidedSecret(request);
    if (provided === null || !secretsMatch(provided, expectedSecret)) {
      return json({ error: "No autorizado." }, 401);
    }

    if (inProgress) {
      return json({ error: "Colecta ya en curso." }, 409);
    }

    inProgress = true;
    try {
      const collector = options.runCollectImpl ?? runCollect;
      const now = options.now ? options.now() : new Date();
      const report = await collector(env as CollectEnv, { now });
      const failures = Object.values(report.platform).filter(
        (entry) => entry.state === "error",
      );
      if (failures.length > 0) {
        return json(
          {
            error: "Colecta completada con errores.",
            platform: report.platform,
          },
          500,
        );
      }
      return json(report, 200);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return json({ error: "Error en la colecta.", detail }, 500);
    } finally {
      inProgress = false;
    }
  };

  return {
    handleRequest,
    GET: (context: APIContext) => handleRequest(context.request),
    POST: (context: APIContext) => handleRequest(context.request),
  };
}

const handlers = createCronHandlers();

export const GET: APIRoute = (context) => handlers.GET(context);
export const POST: APIRoute = (context) => handlers.POST(context);

export const ALL: APIRoute = () =>
  json({ error: "Método no permitido." }, 405);
