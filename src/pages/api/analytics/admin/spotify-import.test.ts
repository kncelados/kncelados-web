import { describe, expect, test } from "bun:test";
import type { APIContext } from "astro";
import {
  createSessionNonce,
  createSessionToken,
  verifySessionToken,
} from "@/lib/analytics/auth";
import type {
  AnalyticsStore,
  DailyMetricRow,
  DemographicRow,
  PeriodExtrasRow,
  StoredPostRow,
  StoredStatusRow,
} from "@/lib/analytics/store";
import { createSpotifyImportHandlers } from "./spotify-import";

const SECRET = "s".repeat(40);
const ADMIN_HASH = `$2b$04$${"a".repeat(53)}`;
const ADMIN_ENV = {
  ANALYTICS_ADMIN_PASSWORD_HASH: ADMIN_HASH,
  ANALYTICS_SESSION_SECRET: SECRET,
};
const NOW = new Date("2026-01-10T09:00:00.000Z");
const TODAY = "2026-01-10";
const SESSION_NOW_SECONDS = Math.floor(Date.now() / 1000);

const token = createSessionToken({
  expSeconds: SESSION_NOW_SECONDS + 600,
  nonce: createSessionNonce(),
  passwordHash: ADMIN_HASH,
  secret: SECRET,
});
const ADMIN_COOKIE = `knc_analytics_admin=${token}`;

interface Captured {
  daily: DailyMetricRow[];
  reach: unknown[];
  periodExtras: PeriodExtrasRow[];
  posts: StoredPostRow[];
  demographics: DemographicRow[];
  statuses: StoredStatusRow[];
}

function createMockStore(): { store: AnalyticsStore; captured: Captured } {
  const captured: Captured = {
    daily: [],
    reach: [],
    periodExtras: [],
    posts: [],
    demographics: [],
    statuses: [],
  };
  const store = {
    async upsertDaily(rows: DailyMetricRow[]) {
      captured.daily.push(...rows);
    },
    async upsertPeriodReach(rows: unknown[]) {
      captured.reach.push(...rows);
    },
    async upsertPeriodExtras(rows: PeriodExtrasRow[]) {
      captured.periodExtras.push(...rows);
    },
    async upsertPosts(rows: StoredPostRow[]) {
      captured.posts.push(...rows);
    },
    async upsertDemographics(rows: DemographicRow[]) {
      captured.demographics.push(...rows);
    },
    async setPlatformStatus(status: StoredStatusRow) {
      captured.statuses.push(status);
    },
  } as unknown as AnalyticsStore;
  return { store, captured };
}

const PERFORMANCE_HEADER =
  "Fecha,Escuchas y descargas,Escuchas (en Spotify),Descargas (en otros sitios),Audiencia,Audiencia (en Spotify),Audiencia (en otros sitios)";
const ENGAGEMENT_HEADER =
  "Fecha,Tiempo de consumo (horas),Media de tiempo de consumo (horas),Comentarios,Seguidores";

function requestWith(
  cookie: string | null,
  form: FormData | null = new FormData(),
): Request {
  const headers = new Headers({ accept: "application/json" });
  if (cookie) headers.set("cookie", cookie);
  return new Request("http://localhost/api/analytics/admin/spotify-import", {
    method: "POST",
    headers,
    body: form,
  });
}

function contextFor(request: Request): APIContext {
  return {
    request,
    url: new URL(request.url),
  } as unknown as APIContext;
}

function csvFile(name: string, text: string): File {
  return new File([text], name, { type: "text/csv" });
}

