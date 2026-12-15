import { beforeEach, describe, expect, test } from "bun:test";
import { addDays } from "../period";
import type { FetchLike, PlatformCollectContext } from "./types";
import { buildCollectWindows } from "./types";
import {
  collectYoutube,
  parseAnalyticsResponse,
  parseIso8601Duration,
  resetYoutubeTokenCache,
  YOUTUBE_IMPRESSIONS_DEFERRED_MESSAGE,
  youtubeTypeFromDuration,
} from "./youtube";

const TODAY = "2026-03-15";
const CHANNEL_ID = "UC1234567890";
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
  rows: [
    ["2026-03-12", 100, 120, 40, 35, 10, 2, 5, 1],
    ["2026-03-13", 200, 300, 50, 40, 20, 3, 4, 2],
    ["2026-03-14", 150, 180, 45, 38, 15, 1, 6, 0],
  ],
};

function analyticsFixture(url: URL): unknown {
  const dimensions = url.searchParams.get("dimensions");
  const filters = url.searchParams.get("filters");
  const metrics = url.searchParams.get("metrics") ?? "";
  const isDaily = dimensions === "day";

  if (dimensions === "ageGroup") {
    return {
      columnHeaders: [{ name: "ageGroup" }, { name: "viewerPercentage" }],
      rows: [
        ["age18-24", 30],
        ["age25-34", 70],
      ],
    };
  }
  if (dimensions === "gender") {
    return {
      columnHeaders: [{ name: "gender" }, { name: "viewerPercentage" }],
      rows: [
        ["male", 60],
        ["female", 40],
      ],
    };
  }
  if (dimensions === "country") {
    return {
      columnHeaders: [{ name: "country" }, { name: "viewerPercentage" }],
      rows: [
        ["ES", 55],
        ["MX", 10],
      ],
    };
  }

  if (filters === "creatorContentType==SHORTS") {
    if (isDaily) {
      return {
        columnHeaders: [
          { name: "day" },
          { name: "views" },
          { name: "estimatedMinutesWatched" },
        ],
        rows: [
          ["2026-03-12", 40, 20],
          ["2026-03-13", 80, 50],
          ["2026-03-14", 60, 30],
        ],
      };
    }
    return {
      columnHeaders: [
        { name: "views" },
        { name: "estimatedMinutesWatched" },
      ],
      rows: [[300, 180]],
    };
  }
  if (filters === "creatorContentType==VIDEO_ON_DEMAND") {
    if (isDaily) {
      return {
        columnHeaders: [
          { name: "day" },
          { name: "views" },
          { name: "estimatedMinutesWatched" },
        ],
        rows: [
          ["2026-03-12", 60, 100],
          ["2026-03-13", 120, 250],
          ["2026-03-14", 90, 150],
        ],
      };
    }
    return {
      columnHeaders: [
        { name: "views" },
        { name: "estimatedMinutesWatched" },
      ],
      rows: [[700, 420]],
    };
  }

  if (isDaily) return ANALYTICS_DAILY;

  // Exact-window aggregate query (7/30/90) without dimensions.
  if (metrics.includes("averageViewDuration")) {
    return {
      columnHeaders: [
        { name: "views" },
        { name: "estimatedMinutesWatched" },
        { name: "averageViewDuration" },
        { name: "averageViewPercentage" },
        { name: "likes" },
        { name: "comments" },
      ],
      rows: [[1000, 600, 48, 39, 80, 12]],
    };
  }
  return { columnHeaders: [], rows: [] };
}

