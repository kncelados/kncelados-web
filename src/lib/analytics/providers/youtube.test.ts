import { beforeEach, describe, expect, test } from "bun:test";
import { addDays } from "../period";
import type { FetchLike, PlatformCollectContext } from "./types";
import { buildCollectWindows } from "./types";
import {
  bucketTotalsByDay,
  collectYoutube,
  mapYoutubeAgeLabel,
  mapYoutubeGenderLabel,
  parseAnalyticsResponse,
  parseIso8601Duration,
  resetYoutubeTokenCache,
  YOUTUBE_COUNTRY_UNAVAILABLE_MESSAGE,
  YOUTUBE_IMPRESSIONS_DEFERRED_MESSAGE,
  YOUTUBE_UPLOADS_MAX_PAGES,
  youtubeContentBucket,
  youtubeTypeFromDuration,
} from "./youtube";

const TODAY = "2026-03-15";
const CHANNEL_ID = "UC1234567890";
const UPLOADS_PLAYLIST = "UU1234567890";
const YT_ENV = {
  GOOGLE_REFRESH_TOKEN: "refresh-token-value",
  GOOGLE_CLIENT_ID: "client-id-value",
  GOOGLE_CLIENT_SECRET: "client-secret-value",
  YT_CHANNEL_ID: CHANNEL_ID,
};

interface RecordedCall {
  url: URL;
  init: RequestInit | undefined;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeRouter(
  handler: (url: URL, init: RequestInit | undefined, index: number) => Response,
): { fetchImpl: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const url = new URL(raw);
    calls.push({ url, init });
    return handler(url, init, calls.length);
  };
  return { fetchImpl, calls };
}

