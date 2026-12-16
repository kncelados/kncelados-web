import { describe, expect, test } from "bun:test";
import { addDays } from "./period";
import { defaultPlatformStatus } from "./store";
import type { AnalyticsStore, PlatformDailyData } from "./store";
import { PLATFORM_IDS } from "./types";
import type {
  AnalyticsDataset,
  PlatformId,
  PlatformStatus,
} from "./types";
import {
  computeSince,
  runCollect,
  type CollectPlatformId,
  type PlatformCollector,
} from "./collect";
import type {
  FetchLike,
  PlatformCollection,
  PlatformCollectContext,
} from "./providers/types";
import { buildCollectWindows } from "./providers/types";
import { createCronHandlers } from "../../pages/api/cron/analytics";

const TODAY = "2026-03-15";
const NOW = new Date("2026-03-15T10:00:00.000Z");

const FULL_ENV = {
  META_APP_ID: "app-id",
  META_APP_SECRET: "app-secret",
  META_PAGE_ACCESS_TOKEN: "page-token",
  IG_USER_ID: "ig-user",
  FB_PAGE_ID: "fb-page",
  GOOGLE_REFRESH_TOKEN: "refresh",
  GOOGLE_CLIENT_ID: "client-id",
  GOOGLE_CLIENT_SECRET: "client-secret",
  YT_CHANNEL_ID: "channel",
  TIKTOK_CLIENT_KEY: "tiktok-key",
  TIKTOK_CLIENT_SECRET: "tiktok-secret",
  CRON_SECRET: "cron-secret",
};

interface SpyStore extends AnalyticsStore {
  calls: string[];
  args: Record<string, unknown[]>;
}

function createSpyStore(
  options: {
    dataset?: PlatformDailyData[];
    statuses?: Partial<Record<PlatformId, PlatformStatus>>;
    failures?: Partial<Record<keyof AnalyticsStore, Error>>;
  } = {},
): SpyStore {
  const calls: string[] = [];
  const args: Record<string, unknown[]> = {};
  const record = (method: string, arg?: unknown) => {
    calls.push(method);
    (args[method] ??= []).push(arg);
    const failure = options.failures?.[method as keyof AnalyticsStore];
    if (failure) throw failure;
  };
  const emptyDemographics = {} as AnalyticsDataset["demographics"];
  const store: AnalyticsStore = {
    async upsertDaily(rows) {
      record("upsertDaily", rows);
    },
    async upsertPeriodReach(rows) {
      record("upsertPeriodReach", rows);
    },
    async upsertPeriodExtras(rows) {
      record("upsertPeriodExtras", rows);
    },
    async upsertPosts(posts) {
      record("upsertPosts", posts);
    },
    async upsertDemographics(rows) {
      record("upsertDemographics", rows);
    },
    async setPlatformStatus(status) {
      record("setPlatformStatus", status);
    },
    async getDatasetForDays() {
      record("getDatasetForDays");
      return options.dataset ?? [];
    },
    async getPeriodMetrics() {
      return { reach: [], extras: [] };
    },
    async getPeriodReach() {
      return null;
    },
    async getPeriodExtras() {
      return {};
    },
    async getPosts() {
      return [];
    },
    async getDemographics() {
      return emptyDemographics;
    },
    async getPlatformStatuses() {
      record("getPlatformStatuses");
      const result = {} as Record<PlatformId, PlatformStatus>;
      for (const platform of PLATFORM_IDS) {
        result[platform] =
          options.statuses?.[platform] ?? defaultPlatformStatus(platform);
      }
      return result;
    },
  };
  return Object.assign(store, { calls, args });
}

