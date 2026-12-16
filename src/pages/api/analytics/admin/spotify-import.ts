import type { APIContext, APIRoute } from "astro";
import { getAdminSessionFromCookieHeader } from "@/lib/analytics/auth";
import { serverEnv } from "@/lib/analytics/env";
import { todayInMadrid } from "@/lib/analytics/format";
import {
  parseSpotifyCsvFiles,
  type SpotifyCsvFile,
} from "@/lib/analytics/spotify-import";
import {
  getStore,
  type AnalyticsStore,
  type AnalyticsStoreEnv,
} from "@/lib/analytics/store";
import type { IsoDate } from "@/lib/analytics/types";

export const prerender = false;

const MAX_TOTAL_BYTES = 5 * 1024 * 1024;

export interface SpotifyImportHandlerOptions {
  env?: Record<string, unknown> | (() => Record<string, unknown>);
  store?: AnalyticsStore | null;
  now?: () => Date;
  today?: () => IsoDate;
}

const json = (data: unknown, status: number): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

interface UploadedFileLike {
  name: string;
  size?: number;
  text(): Promise<string>;
}

const isFileLike = (value: unknown): value is UploadedFileLike => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === "string" &&
    typeof candidate.text === "function"
  );
};

export function createSpotifyImportHandlers(
  options: SpotifyImportHandlerOptions = {},
) {
  const readEnv = (): Record<string, unknown> => {
    if (typeof options.env === "function") return options.env();
    return options.env ?? serverEnv();
  };

  const POST = async (context: APIContext): Promise<Response> => {
    const env = readEnv();
    const session = getAdminSessionFromCookieHeader(
      context.request.headers.get("cookie"),
      env,
    );
    if (!session.valid) {
      return json({ error: "No autorizado." }, 401);
    }

    const store = Object.prototype.hasOwnProperty.call(options, "store")
      ? (options.store ?? null)
      : getStore(env as AnalyticsStoreEnv);
    if (!store) {
      return json(
        {
          error:
            "El almacén de datos no está configurado (faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY).",
        },
        503,
      );
    }

    let form: FormData;
    try {
      form = await context.request.formData();
    } catch {
      return json(
        { error: "Envía los ficheros como multipart/form-data." },
        400,
      );
    }

    const uploads: UploadedFileLike[] = [];
    for (const value of form.values()) {
      if (isFileLike(value)) uploads.push(value);
    }
    if (uploads.length === 0) {
      return json({ error: "Selecciona al menos un fichero CSV." }, 400);
    }

    let totalBytes = 0;
    for (const upload of uploads) {
      totalBytes += typeof upload.size === "number" ? upload.size : 0;
    }
    if (totalBytes > MAX_TOTAL_BYTES) {
      return json(
        { error: "Los ficheros superan el límite de 5 MB en total." },
        413,
      );
    }

    const files: SpotifyCsvFile[] = [];
    let textBytes = 0;
    for (const upload of uploads) {
      let text: string;
      try {
        text = await upload.text();
      } catch {
        return json(
          { error: `No se pudo leer el fichero «${upload.name}».` },
          400,
        );
      }
      textBytes += new TextEncoder().encode(text).byteLength;
      if (textBytes > MAX_TOTAL_BYTES) {
        return json(
          { error: "Los ficheros superan el límite de 5 MB en total." },
          413,
        );
      }
      files.push({ name: upload.name, text, mtimeMs: upload.lastModified });
    }

    const now = options.now ? options.now() : new Date();
    const today = options.today ? options.today() : todayInMadrid(now);
    const result = parseSpotifyCsvFiles(files, { today });

    const imported = result.files.filter((file) => !file.error);
    if (imported.length === 0) {
      return json(
        {
          error: "Ningún fichero contiene datos reconocibles de Spotify.",
          files: result.files,
        },
        400,
      );
    }

    try {
      if (result.daily.length > 0) await store.upsertDaily(result.daily);
      if (result.periodWindows.length > 0) {
        await store.upsertPeriodExtras(result.periodWindows);
      }
      if (result.posts.length > 0) await store.upsertPosts(result.posts);
      if (result.demographics.length > 0) {
        await store.upsertDemographics(result.demographics);
      }
      await store.setPlatformStatus({
        platform: "spotify",
        state: "ok",
        source: "manual",
        lastUpdated: now.toISOString(),
        message: result.statusMessage,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return json(
        { error: "No se pudieron guardar los datos importados.", detail },
        500,
      );
    }

    return json(
      {
        files: result.files,
        daily: result.daily.length,
        posts: result.posts.length,
        demographics: result.demographics.length,
        windows: result.periodWindows.length,
      },
      200,
    );
  };

  return { POST };
}

const handlers = createSpotifyImportHandlers();

export const POST: APIRoute = (context) => handlers.POST(context);

export const ALL: APIRoute = () =>
  json({ error: "Método no permitido." }, 405);