function makeCtx(
  fetchImpl: FetchLike,
  overrides: Partial<PlatformCollectContext> = {},
): PlatformCollectContext {
  return {
    today: TODAY,
    since: addDays(TODAY, -3),
    windows: buildCollectWindows(TODAY),
    followersBaseline: null,
    fetchImpl,
    sleep: async () => {},
    timeoutMs: 1_000,
    log: () => {},
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Real-API-shaped fixtures (probed 2026-12-15)
// ---------------------------------------------------------------------------

const ANALYTICS_DAILY = {
  columnHeaders: [
    { name: "day" },
    { name: "views" },
    { name: "estimatedMinutesWatched" },
    { name: "averageViewDuration" },
    { name: "averageViewPercentage" },
    { name: "likes" },
    { name: "comments" },
    { name: "subscribersGained" },
    { name: "subscribersLost" },
  ],
  // Analytics lags: 2026-03-14 and 2026-03-15 have no rows yet.
  rows: [
    ["2026-03-12", 100, 120, 40, 35, 10, 2, 5, 1],
    ["2026-03-13", 200, 300, 50, 40, 20, 3, 4, 2],
  ],
};

// `dimensions=day,creatorContentType`: verified values are `shorts` and
// `videoOnDemand` (plus `liveStream` on channels that stream).
const ANALYTICS_SPLIT_DAILY = {
  rows: [
    // Only a shorts row on 03-12 -> longViews stays null (never 0).
    ["2026-03-12", "shorts", 100, 120],
    ["2026-03-13", "shorts", 80, 50],
    ["2026-03-13", "videoOnDemand", 100, 200],
    ["2026-03-13", "liveStream", 20, 50],
  ],
};

const WINDOW_TOTALS_ROW = [1000, 600, 48, 39, 80, 12];
const WINDOW_SPLIT_ROWS = [
  ["shorts", 300, 180],
  ["videoOnDemand", 700, 420],
];

const AGE_ROWS = [
  ["age13-17", 5.2],
  ["age18-24", 9.5],
  ["age25-34", 31.8],
  ["age35-44", 28.4],
  ["age45-54", 18],
  ["age55-64", 5.4],
  ["age65-", 1.7],
];
const GENDER_ROWS = [
  ["female", 7.7],
  ["male", 91.9],
  ["genderUserSpecified", 0.4],
];

interface UploadPageFixture {
  items: Array<{ id: string; publishedAt: string }>;
  nextPageToken?: string;
}

interface Fixture {
  subscriberCount?: string;
  uploadsPlaylist?: string | null;
  uploadPages?: Record<string, UploadPageFixture>;
  videosById?: Record<string, Record<string, unknown>>;
  fallbackVideo?: (id: string) => Record<string, unknown>;
  daily?: { columnHeaders: Array<{ name: string }>; rows: unknown[][] };
  splitDaily?: { rows: unknown[][] };
  windowTotalsRow?: unknown[] | null;
  windowSplitRows?: unknown[][];
  ageRows?: unknown[][];
  genderRows?: unknown[][];
}

const DEFAULT_VIDEOS: Record<string, Record<string, unknown>> = {
  "v-short": {
    id: "v-short",
    snippet: {
      title: "Short 1",
      publishedAt: "2026-03-14T10:00:00Z",
      thumbnails: { medium: { url: "https://i.ytimg.com/short.jpg" } },
    },
    statistics: { viewCount: "1000", likeCount: "100", commentCount: "10" },
    // 3 minutes is still a Short (YouTube Shorts limit is 180 s).
    contentDetails: { duration: "PT3M" },
  },
  "v-episode": {
    id: "v-episode",
    snippet: {
      title: "Episodio",
      publishedAt: "2026-03-13T10:00:00Z",
      thumbnails: { high: { url: "https://i.ytimg.com/long.jpg" } },
    },
    statistics: { viewCount: "5000", likeCount: "200", commentCount: "50" },
    contentDetails: { duration: "PT1H2M3S" },
  },
  "v-old": {
    id: "v-old",
    snippet: { title: "Antiguo", publishedAt: "2025-01-01T10:00:00Z" },
    statistics: { viewCount: "10" },
    contentDetails: { duration: "PT2M" },
  },
};

const DEFAULT_UPLOAD_PAGES: Record<string, UploadPageFixture> = {
  "": {
    items: [
      { id: "v-short", publishedAt: "2026-03-14T10:00:00Z" },
      { id: "v-episode", publishedAt: "2026-03-13T10:00:00Z" },
    ],
    nextPageToken: "page-2",
  },
  "page-2": {
    // Older than the 90-day post window: pagination must stop here.
    items: [{ id: "v-old", publishedAt: "2025-01-01T10:00:00Z" }],
  },
};

function analyticsResponse(columns: string[], rows: unknown[][]): unknown {
  return {
    columnHeaders: columns.map((name) => ({ name })),
    rows,
  };
}

function createHandler(fixture: Fixture = {}) {
  const videosById = fixture.videosById ?? DEFAULT_VIDEOS;
  const uploadPages = fixture.uploadPages ?? DEFAULT_UPLOAD_PAGES;
  return (url: URL, init: RequestInit | undefined): Response => {
    if (url.hostname === "oauth2.googleapis.com") {
      expect(init?.method).toBe("POST");
      return jsonResponse({
        access_token: "access-token-123",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "www.googleapis.com") {
      if (url.pathname === "/youtube/v3/channels") {
        return jsonResponse({
          items: [
            {
              id: CHANNEL_ID,
              statistics: {
                subscriberCount: fixture.subscriberCount ?? "1230",
              },
              contentDetails: {
                relatedPlaylists: {
                  uploads:
                    fixture.uploadsPlaylist === undefined
                      ? UPLOADS_PLAYLIST
                      : fixture.uploadsPlaylist,
                },
              },
            },
          ],
        });
      }
      if (url.pathname === "/youtube/v3/playlistItems") {
        const token = url.searchParams.get("pageToken") ?? "";
        const page = uploadPages[token];
        if (!page) throw new Error(`Unexpected playlist page token: ${token}`);
        return jsonResponse({
          items: page.items.map((item) => ({
            contentDetails: {
              videoId: item.id,
              videoPublishedAt: item.publishedAt,
            },
            snippet: {
              resourceId: { videoId: item.id },
              publishedAt: item.publishedAt,
            },
          })),
          nextPageToken: page.nextPageToken,
        });
      }
      if (url.pathname === "/youtube/v3/videos") {
        const ids = (url.searchParams.get("id") ?? "").split(",");
        const items = ids
          .map((id) => videosById[id] ?? fixture.fallbackVideo?.(id))
          .filter((item): item is Record<string, unknown> => Boolean(item));
        return jsonResponse({ items });
      }
      throw new Error(`Unexpected Data API URL: ${url}`);
    }
    if (url.hostname === "youtubeanalytics.googleapis.com") {
      const dimensions = url.searchParams.get("dimensions");
      if (url.searchParams.get("filters") !== null) {
        // The real API rejects the filters form with HTTP 400.
        return jsonResponse(
          {
            error: {
              code: 400,
              message:
                "Invalid value (SHORTS) given in field parameters.filters.",
            },
          },
          400,
        );
      }
      if (dimensions === "day,creatorContentType") {
        return jsonResponse(
          analyticsResponse(
            ["day", "creatorContentType", "views", "estimatedMinutesWatched"],
            (fixture.splitDaily ?? ANALYTICS_SPLIT_DAILY).rows,
          ),
        );
      }
      if (dimensions === "day") {
        const daily = fixture.daily ?? ANALYTICS_DAILY;
        return jsonResponse({
          columnHeaders: daily.columnHeaders,
          rows: daily.rows,
        });
      }
      if (dimensions === "creatorContentType") {
        return jsonResponse(
          analyticsResponse(
            ["creatorContentType", "views", "estimatedMinutesWatched"],
            fixture.windowSplitRows ?? WINDOW_SPLIT_ROWS,
          ),
        );
      }
      if (dimensions === "ageGroup") {
        return jsonResponse(
          analyticsResponse(
            ["ageGroup", "viewerPercentage"],
            fixture.ageRows ?? AGE_ROWS,
          ),
        );
      }
      if (dimensions === "gender") {
        return jsonResponse(
          analyticsResponse(
            ["gender", "viewerPercentage"],
            fixture.genderRows ?? GENDER_ROWS,
          ),
        );
      }
      if (dimensions === "country") {
        // The real API answers 400 "The query is not supported".
        return jsonResponse(
          {
            error: {
              code: 400,
              message: "The query is not supported.",
            },
          },
          400,
        );
      }
      if (dimensions === null) {
        const row = fixture.windowTotalsRow ?? WINDOW_TOTALS_ROW;
        if (row === null) return jsonResponse({ columnHeaders: [], rows: [] });
        return jsonResponse(
          analyticsResponse(
            [
              "views",
              "estimatedMinutesWatched",
              "averageViewDuration",
              "averageViewPercentage",
              "likes",
              "comments",
            ],
            [row],
          ),
        );
      }
      throw new Error(`Unexpected Analytics dimensions: ${dimensions}`);
    }
    throw new Error(`Unexpected YouTube URL: ${url}`);
  };
}

function makeYoutubeRouter(fixture: Fixture = {}) {
  const handler = createHandler(fixture);
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const url = new URL(raw);
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

beforeEach(() => {
  resetYoutubeTokenCache();
});

describe("youtube provider", () => {
  test("refreshes the token with the expected call shape and caches it", async () => {
    let tokenCalls = 0;
    const inner = createHandler();
    const router = makeRouter((url, init) => {
      if (url.hostname === "oauth2.googleapis.com") tokenCalls += 1;
      return inner(url, init);
    });
    const ctx = makeCtx(router.fetchImpl);
    await collectYoutube(YT_ENV, ctx);
    await collectYoutube(YT_ENV, ctx);

    expect(tokenCalls).toBe(1);
    const tokenCall = router.calls.find(
      (call) => call.url.hostname === "oauth2.googleapis.com",
    );
    expect(tokenCall?.url.toString()).toBe("https://oauth2.googleapis.com/token");
    expect(tokenCall?.init?.method).toBe("POST");
    const headers = tokenCall?.init?.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/x-www-form-urlencoded");
    const body = new URLSearchParams(String(tokenCall?.init?.body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("refresh-token-value");
    expect(body.get("client_id")).toBe("client-id-value");
    expect(body.get("client_secret")).toBe("client-secret-value");

    const apiCalls = router.calls.filter(
      (call) => call.url.hostname !== "oauth2.googleapis.com",
    );
    expect(apiCalls.length).toBeGreaterThan(0);
    for (const call of apiCalls) {
      const apiHeaders = call.init?.headers as Record<string, string>;
      expect(apiHeaders.Authorization).toBe("Bearer access-token-123");
    }
  });

  test("reads the channel snapshot and uploads playlist in one Data API call", async () => {
    const router = makeYoutubeRouter();
    await collectYoutube(YT_ENV, makeCtx(router.fetchImpl));

    const channelCalls = router.calls.filter(
      (call) => call.url.pathname === "/youtube/v3/channels",
    );
    expect(channelCalls).toHaveLength(1);
    expect(channelCalls[0]?.url.searchParams.get("id")).toBe(CHANNEL_ID);
    expect(channelCalls[0]?.url.searchParams.get("part")).toBe(
      "contentDetails,statistics",
    );
  });

  test("splits Shorts from long-form with the creatorContentType dimension, never filters", async () => {
    const router = makeYoutubeRouter();
    const collection = await collectYoutube(YT_ENV, makeCtx(router.fetchImpl));

    const analyticsCalls = router.calls.filter(
      (call) => call.url.hostname === "youtubeanalytics.googleapis.com",
    );
    // No request ever uses the rejected `filters` form.
    for (const call of analyticsCalls) {
      expect(call.url.searchParams.get("filters")).toBeNull();
    }

    const dailySplit = analyticsCalls.filter(
      (call) =>
        call.url.searchParams.get("dimensions") === "day,creatorContentType",
    );
    expect(dailySplit).toHaveLength(1);
    expect(dailySplit[0]?.url.searchParams.get("metrics")).toBe(
      "views,estimatedMinutesWatched",
    );
    expect(dailySplit[0]?.url.searchParams.get("startDate")).toBe("2026-03-12");
    expect(dailySplit[0]?.url.searchParams.get("endDate")).toBe(TODAY);

    const day12 = collection.daily.find((row) => row.day === "2026-03-12");
    const day13 = collection.daily.find((row) => row.day === "2026-03-13");
    // 03-12 only has a shorts row -> long stays null (never 0).
    expect(day12?.extras.shortsViews).toBe(100);
    expect(day12?.extras.shortsWatchHours).toBeCloseTo(120 / 60, 6);
    expect(day12?.extras.longViews).toBeNull();
    expect(day12?.extras.longWatchHours).toBeNull();
    // 03-13: videoOnDemand + liveStream are both counted as long-form.
    expect(day13?.extras.shortsViews).toBe(80);
    expect(day13?.extras.shortsWatchHours).toBeCloseTo(50 / 60, 6);
    expect(day13?.extras.longViews).toBe(120);
    expect(day13?.extras.longWatchHours).toBeCloseTo(250 / 60, 6);
  });

  test("keeps lagging days null and derives subscribers backwards from the snapshot", async () => {
    const router = makeYoutubeRouter();
    const collection = await collectYoutube(YT_ENV, makeCtx(router.fetchImpl));

    // A row for every day of the requested range (2026-03-12 .. today).
    expect(collection.daily.map((row) => row.day)).toEqual([
      "2026-03-12",
      "2026-03-13",
      "2026-03-14",
      "2026-03-15",
    ]);

    const day12 = collection.daily[0];
    expect(day12.platform).toBe("youtube");
    expect(day12.views).toBe(100);
    expect(day12.followers).toBe(1228);
    expect(day12.reach).toBeNull();
    expect(day12.extras.likes).toBe(10);
    expect(day12.extras.comments).toBe(2);
    expect(day12.extras.avgViewDuration).toBe(40);
    expect(day12.extras.audienceRetention).toBe(35);
    expect(day12.extras.watchHours).toBe(2);
    expect(day12.extras.subscribersGained).toBe(5);
    expect(day12.extras.subscribersLost).toBe(1);

    // Lagging days (no Analytics row): metrics null, never 0; followers carry
    // the last known total from the snapshot walk.
    for (const lagDay of collection.daily.slice(2)) {
      expect(lagDay.views).toBeNull();
      expect(lagDay.extras.likes).toBeNull();
      expect(lagDay.extras.comments).toBeNull();
      expect(lagDay.extras.watchHours).toBeNull();
      expect(lagDay.extras.shortsViews).toBeNull();
      expect(lagDay.extras.longViews).toBeNull();
      expect(lagDay.followers).toBe(1230);
    }
    // Snapshot 1230 today; 03-13 net (+4 -2) -> 03-12 = 1228.
    expect(collection.daily[1].followers).toBe(1230);
    expect(collection.daily[3].followers).toBe(1230);

    // Posts are counted on the days they were published, lag included.
    expect(collection.daily[2].posts).toBe(1);
    expect(collection.daily[1].posts).toBe(1);
    expect(collection.daily[0].posts).toBe(0);
  });

  test("stores exact-window period extras and defers impressions", async () => {
    const router = makeYoutubeRouter();
    const collection = await collectYoutube(YT_ENV, makeCtx(router.fetchImpl));

    expect(collection.periodReach).toHaveLength(3);
    expect(collection.periodReach.every((row) => row.reach === null)).toBe(true);
    expect(collection.periodExtras).toHaveLength(3);
    const week = collection.periodExtras[0];
    expect(week.fromDate).toBe("2026-03-09");
    expect(week.toDate).toBe(TODAY);
    expect(week.extras).toMatchObject({
      watchHours: 10,
      avgViewDuration: 48,
      audienceRetention: 39,
      likes: 80,
      comments: 12,
      shortsViews: 300,
      longViews: 700,
      shortsWatchHours: 3,
      longWatchHours: 7,
      impressions: null,
      thumbnailCtr: null,
    });
    expect(collection.notes).toContain(YOUTUBE_IMPRESSIONS_DEFERRED_MESSAGE);
    expect(YOUTUBE_IMPRESSIONS_DEFERRED_MESSAGE).toBe(
      "impressions: pendiente (informes masivos)",
    );

    // Exact-window queries for 7/30/90 days: one totals query (no dimensions)
    // and one creatorContentType split query per window.
    const analyticsUrls = router.calls
      .map((call) => call.url)
      .filter((url) => url.hostname === "youtubeanalytics.googleapis.com");
    const totalsQueries = analyticsUrls.filter(
      (url) =>
        url.searchParams.get("dimensions") === null &&
        url.searchParams.get("metrics")?.includes("averageViewDuration"),
    );
    const splitQueries = analyticsUrls.filter(
      (url) => url.searchParams.get("dimensions") === "creatorContentType",
    );
    for (const queries of [totalsQueries, splitQueries]) {
      const starts = queries.map((url) => url.searchParams.get("startDate"));
      expect(starts).toContain("2026-03-09");
      expect(starts).toContain("2026-02-14");
      expect(starts).toContain("2025-12-16");
      for (const url of queries) {
        expect(url.searchParams.get("endDate")).toBe(TODAY);
      }
    }
    for (const url of splitQueries) {
      expect(url.searchParams.get("metrics")).toBe(
        "views,estimatedMinutesWatched",
      );
    }
  });

  test("maps demographics to Spanish labels and skips country with a status note", async () => {
    const router = makeYoutubeRouter();
    const collection = await collectYoutube(YT_ENV, makeCtx(router.fetchImpl));

    expect(collection.demographics).toContainEqual({
      platform: "youtube",
      kind: "age",
      label: "18-24",
      share: 0.095,
    });
    expect(collection.demographics).toContainEqual({
      platform: "youtube",
      kind: "age",
      label: "65+",
      share: 0.017,
    });
    expect(collection.demographics).toContainEqual({
      platform: "youtube",
      kind: "gender",
      label: "Hombres",
      share: 0.919,
    });
    expect(collection.demographics).toContainEqual({
      platform: "youtube",
      kind: "gender",
      label: "Mujeres",
      share: 0.077,
    });
    expect(collection.demographics).toContainEqual({
      platform: "youtube",
      kind: "gender",
      label: "Sin especificar",
      share: 0.004,
    });
    // Every age label keeps its numeric range; the `age` prefix is gone.
    const ageLabels = collection.demographics
      .filter((row) => row.kind === "age")
      .map((row) => row.label);
    expect(ageLabels).toEqual([
      "13-17",
      "18-24",
      "25-34",
      "35-44",
      "45-54",
      "55-64",
      "65+",
    ]);

    // Country is never queried and no country rows are stored.
    expect(collection.demographics.some((row) => row.kind === "country")).toBe(
      false,
    );
    const demographicCalls = router.calls
      .map((call) => call.url)
      .filter(
        (url) =>
          url.hostname === "youtubeanalytics.googleapis.com" &&
          url.searchParams.get("metrics") === "viewerPercentage",
      );
    expect(
      demographicCalls.map((url) => url.searchParams.get("dimensions")).sort(),
    ).toEqual(["ageGroup", "gender"]);
    for (const url of demographicCalls) {
      expect(url.searchParams.get("startDate")).toBe("2026-02-14");
      expect(url.searchParams.get("endDate")).toBe(TODAY);
    }
    expect(collection.notes).toContain(YOUTUBE_COUNTRY_UNAVAILABLE_MESSAGE);
    expect(YOUTUBE_COUNTRY_UNAVAILABLE_MESSAGE).toContain(
      "demografía por país",
    );
  });

  test("paginates the uploads playlist and batches videos.list in groups of 50", async () => {
    const pages: Record<string, UploadPageFixture> = {};
    const allIds: string[] = [];
    for (let page = 0; page < 3; page += 1) {
      const count = page === 2 ? 20 : 50;
      const items = Array.from({ length: count }, (_, index) => {
        const id = `vid-${page}-${index}`;
        allIds.push(id);
        return { id, publishedAt: "2026-03-10T10:00:00Z" };
      });
      const nextPageToken = page < 2 ? `page-${page + 1}` : undefined;
      pages[page === 0 ? "" : `page-${page}`] = { items, nextPageToken };
    }
    const router = makeYoutubeRouter({
      uploadPages: pages,
      videosById: {},
      fallbackVideo: (id) => ({
        id,
        snippet: { title: id, publishedAt: "2026-03-10T10:00:00Z" },
        statistics: { viewCount: "5" },
        contentDetails: { duration: "PT1M" },
      }),
    });
    const collection = await collectYoutube(YT_ENV, makeCtx(router.fetchImpl));

    const playlistCalls = router.calls.filter(
      (call) => call.url.pathname === "/youtube/v3/playlistItems",
    );
    expect(playlistCalls).toHaveLength(3);
    expect(playlistCalls[0]?.url.searchParams.get("playlistId")).toBe(
      UPLOADS_PLAYLIST,
    );
    expect(playlistCalls[0]?.url.searchParams.get("maxResults")).toBe("50");
    expect(playlistCalls[0]?.url.searchParams.get("pageToken")).toBeNull();
    expect(playlistCalls[1]?.url.searchParams.get("pageToken")).toBe("page-1");
    expect(playlistCalls[2]?.url.searchParams.get("pageToken")).toBe("page-2");

    const videosCalls = router.calls.filter(
      (call) => call.url.pathname === "/youtube/v3/videos",
    );
    expect(videosCalls).toHaveLength(3);
    const batchSizes = videosCalls.map(
      (call) => (call.url.searchParams.get("id") ?? "").split(",").length,
    );
    expect(batchSizes).toEqual([50, 50, 20]);
    expect(videosCalls[0]?.url.searchParams.get("part")).toBe(
      "snippet,statistics,contentDetails",
    );
    expect(collection.posts).toHaveLength(120);
  });

  test("stops paging when an upload is older than the 90-day window and notes a page-cap truncation", async () => {
    // Default fixture: page 2 starts with a 2025 video -> pagination stops.
    const defaultRouter = makeYoutubeRouter();
    const defaultCollection = await collectYoutube(
      YT_ENV,
      makeCtx(defaultRouter.fetchImpl),
    );
    const playlistCalls = defaultRouter.calls.filter(
      (call) => call.url.pathname === "/youtube/v3/playlistItems",
    );
    expect(playlistCalls).toHaveLength(2);
    expect(defaultCollection.posts.map((post) => post.postId)).toEqual([
      "v-short",
      "v-episode",
    ]);

    // Endless playlist -> capped at YOUTUBE_UPLOADS_MAX_PAGES with a note.
    let pageCount = 0;
    const endlessFetch: FetchLike = async (input) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (url.hostname === "oauth2.googleapis.com") {
        return jsonResponse({ access_token: "access-token-123", expires_in: 3600 });
      }
      if (url.pathname === "/youtube/v3/channels") {
        return jsonResponse({
          items: [
            {
              id: CHANNEL_ID,
              statistics: { subscriberCount: "1230" },
              contentDetails: {
                relatedPlaylists: { uploads: UPLOADS_PLAYLIST },
              },
            },
          ],
        });
      }
      if (url.pathname === "/youtube/v3/playlistItems") {
        pageCount += 1;
        return jsonResponse({
          items: [
            {
              contentDetails: {
                videoId: `v-${pageCount}`,
                videoPublishedAt: "2026-03-10T10:00:00Z",
              },
            },
          ],
          nextPageToken: `page-${pageCount + 1}`,
        });
      }
      if (url.pathname === "/youtube/v3/videos") {
        return jsonResponse({ items: [] });
      }
      return jsonResponse(
        analyticsResponse(["day"], []),
      );
    };
    const collection = await collectYoutube(YT_ENV, makeCtx(endlessFetch));
    expect(pageCount).toBe(YOUTUBE_UPLOADS_MAX_PAGES);
    expect(
      collection.notes.some((note) =>
        note.startsWith("publicaciones: se alcanzó el límite"),
      ),
    ).toBe(true);
  });

  test("maps posts with ISO-8601 durations, the 180 s Shorts threshold and a 90-day window", async () => {
    const router = makeYoutubeRouter();
    const collection = await collectYoutube(YT_ENV, makeCtx(router.fetchImpl));

    const short = collection.posts[0];
    expect(short).toMatchObject({
      platform: "youtube",
      postId: "v-short",
      // PT3M = 180 s -> still a Short.
      type: "short",
      title: "Short 1",
      publishedAt: "2026-03-14",
      thumbnailUrl: "https://i.ytimg.com/short.jpg",
      url: "https://www.youtube.com/shorts/v-short",
      views: 1000,
      likes: 100,
      comments: 10,
      shares: null,
    });
    expect(short.engagementRate).toBeCloseTo((110 / 1000) * 100, 6);

    const long = collection.posts[1];
    expect(long.type).toBe("video");
    expect(long.url).toBe("https://www.youtube.com/watch?v=v-episode");
    expect(long.engagementRate).toBeCloseTo((250 / 5000) * 100, 6);

    // The 2025 video is outside the 90-day window and never reaches videos.list.
    const videosCall = router.calls.find(
      (call) => call.url.pathname === "/youtube/v3/videos",
    );
    expect(videosCall?.url.searchParams.get("id")).toBe("v-short,v-episode");
  });

  test("ISO 8601 durations map to seconds and short/video types", () => {
    expect(parseIso8601Duration("PT45S")).toBe(45);
    expect(parseIso8601Duration("PT1M1S")).toBe(61);
    expect(parseIso8601Duration("PT1H2M3S")).toBe(3723);
    expect(parseIso8601Duration("P1DT2H3M4S")).toBe(93_784);
    expect(parseIso8601Duration("PT1.5S")).toBe(1.5);
    expect(parseIso8601Duration("nope")).toBeNull();
    expect(parseIso8601Duration("P")).toBeNull();
    expect(youtubeTypeFromDuration(60)).toBe("short");
    expect(youtubeTypeFromDuration(180)).toBe("short");
    expect(youtubeTypeFromDuration(181)).toBe("video");
    expect(youtubeTypeFromDuration(null)).toBe("video");
  });

  test("content type, age and gender label mapping", () => {
    expect(youtubeContentBucket("shorts")).toBe("shorts");
    expect(youtubeContentBucket("videoOnDemand")).toBe("long");
    expect(youtubeContentBucket("liveStream")).toBe("long");
    expect(youtubeContentBucket("")).toBeNull();
    expect(youtubeContentBucket(null)).toBeNull();

    expect(mapYoutubeAgeLabel("age18-24")).toBe("18-24");
    expect(mapYoutubeAgeLabel("age65-")).toBe("65+");
    expect(mapYoutubeAgeLabel("13-17")).toBe("13-17");
    expect(mapYoutubeAgeLabel("otro")).toBe("otro");

    expect(mapYoutubeGenderLabel("male")).toBe("Hombres");
    expect(mapYoutubeGenderLabel("female")).toBe("Mujeres");
    expect(mapYoutubeGenderLabel("genderUserSpecified")).toBe(
      "Sin especificar",
    );
    expect(mapYoutubeGenderLabel("otro")).toBe("otro");
  });

  test("bucketTotalsByDay ignores unknown rows and sums non-shorts into the long bucket", () => {
    const { byDay, totals } = bucketTotalsByDay(
      [
        { day: "2026-03-12", creatorContentType: "shorts", views: 10, estimatedMinutesWatched: 5 },
        { day: "2026-03-12", creatorContentType: "videoOnDemand", views: 20, estimatedMinutesWatched: 60 },
        { day: "2026-03-12", creatorContentType: "liveStream", views: 30, estimatedMinutesWatched: 40 },
        { day: "2026-03-12", creatorContentType: "", views: 999, estimatedMinutesWatched: 999 },
      ],
      true,
    );
    expect(byDay.get("2026-03-12")).toEqual({
      shorts: { views: 10, minutes: 5 },
      long: { views: 50, minutes: 100 },
    });
    expect(totals.long).toEqual({ views: 50, minutes: 100 });
  });

  test("parseAnalyticsResponse maps columns to objects defensively", () => {
    expect(
      parseAnalyticsResponse({
        columnHeaders: [{ name: "day" }, { name: "views" }],
        rows: [["2026-03-12", 10], "bad-row"],
      }),
    ).toEqual([{ day: "2026-03-12", views: 10 }]);
    expect(parseAnalyticsResponse(null)).toEqual([]);
  });
});