function stubCollection(
  platform: PlatformId,
  days: string[],
  notes: string[] = ["nota de prueba"],
): PlatformCollection {
  const windows = buildCollectWindows(TODAY);
  return {
    daily: days.map((day) => ({
      platform,
      day,
      followers: 10,
      views: 20,
      reach: null,
      posts: 0,
      extras: {},
    })),
    periodReach: windows.map((window) => ({
      platform,
      fromDate: window.from,
      toDate: window.to,
      reach: null,
    })),
    periodExtras: windows.map((window) => ({
      platform,
      fromDate: window.from,
      toDate: window.to,
      extras: { likes: 1 },
    })),
    posts: [
      {
        platform,
        postId: `${platform}-1`,
        type: "post",
        title: "titulo",
        publishedAt: TODAY,
        thumbnailUrl: null,
        url: null,
        views: null,
        likes: null,
        comments: null,
        shares: null,
        engagementRate: null,
      },
    ],
    demographics: [
      { platform, kind: "country", label: "ES", share: 0.5 },
    ],
    notes,
  };
}

function stubCollectors(
  overrides: Partial<Record<CollectPlatformId, PlatformCollector>> = {},
): Record<CollectPlatformId, PlatformCollector> {
  return {
    instagram: async () => stubCollection("instagram", [TODAY]),
    facebook: async () => stubCollection("facebook", [TODAY]),
    youtube: async () => stubCollection("youtube", [TODAY]),
    tiktok: async () => stubCollection("tiktok", [TODAY]),
    ...overrides,
  };
}