describe("POST /api/analytics/admin/spotify-import", () => {
  test("sin sesión de administración responde 401 aunque haya cookie de agencia", async () => {
    const { store, captured } = createMockStore();
    const handlers = createSpotifyImportHandlers({
      env: ADMIN_ENV,
      store,
      now: () => NOW,
      today: () => TODAY,
    });
    const agencyToken = createSessionToken({
      expSeconds: SESSION_NOW_SECONDS + 600,
      nonce: createSessionNonce(),
      passwordHash: ADMIN_HASH,
      secret: SECRET,
    });
    const response = await handlers.POST(
      contextFor(
        requestWith(`knc_analytics_session=${agencyToken}`),
      ),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "No autorizado." });
    expect(captured.statuses).toEqual([]);
  });

  test("sin almacén configurado responde 503", async () => {
    const handlers = createSpotifyImportHandlers({
      env: ADMIN_ENV,
      now: () => NOW,
      today: () => TODAY,
    });
    const response = await handlers.POST(
      contextFor(requestWith(ADMIN_COOKIE)),
    );
    expect(response.status).toBe(503);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain("no está configurado");
  });

  test("sin ficheros responde 400 y no escribe nada", async () => {
    const { store, captured } = createMockStore();
    const handlers = createSpotifyImportHandlers({
      env: ADMIN_ENV,
      store,
      now: () => NOW,
      today: () => TODAY,
    });
    const response = await handlers.POST(
      contextFor(requestWith(ADMIN_COOKIE, new FormData())),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Selecciona al menos un fichero CSV.",
    });
    expect(captured.daily).toEqual([]);
    expect(captured.statuses).toEqual([]);
  });

  test("un fichero desconocido responde 400 con el motivo del fichero omitido", async () => {
    const { store, captured } = createMockStore();
    const handlers = createSpotifyImportHandlers({
      env: ADMIN_ENV,
      store,
      now: () => NOW,
      today: () => TODAY,
    });
    const form = new FormData();
    form.append("files", csvFile("desconocido.csv", "Foo,Bar\n1,2"));
    const response = await handlers.POST(
      contextFor(requestWith(ADMIN_COOKIE, form)),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      error: string;
      files: { name: string; kind: string; rows: number; error?: string }[];
    };
    expect(body.error).toContain("Ningún fichero");
    expect(body.files[0]).toMatchObject({
      name: "desconocido.csv",
      kind: "unknown",
      rows: 0,
    });
    expect(body.files[0].error).toBeTruthy();
    expect(captured.statuses).toEqual([]);
  });

  test("importa CSV válidos, escribe a través del store y devuelve el resumen", async () => {
    const { store, captured } = createMockStore();
    const handlers = createSpotifyImportHandlers({
      env: ADMIN_ENV,
      store,
      now: () => NOW,
      today: () => TODAY,
    });
    const form = new FormData();
    form.append(
      "files",
      csvFile(
        "Kncelados_Performance.csv",
        `${PERFORMANCE_HEADER}\n4/1/2026,8,7,1,6,5,1\n`,
      ),
    );
    form.append(
      "files",
      csvFile(
        "Kncelados_Engagement.csv",
        `${ENGAGEMENT_HEADER}\n4/1/2026,1.17,0.23,1,9\n`,
      ),
    );
    form.append(
      "files",
      csvFile(
        "Kncelados_Gender.csv",
        "Género,Porcentaje\nMasculino,79.98951677784383\n",
      ),
    );
    form.append(
      "files",
      csvFile(
        "Kncelados_EpisodeCompletionRates.csv",
        "Título del episodio,Tasa de finalización (%),Fecha de publicación,URI del episodio\n" +
          "Leche Paterna | KNC 4x41,54,4/1/2026,spotify:episode:4Hq2xB7rCIMA119my2FIEA\n",
      ),
    );

    const response = await handlers.POST(
      contextFor(requestWith(ADMIN_COOKIE, form)),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      files: { name: string; kind: string; rows: number; error?: string }[];
      daily: number;
      posts: number;
      demographics: number;
      windows: number;
    };
    expect(body.files).toHaveLength(4);
    expect(body.files.every((file) => !file.error)).toBe(true);
    expect(body.daily).toBe(1);
    expect(body.posts).toBe(1);
    expect(body.demographics).toBe(1);
    expect(body.windows).toBe(6);

    expect(captured.daily).toHaveLength(1);
    expect(captured.daily[0]).toMatchObject({
      platform: "spotify",
      day: "2026-01-04",
      views: 7,
      followers: 9,
      posts: 1,
      reach: null,
      extras: { listeners: 6, consumptionHours: 1.17, impressions: null },
    });
    expect(captured.periodExtras).toHaveLength(6);
    expect(captured.periodExtras.every((row) => row.platform === "spotify")).toBe(
      true,
    );
    expect(captured.posts).toHaveLength(1);
    expect(captured.posts[0]).toMatchObject({
      platform: "spotify",
      postId: "4Hq2xB7rCIMA119my2FIEA",
      type: "episode",
      publishedAt: "2026-01-04",
      url: "https://open.spotify.com/episode/4Hq2xB7rCIMA119my2FIEA",
    });
    expect(captured.demographics).toHaveLength(1);
    expect(captured.reach).toEqual([]);
    expect(captured.statuses).toHaveLength(1);
    expect(captured.statuses[0]).toMatchObject({
      platform: "spotify",
      state: "ok",
      source: "manual",
      lastUpdated: NOW.toISOString(),
    });
    expect(captured.statuses[0].message).toContain(
      "Importado desde CSV de Spotify for Creators (4 ficheros) — 2026-01-10",
    );
  });

  test("el resumen de sesión del import sigue siendo válido con la cookie emitida", () => {
    expect(
      verifySessionToken(token, { passwordHash: ADMIN_HASH, secret: SECRET }),
    ).toEqual({ valid: true });
  });
});