function youtubeHandler(
  options: { tokenCalls?: { count: number }; tokenOverride?: () => Response } = {},
): (url: URL, init: RequestInit | undefined) => Response {
  return (url, init) => {
    if (url.hostname === "oauth2.googleapis.com") {
      if (options.tokenCalls) options.tokenCalls.count += 1;
      if (options.tokenOverride) return options.tokenOverride();
      expect(init?.method).toBe("POST");
      return jsonResponse({
        access_token: "access-token-123",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "www.googleapis.com") {
      if (url.pathname === "/youtube/v3/channels") {
        if (url.searchParams.get("part") === "statistics") {
          return jsonResponse({
            items: [
              {
                id: CHANNEL_ID,
                statistics: { subscriberCount: "1230", videoCount: "120" },
              },
            ],
          });
        }
        return jsonResponse({
          items: [
            {
              id: CHANNEL_ID,
              contentDetails: {
                relatedPlaylists: { uploads: "UU1234567890" },
              },
            },
          ],
        });
      }
      if (url.pathname === "/youtube/v3/playlistItems") {
        return jsonResponse({
          items: [
            {
              contentDetails: { videoId: "v-short" },
              snippet: { resourceId: { videoId: "v-short" } },
            },
            {
              contentDetails: { videoId: "v-long" },
              snippet: { resourceId: { videoId: "v-long" } },
            },
            {
              contentDetails: { videoId: "v-old" },
              snippet: { resourceId: { videoId: "v-old" } },
            },
          ],
        });
      }
      if (url.pathname === "/youtube/v3/videos") {
        return jsonResponse({
          items: [
            {
              id: "v-short",
              snippet: {
                title: "Short 1",
                publishedAt: "2026-03-14T10:00:00Z",
                thumbnails: { medium: { url: "https://i.ytimg.com/short.jpg" } },
              },
              statistics: {
                viewCount: "1000",
                likeCount: "100",
                commentCount: "10",
              },
              contentDetails: { duration: "PT45S" },
            },
            {
              id: "v-long",
              snippet: {
                title: "Episodio",
                publishedAt: "2026-03-13T10:00:00Z",
                thumbnails: { high: { url: "https://i.ytimg.com/long.jpg" } },
              },
              statistics: {
                viewCount: "5000",
                likeCount: "200",
                commentCount: "50",
              },
              contentDetails: { duration: "PT1H2M3S" },
            },
            {
              id: "v-old",
              snippet: {
                title: "Antiguo",
                publishedAt: "2025-01-01T10:00:00Z",
              },
              statistics: { viewCount: "10" },
              contentDetails: { duration: "PT2M" },
            },
          ],
        });
      }
      throw new Error(`Unexpected Data API URL: ${url}`);
    }
    if (url.hostname === "youtubeanalytics.googleapis.com") {
      return jsonResponse(analyticsFixture(url));
    }
    throw new Error(`Unexpected YouTube URL: ${url}`);
  };
}

beforeEach(() => {
  resetYoutubeTokenCache();
});

describe("youtube provider", () => {
  test("refreshes the token with the expected call shape and caches it", async () => {
    const tokenCalls = { count: 0 };
    const router = makeRouter((url, init) =>
      youtubeHandler({ tokenCalls })(url, init),
    );
    const ctx = makeCtx(router.fetchImpl);
    await collectYoutube(YT_ENV, ctx);
    await collectYoutube(YT_ENV, ctx);

    expect(tokenCalls.count).toBe(1);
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

  test("parses daily analytics, derives subscribers, splits Shorts and maps posts", async () => {
    const router = makeRouter((url, init) => youtubeHandler()(url, init));
    const collection = await collectYoutube(
      YT_ENV,
      makeCtx(router.fetchImpl),
    );

    // Daily rows since 03-12 .. today 03-15.
    expect(collection.daily.map((row) => row.day)).toEqual([
      "2026-03-12",
      "2026-03-13",
      "2026-03-14",
      "2026-03-15",
    ]);
    const day12 = collection.daily[0];
    expect(day12.platform).toBe("youtube");
    expect(day12.views).toBe(100);
    expect(day12.followers).toBe(1222);
    expect(day12.reach).toBeNull();
    expect(day12.extras.likes).toBe(10);
    expect(day12.extras.comments).toBe(2);
    expect(day12.extras.avgViewDuration).toBe(40);
    expect(day12.extras.audienceRetention).toBe(35);
    expect(day12.extras.watchHours).toBe(2);
    expect(day12.extras.shortsViews).toBe(40);
    expect(day12.extras.longViews).toBe(60);
    expect(day12.extras.shortsWatchHours).toBeCloseTo(20 / 60, 6);
    expect(day12.extras.longWatchHours).toBeCloseTo(100 / 60, 6);

    // Snapshot walked backwards: 1230 at 03-15/03-14, 1224 at 03-13, 1222 at 03-12.
    expect(collection.daily[3].followers).toBe(1230);
    expect(collection.daily[2].followers).toBe(1230);
    expect(collection.daily[1].followers).toBe(1224);

    // Shorts vs long split queries were issued with the expected filters.
    const splitUrls = router.calls
      .map((call) => call.url)
      .filter(
        (url) =>
          url.hostname === "youtubeanalytics.googleapis.com" &&
          url.searchParams.get("filters") !== null,
      );
    expect(splitUrls.length).toBeGreaterThanOrEqual(2);
    const dailySplitFilters = splitUrls
      .filter((url) => url.searchParams.get("dimensions") === "day")
      .map((url) => url.searchParams.get("filters"));
    expect(dailySplitFilters).toContain("creatorContentType==SHORTS");
    expect(dailySplitFilters).toContain("creatorContentType==VIDEO_ON_DEMAND");

    // Uploads playlist discovery + videos mapping.
    const playlistCall = router.calls.find(
      (call) => call.url.pathname === "/youtube/v3/playlistItems",
    );
    expect(playlistCall?.url.searchParams.get("playlistId")).toBe("UU1234567890");
    const videosCall = router.calls.find(
      (call) => call.url.pathname === "/youtube/v3/videos",
    );
    expect(videosCall?.url.searchParams.get("id")).toBe(
      "v-short,v-long,v-old",
    );

    expect(collection.posts.map((post) => post.postId)).toEqual([
      "v-short",
      "v-long",
    ]);
    const short = collection.posts[0];
    expect(short).toMatchObject({
      platform: "youtube",
      type: "short",
      title: "Short 1",
      publishedAt: "2026-03-14",
      thumbnailUrl: "https://i.ytimg.com/short.jpg",
      url: "https://www.youtube.com/shorts/v-short",
      views: 1000,
      likes: 100,
      comments: 10,
    });
    expect(short.engagementRate).toBeCloseTo((110 / 1000) * 100, 6);
    const long = collection.posts[1];
    expect(long.type).toBe("video");
    expect(long.url).toBe("https://www.youtube.com/watch?v=v-long");
    expect(long.engagementRate).toBeCloseTo((250 / 5000) * 100, 6);

    // Daily posts count from videos in the last 90 days.
    expect(collection.daily.find((row) => row.day === "2026-03-14")?.posts).toBe(1);
    expect(collection.daily.find((row) => row.day === "2026-03-13")?.posts).toBe(1);
  });

  test("stores exact-window period extras and defers impressions", async () => {
    const router = makeRouter((url, init) => youtubeHandler()(url, init));
    const collection = await collectYoutube(
      YT_ENV,
      makeCtx(router.fetchImpl),
    );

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

    // Exact-window queries were issued for 7/30/90 days (not daily sums).
    const windowQueries = router.calls
      .map((call) => call.url)
      .filter(
        (url) =>
          url.hostname === "youtubeanalytics.googleapis.com" &&
          url.searchParams.get("dimensions") === null &&
          url.searchParams.get("filters") === null,
      );
    const starts = windowQueries.map((url) => url.searchParams.get("startDate"));
    expect(starts).toContain("2026-03-09");
    expect(starts).toContain("2026-02-14");
    expect(starts).toContain("2025-12-16");
    for (const url of windowQueries) {
      expect(url.searchParams.get("endDate")).toBe(TODAY);
      expect(url.searchParams.get("metrics")).toContain("averageViewDuration");
    }
  });

  test("maps demographics from the three Analytics queries with raw labels", async () => {
    const router = makeRouter((url, init) => youtubeHandler()(url, init));
    const collection = await collectYoutube(
      YT_ENV,
      makeCtx(router.fetchImpl),
    );

    expect(collection.demographics).toContainEqual({
      platform: "youtube",
      kind: "age",
      label: "age18-24",
      share: 0.3,
    });
    expect(collection.demographics).toContainEqual({
      platform: "youtube",
      kind: "gender",
      label: "male",
      share: 0.6,
    });
    expect(collection.demographics).toContainEqual({
      platform: "youtube",
      kind: "country",
      label: "ES",
      share: 0.55,
    });
    // No invented names: ISO code IS kept as label.
    expect(
      collection.demographics.some((row) => row.label === "España"),
    ).toBe(false);

    const demographicCalls = router.calls
      .map((call) => call.url)
      .filter(
        (url) =>
          url.hostname === "youtubeanalytics.googleapis.com" &&
          url.searchParams.get("metrics") === "viewerPercentage",
      );
    expect(
      demographicCalls.map((url) => url.searchParams.get("dimensions")).sort(),
    ).toEqual(["ageGroup", "country", "gender"]);
    for (const url of demographicCalls) {
      expect(url.searchParams.get("startDate")).toBe("2026-02-14");
      expect(url.searchParams.get("endDate")).toBe(TODAY);
    }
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
    expect(youtubeTypeFromDuration(61)).toBe("video");
    expect(youtubeTypeFromDuration(null)).toBe("video");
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