describe("collect orchestrator", () => {
  test("computeSince backfills 90 days on a first collection and applies max(last - 2, today - 3d) afterwards", () => {
    // No stored day -> 90-day backfill (today - 89), the account-metric retention.
    expect(computeSince(null, TODAY)).toBe("2025-12-16");
    expect(computeSince("2026-03-14", TODAY)).toBe("2026-03-12");
    expect(computeSince("2026-03-15", TODAY)).toBe("2026-03-13");
    expect(computeSince("2026-03-01", TODAY)).toBe("2026-03-12");
  });

  test("youtube re-fetches a wider window because its Analytics lags 2-3 days", async () => {
    const today = TODAY;
    const lastStored = addDays(today, -1);
    const dataset: PlatformDailyData[] = [
      {
        platform: "instagram",
        days: [
          {
            platform: "instagram",
            day: lastStored,
            followers: 100,
            views: null,
            reach: null,
            posts: 0,
            extras: {},
          },
        ],
      },
      {
        platform: "facebook",
        days: [
          {
            platform: "facebook",
            day: lastStored,
            followers: 100,
            views: null,
            reach: null,
            posts: 0,
            extras: {},
          },
        ],
      },
      {
        platform: "youtube",
        days: [
          {
            platform: "youtube",
            day: lastStored,
            followers: 100,
            views: null,
            reach: null,
            posts: 0,
            extras: {},
          },
        ],
      },
    ];
    const store = createSpyStore({ dataset });
    const seen = new Map<string, PlatformCollectContext>();
    const capture = (platform: CollectPlatformId): PlatformCollector =>
      async (_env, ctx) => {
        seen.set(platform, ctx);
        return stubCollection(platform, [TODAY]);
      };

    await runCollect(FULL_ENV, {
      now: NOW,
      store,
      log: () => {},
      collectors: stubCollectors({
        instagram: capture("instagram"),
        facebook: capture("facebook"),
        youtube: capture("youtube"),
      }),
    });

    // Meta keeps the 2-3 day window; YouTube looks back 6 days (today - 5).
    expect(seen.get("instagram")?.since).toBe(addDays(today, -3));
    expect(seen.get("facebook")?.since).toBe(addDays(today, -3));
    expect(seen.get("youtube")?.since).toBe(addDays(today, -5));
    // The public helper keeps its defaults for other callers.
    expect(computeSince(lastStored, today)).toBe(addDays(today, -3));
    expect(
      computeSince(lastStored, today, { recheckDays: 5, trailingDays: 5 }),
    ).toBe(addDays(today, -5));
  });

  test("a platform without stored days gets the 90-day backfill since", async () => {
    const store = createSpyStore();
    const seen = new Map<string, PlatformCollectContext>();
    const capture = (platform: CollectPlatformId): PlatformCollector =>
      async (_env, ctx) => {
        seen.set(platform, ctx);
        return stubCollection(platform, [TODAY]);
      };

    await runCollect(FULL_ENV, {
      now: NOW,
      store,
      log: () => {},
      collectors: stubCollectors({
        instagram: capture("instagram"),
        facebook: capture("facebook"),
        youtube: capture("youtube"),
        tiktok: capture("tiktok"),
      }),
    });

    for (const platform of ["instagram", "facebook", "youtube", "tiktok"] as const) {
      expect(seen.get(platform)?.since).toBe("2025-12-16");
      expect(seen.get(platform)?.windows.map((window) => window.preset)).toEqual([
        "7d",
        "30d",
        "90d",
      ]);
    }
  });

  test("isolates platform failures: meta failing does not abort Facebook or YouTube", async () => {
    const store = createSpyStore({
      statuses: {
        instagram: {
          platform: "instagram",
          state: "ok",
          source: "api",
          lastUpdated: "2026-03-14T09:00:00.000Z",
        },
      },
    });
    const report = await runCollect(FULL_ENV, {
      now: NOW,
      store,
      log: () => {},
      collectors: stubCollectors({
        instagram: async () => {
          throw new Error("IG caída");
        },
        facebook: async () => stubCollection("facebook", [TODAY]),
        youtube: async () =>
          stubCollection("youtube", [TODAY, addDays(TODAY, -1)]),
      }),
    });

    expect(Object.keys(report.platform).sort()).toEqual([
      "facebook",
      "instagram",
      "tiktok",
      "youtube",
    ]);
    expect(report.platform.instagram).toEqual({
      state: "error",
      daysWritten: 0,
      error: "IG caída",
    });
    expect(report.platform.facebook).toEqual({ state: "ok", daysWritten: 1 });
    expect(report.platform.youtube).toEqual({ state: "ok", daysWritten: 2 });
    expect(report.platform.tiktok).toEqual({ state: "ok", daysWritten: 1 });

    // Instagram never wrote data rows, only its error status preserving lastUpdated.
    const dailyCalls = (store.args.upsertDaily ?? []) as unknown[][];
    expect(dailyCalls).toHaveLength(3);
    const statuses = (store.args.setPlatformStatus ?? []) as Array<{
      platform: PlatformId;
      state: string;
      lastUpdated: string | null;
      message: string | null;
    }>;
    const igStatus = statuses.find((status) => status.platform === "instagram");
    expect(igStatus?.state).toBe("error");
    expect(igStatus?.lastUpdated).toBe("2026-03-14T09:00:00.000Z");
    expect(igStatus?.message).toBe("IG caída");
    const ytStatus = statuses.find((status) => status.platform === "youtube");
    expect(ytStatus).toMatchObject({
      state: "ok",
      source: "api",
      lastUpdated: NOW.toISOString(),
      message: "nota de prueba",
    });
  });

  test("isolates a TikTok failure from the other platforms", async () => {
    const store = createSpyStore({
      statuses: {
        tiktok: {
          platform: "tiktok",
          state: "ok",
          source: "api",
          lastUpdated: "2026-03-14T09:00:00.000Z",
        },
      },
    });
    const report = await runCollect(FULL_ENV, {
      now: NOW,
      store,
      log: () => {},
      collectors: stubCollectors({
        tiktok: async () => {
          throw new Error("TikTok caído");
        },
      }),
    });

    expect(report.platform.tiktok).toEqual({
      state: "error",
      daysWritten: 0,
      error: "TikTok caído",
    });
    expect(report.platform.instagram).toEqual({ state: "ok", daysWritten: 1 });
    expect(report.platform.facebook).toEqual({ state: "ok", daysWritten: 1 });
    expect(report.platform.youtube).toEqual({ state: "ok", daysWritten: 1 });
    const statuses = (store.args.setPlatformStatus ?? []) as Array<{
      platform: PlatformId;
      state: string;
      lastUpdated: string | null;
      message: string | null;
    }>;
    const tiktokStatus = statuses.find((status) => status.platform === "tiktok");
    expect(tiktokStatus?.state).toBe("error");
    expect(tiktokStatus?.lastUpdated).toBe("2026-03-14T09:00:00.000Z");
    expect(tiktokStatus?.message).toBe("TikTok caído");
  });

  test("re-fetch window is computed per platform from the last stored day", async () => {
    const windows = buildCollectWindows(TODAY);
    const dataset: PlatformDailyData[] = [
      {
        platform: "instagram",
        days: [
          {
            platform: "instagram",
            day: addDays(TODAY, -1),
            followers: 100,
            views: null,
            reach: null,
            posts: 0,
            extras: {},
          },
        ],
      },
      {
        platform: "facebook",
        days: [
          {
            platform: "facebook",
            day: "2026-03-11",
            followers: 500,
            views: null,
            reach: null,
            posts: 0,
            extras: {},
          },
          {
            platform: "facebook",
            day: TODAY,
            followers: 503,
            views: null,
            reach: null,
            posts: 0,
            extras: {},
          },
        ],
      },
      { platform: "youtube", days: [] },
    ];
    const store = createSpyStore({ dataset });
    const seen = new Map<string, PlatformCollectContext>();
    const capture = (platform: CollectPlatformId): PlatformCollector =>
      async (_env, ctx) => {
        seen.set(platform, ctx);
        return stubCollection(platform, [TODAY]);
      };

    await runCollect(FULL_ENV, {
      now: NOW,
      store,
      log: () => {},
      collectors: stubCollectors({
        instagram: capture("instagram"),
        facebook: capture("facebook"),
        youtube: capture("youtube"),
      }),
    });

    expect(seen.get("instagram")?.since).toBe("2026-03-12");
    expect(seen.get("facebook")?.since).toBe("2026-03-13");
    // YouTube has no stored days yet -> 90-day backfill.
    expect(seen.get("youtube")?.since).toBe("2025-12-16");
    expect(seen.get("instagram")?.windows).toEqual(windows);
    expect(seen.get("facebook")?.followersBaseline).toEqual({
      day: "2026-03-11",
      followers: 500,
    });
    expect(seen.get("instagram")?.followersBaseline).toBeNull();
  });

  test("writes through the store in order and returns the report shape", async () => {
    const store = createSpyStore();
    const report = await runCollect(FULL_ENV, {
      now: NOW,
      store,
      log: () => {},
      collectors: stubCollectors({
        instagram: async () => stubCollection("instagram", [TODAY, addDays(TODAY, -1)]),
      }),
    });

    expect(report).toEqual({
      platform: {
        instagram: { state: "ok", daysWritten: 2 },
        facebook: { state: "ok", daysWritten: 1 },
        youtube: { state: "ok", daysWritten: 1 },
        tiktok: { state: "ok", daysWritten: 1 },
      },
    });

    const writeCalls = store.calls.filter((call) => call !== "getDatasetForDays" && call !== "getPlatformStatuses");
    expect(store.calls[0]).toBe("getDatasetForDays");
    expect(store.calls[1]).toBe("getPlatformStatuses");
    const perPlatform = [
      "upsertDaily",
      "upsertPeriodReach",
      "upsertPeriodExtras",
      "upsertPosts",
      "upsertDemographics",
      "setPlatformStatus",
    ];
    expect(writeCalls).toEqual([...perPlatform, ...perPlatform, ...perPlatform, ...perPlatform]);

    const statuses = (store.args.setPlatformStatus ?? []) as Array<{
      platform: PlatformId;
      state: string;
      source: string;
      lastUpdated: string | null;
      message: string | null;
    }>;
    for (const platform of ["instagram", "facebook", "youtube", "tiktok"] as const) {
      const status = statuses.find((entry) => entry.platform === platform);
      expect(status).toEqual({
        platform,
        state: "ok",
        source: "api",
        lastUpdated: NOW.toISOString(),
        message: "nota de prueba",
      });
    }
  });

  test("leaves a manual TikTok import active while the API is disconnected", async () => {
    const store = createSpyStore({ statuses: { tiktok: {
      platform: "tiktok", state: "ok", source: "manual", lastUpdated: NOW.toISOString(),
    } } });
    const report = await runCollect({}, { now: NOW, store, log: () => {} });
    expect(report.platform.tiktok).toEqual({ state: "ok", daysWritten: 0 });
    expect((store.args.setPlatformStatus ?? []).every((row) =>
      (row as { platform: string }).platform !== "tiktok")).toBe(true);
  });

  test("platforms with missing env vars are skipped and marked not-connected", async () => {
    const store = createSpyStore();
    let collectorCalls = 0;
    const counting: PlatformCollector = async () => {
      collectorCalls += 1;
      return stubCollection("instagram", [TODAY]);
    };
    const report = await runCollect(
      {},
      {
        now: NOW,
        store,
        log: () => {},
        collectors: stubCollectors({
          instagram: counting,
          facebook: counting,
          youtube: counting,
          tiktok: counting,
        }),
      },
    );
    expect(collectorCalls).toBe(0);
    expect(report.platform).toEqual({
      instagram: { state: "not-connected", daysWritten: 0 },
      facebook: { state: "not-connected", daysWritten: 0 },
      youtube: { state: "not-connected", daysWritten: 0 },
      tiktok: { state: "not-connected", daysWritten: 0 },
    });
    expect(store.args.upsertDaily).toBeUndefined();
    const statuses = (store.args.setPlatformStatus ?? []) as Array<{
      state: string;
      source: string;
      lastUpdated: string | null;
    }>;
    expect(statuses).toHaveLength(4);
    for (const status of statuses) {
      expect(status.state).toBe("not-connected");
      expect(status.source).toBe("none");
      expect(status.lastUpdated).toBeNull();
    }
  });

  test("a store write failure is isolated per platform", async () => {
    const store = createSpyStore({
      failures: { upsertPosts: new Error("postgres caído") },
    });
    const report = await runCollect(FULL_ENV, {
      now: NOW,
      store,
      log: () => {},
      collectors: stubCollectors(),
    });
    expect(report.platform.instagram).toEqual({
      state: "error",
      daysWritten: 1,
      error: "postgres caído",
    });
    expect(report.platform.facebook.state).toBe("error");
    expect(report.platform.youtube.state).toBe("error");
    expect(report.platform.tiktok.state).toBe("error");
  });

  test("throws when Supabase is not configured and no store is injected", async () => {
    await expect(runCollect({}, { now: NOW, log: () => {} })).rejects.toThrow(
      /Supabase no está configurado/,
    );
  });

  test("youtube end-to-end: 90-day backfill, lagging days stored as null and status notes persisted", async () => {
    const store = createSpyStore();
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const table = (columns: string[], rows: unknown[][]) => ({
      columnHeaders: columns.map((name) => ({ name })),
      rows,
    });
    const analyticsCalls: string[] = [];
    const fetchImpl: FetchLike = async (input) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (url.hostname === "oauth2.googleapis.com") {
        return json({ access_token: "token", expires_in: 3600 });
      }
      if (url.pathname === "/youtube/v3/channels") {
        return json({
          items: [
            {
              id: "channel",
              statistics: { subscriberCount: "1230" },
              contentDetails: { relatedPlaylists: { uploads: "UU1" } },
            },
          ],
        });
      }
      if (url.pathname === "/youtube/v3/playlistItems") {
        return json({
          items: [
            {
              contentDetails: {
                videoId: "v1",
                videoPublishedAt: "2026-03-14T10:00:00Z",
              },
            },
          ],
        });
      }
      if (url.pathname === "/youtube/v3/videos") {
        return json({
          items: [
            {
              id: "v1",
              snippet: { title: "Short", publishedAt: "2026-03-14T10:00:00Z" },
              statistics: { viewCount: "100", likeCount: "5", commentCount: "1" },
              contentDetails: { duration: "PT45S" },
            },
          ],
        });
      }
      const dimensions = url.searchParams.get("dimensions");
      const metrics = url.searchParams.get("metrics") ?? "";
      analyticsCalls.push(
        `${dimensions ?? "window"}|${url.searchParams.get("startDate")}`,
      );
      if (dimensions === "day,creatorContentType") {
        return json(
          table(
            ["day", "creatorContentType", "views", "estimatedMinutesWatched"],
            [["2026-03-13", "shorts", 40, 20]],
          ),
        );
      }
      if (dimensions === "day") {
        return json(
          table(
            [
              "day",
              "views",
              "estimatedMinutesWatched",
              "averageViewDuration",
              "averageViewPercentage",
              "likes",
              "comments",
              "subscribersGained",
              "subscribersLost",
            ],
            [["2026-03-13", 60, 120, 40, 35, 10, 2, 3, 1]],
          ),
        );
      }
      if (dimensions === "creatorContentType") {
        return json(
          table(
            ["creatorContentType", "views", "estimatedMinutesWatched"],
            [["shorts", 300, 180]],
          ),
        );
      }
      if (dimensions === "ageGroup") {
        return json(
          table(["ageGroup", "viewerPercentage"], [["age65-", 10]]),
        );
      }
      if (dimensions === "gender") {
        return json(table(["gender", "viewerPercentage"], [["male", 90]]));
      }
      if (dimensions === null && metrics.includes("averageViewDuration")) {
        return json(
          table(
            [
              "views",
              "estimatedMinutesWatched",
              "averageViewDuration",
              "averageViewPercentage",
              "likes",
              "comments",
            ],
            [[1000, 600, 48, 39, 80, 12]],
          ),
        );
      }
      return json(table([], []));
    };

    const report = await runCollect(FULL_ENV, {
      now: NOW,
      store,
      fetchImpl,
      sleep: async () => {},
      log: () => {},
      collectors: {
        instagram: async () => stubCollection("instagram", [TODAY]),
        facebook: async () => stubCollection("facebook", [TODAY]),
        tiktok: async () => stubCollection("tiktok", [TODAY]),
      },
    });

    expect(report.platform.youtube.state).toBe("ok");
    // 90-day backfill: since = today - 89, one row per day.
    expect(analyticsCalls).toContain("day|2025-12-16");
    const dailyCalls = (store.args.upsertDaily ?? []) as Array<
      Array<{
        platform: string;
        day: string;
        followers: number | null;
        views: number | null;
        posts: number | null;
        extras: Record<string, number | null>;
      }>
    >;
    const youtubeDaily = dailyCalls
      .flat()
      .filter((row) => row.platform === "youtube");
    expect(youtubeDaily).toHaveLength(90);
    expect(youtubeDaily[0].day).toBe("2025-12-16");
    const withData = youtubeDaily.find((row) => row.day === "2026-03-13");
    expect(withData?.views).toBe(60);
    expect(withData?.extras.watchHours).toBe(2);
    expect(withData?.extras.shortsViews).toBe(40);
    expect(withData?.extras.longViews).toBeNull();
    // Lagging days (no Analytics row) stay null, never 0.
    const lagDay = youtubeDaily.find((row) => row.day === "2026-03-15");
    expect(lagDay?.views).toBeNull();
    expect(lagDay?.extras.watchHours).toBeNull();
    expect(lagDay?.followers).toBe(1230);

    const extrasCalls = (store.args.upsertPeriodExtras ?? []) as Array<
      Array<{
        platform: string;
        fromDate: string;
        extras: Record<string, number | null>;
      }>
    >;
    const youtubeExtras = extrasCalls
      .flat()
      .filter((row) => row.platform === "youtube");
    expect(youtubeExtras).toHaveLength(3);
    expect(youtubeExtras[0].extras).toMatchObject({
      watchHours: 10,
      shortsViews: 300,
      longViews: null,
      longWatchHours: null,
      impressions: null,
      thumbnailCtr: null,
    });

    const demographicsCalls = (store.args.upsertDemographics ?? []) as Array<
      Array<{ platform: string; kind: string; label: string; share: number }>
    >;
    const youtubeDemographics = demographicsCalls
      .flat()
      .filter((row) => row.platform === "youtube");
    expect(youtubeDemographics).toContainEqual({
      platform: "youtube",
      kind: "age",
      label: "65+",
      share: 0.1,
    });
    expect(youtubeDemographics).toContainEqual({
      platform: "youtube",
      kind: "gender",
      label: "Hombres",
      share: 0.9,
    });
    expect(youtubeDemographics.some((row) => row.kind === "country")).toBe(
      false,
    );

    const postsCalls = (store.args.upsertPosts ?? []) as Array<
      Array<{ platform: string; postId: string; type: string }>
    >;
    const youtubePosts = postsCalls
      .flat()
      .filter((row) => row.platform === "youtube");
    expect(youtubePosts).toHaveLength(1);
    expect(youtubePosts[0]).toMatchObject({ postId: "v1", type: "short" });

    const statuses = (store.args.setPlatformStatus ?? []) as Array<{
      platform: string;
      state: string;
      message: string | null;
    }>;
    const youtubeStatus = statuses.find((s) => s.platform === "youtube");
    expect(youtubeStatus?.state).toBe("ok");
    expect(youtubeStatus?.message).toContain(
      "impressions: pendiente (informes masivos)",
    );
    expect(youtubeStatus?.message).toContain("demografía por país");
  });
});

// ---------------------------------------------------------------------------
// Cron route tests
// ---------------------------------------------------------------------------

const OK_REPORT = {
  platform: {
    instagram: { state: "ok", daysWritten: 3 },
    facebook: { state: "ok", daysWritten: 2 },
    youtube: { state: "ok", daysWritten: 4 },
  },
} as const;

function cronRequest(
  options: {
    secret?: string | null;
    querySecret?: string;
    method?: string;
  } = {},
): Request {
  const method = options.method ?? "POST";
  const url = new URL("https://www.kncelados.com/api/cron/analytics");
  if (options.querySecret) url.searchParams.set("secret", options.querySecret);
  const headers: Record<string, string> = {};
  if (options.secret !== null && options.secret !== undefined) {
    headers.Authorization = `Bearer ${options.secret}`;
  }
  return new Request(url, { method, headers });
}

describe("cron analytics route", () => {
  test("returns 503 when CRON_SECRET is missing or empty", async () => {
    let calls = 0;
    for (const env of [{}, { CRON_SECRET: "   " }]) {
      const handlers = createCronHandlers({
        env,
        runCollectImpl: async () => {
          calls += 1;
          return OK_REPORT as never;
        },
      });
      const response = await handlers.handleRequest(
        cronRequest({ secret: "anything" }),
      );
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = (await response.json()) as { error: string };
      expect(body.error).toMatch(/CRON_SECRET/);
    }
    expect(calls).toBe(0);
  });

  test("returns 401 for a wrong or missing secret", async () => {
    let calls = 0;
    const handlers = createCronHandlers({
      env: { CRON_SECRET: "s3cr3t" },
      runCollectImpl: async () => {
        calls += 1;
        return OK_REPORT as never;
      },
    });
    for (const request of [
      cronRequest({ secret: "wrong" }),
      cronRequest({ secret: null }),
      cronRequest({ secret: null, querySecret: "wrong" }),
    ]) {
      const response = await handlers.handleRequest(request);
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(calls).toBe(0);
  });

  test("returns 200 with the CollectReport for POST Bearer and GET ?secret=", async () => {
    const received: Array<{ env: Record<string, unknown>; now: Date }> = [];
    const handlers = createCronHandlers({
      env: { CRON_SECRET: "s3cr3t", SUPABASE_URL: "https://x.supabase.co" },
      now: () => NOW,
      runCollectImpl: async (env, opts) => {
        received.push({ env, now: opts.now });
        return OK_REPORT as never;
      },
    });

    const postResponse = await handlers.handleRequest(
      cronRequest({ secret: "s3cr3t" }),
    );
    expect(postResponse.status).toBe(200);
    expect(postResponse.headers.get("cache-control")).toBe("no-store");
    expect(await postResponse.json()).toEqual(OK_REPORT);

    const getResponse = await handlers.handleRequest(
      cronRequest({ method: "GET", secret: null, querySecret: "s3cr3t" }),
    );
    expect(getResponse.status).toBe(200);
    expect(await getResponse.json()).toEqual(OK_REPORT);

    expect(received).toHaveLength(2);
    expect(received[0].env).toMatchObject({
      CRON_SECRET: "s3cr3t",
      SUPABASE_URL: "https://x.supabase.co",
    });
    expect(received[0].now.toISOString()).toBe(NOW.toISOString());
  });

  test("returns 409 while a run is already in progress", async () => {
    let release: (() => void) | null = null;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let runCount = 0;
    const handlers = createCronHandlers({
      env: { CRON_SECRET: "s3cr3t" },
      runCollectImpl: async () => {
        runCount += 1;
        await pending;
        return OK_REPORT as never;
      },
    });

    const first = handlers.handleRequest(cronRequest({ secret: "s3cr3t" }));
    // Let the handler reach the awaited collector.
    await Promise.resolve();
    await Promise.resolve();

    const concurrent = await handlers.handleRequest(
      cronRequest({ secret: "s3cr3t" }),
    );
    expect(concurrent.status).toBe(409);
    expect(concurrent.headers.get("cache-control")).toBe("no-store");
    expect(await concurrent.json()).toEqual({ error: "Colecta ya en curso." });

    release?.();
    const firstResponse = await first;
    expect(firstResponse.status).toBe(200);
    expect(runCount).toBe(1);

    const after = await handlers.handleRequest(
      cronRequest({ secret: "s3cr3t" }),
    );
    expect(after.status).toBe(200);
    expect(runCount).toBe(2);
  });

  test("returns 500 with detail on thrown errors and per-platform errors", async () => {
    const failing = createCronHandlers({
      env: { CRON_SECRET: "s3cr3t" },
      runCollectImpl: async () => {
        throw new Error("Supabase caído");
      },
    });
    const thrown = await failing.handleRequest(
      cronRequest({ secret: "s3cr3t" }),
    );
    expect(thrown.status).toBe(500);
    expect(thrown.headers.get("cache-control")).toBe("no-store");
    expect(await thrown.json()).toEqual({
      error: "Error en la colecta.",
      detail: "Supabase caído",
    });

    const partialReport = {
      platform: {
        instagram: { state: "error", daysWritten: 0, error: "token caducado" },
        facebook: { state: "ok", daysWritten: 1 },
        youtube: { state: "ok", daysWritten: 2 },
      },
    };
    const partial = createCronHandlers({
      env: { CRON_SECRET: "s3cr3t" },
      runCollectImpl: async () => partialReport as never,
    });
    const partialResponse = await partial.handleRequest(
      cronRequest({ secret: "s3cr3t" }),
    );
    expect(partialResponse.status).toBe(500);
    expect(await partialResponse.json()).toEqual({
      error: "Colecta completada con errores.",
      platform: partialReport.platform,
    });
  });
});
