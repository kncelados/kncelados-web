import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { addDays, diffDays, eachDay } from "../period";
import type { PlatformCollectContext, FetchLike } from "./types";
import { buildCollectWindows } from "./types";
import {
  buildAppSecretProof,
  captionToTitle,
  chunkDateRange,
  collectFacebook,
  collectInstagram,
  detectWindowInsensitiveMetrics,
  mapFacebookPostToPost,
  mapInstagramMediaToPost,
  META_GRAPH_API_VERSION,
  META_POST_TITLE_MAX_LENGTH,
  normalizePageFollowSeries,
  parseFollowerDemographics,
  parseInsightValue,
  parseInsightsBody,
  parseTotalValueBody,
} from "./meta";

const TODAY = "2026-03-15";
const IG_ID = "17841400000000000";
const FB_PAGE_ID = "1234567890";
const APP_SECRET = "app-secret-value";
const PAGE_TOKEN = "page-token-value";
const EXPECTED_PROOF = createHmac("sha256", APP_SECRET)
  .update(PAGE_TOKEN)
  .digest("hex");

const META_ENV = {
  META_APP_ID: "app-id-value",
  META_APP_SECRET: APP_SECRET,
  META_PAGE_ACCESS_TOKEN: PAGE_TOKEN,
  IG_USER_ID: IG_ID,
  FB_PAGE_ID,
};

interface RecordedCall {
  url: URL;
  init: RequestInit | undefined;
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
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
  overrides: Partial<PlatformCollectContext> = {},
): PlatformCollectContext {
  return {
    today: TODAY,
    since: addDays(TODAY, -3),
    windows: buildCollectWindows(TODAY),
    followersBaseline: null,
    fetchImpl: async () => {
      throw new Error("fetch not mocked");
    },
    sleep: async () => {},
    timeoutMs: 1_000,
    log: () => {},
    ...overrides,
  };
}

function rangeFromTimeParams(url: URL): { from: string; to: string } {
  const since = Number(url.searchParams.get("since"));
  const until = Number(url.searchParams.get("until"));
  return {
    from: new Date(since * 1000).toISOString().slice(0, 10),
    to: new Date(until * 1000).toISOString().slice(0, 10),
  };
}

// ---------------------------------------------------------------------------
// Instagram fixtures (real API v23 shapes verified 2026-12-15)
// ---------------------------------------------------------------------------

/** Daily `period=day` metrics: only reach, viewers and active_follower_count. */
const IG_DAILY_SERIES: Record<string, Record<string, number>> = {
  reach: { "2026-03-12": 80, "2026-03-13": 95, "2026-03-14": 70 },
  viewers: { "2026-03-12": 79, "2026-03-13": 90, "2026-03-14": 68 },
  active_follower_count: {
    "2026-03-12": 1000,
    "2026-03-13": 1010,
    "2026-03-14": 1025,
  },
};

/** Per-day base for the `metric_type=total_value` window totals. */
const IG_TOTAL_VALUE_PER_DAY: Record<string, number> = {
  views: 100,
  total_interactions: 20,
  profile_views: 5,
  accounts_engaged: 30,
  likes: 12,
  comments: 3,
  shares: 2,
  saves: 3,
  replies: 1,
};

/** Window total reported by the API for one metric (unique reach is sublinear). */
function igTotalValue(metric: string, from: string, to: string): number {
  const days = diffDays(from, to);
  if (metric === "reach") {
    return Math.round((days * 60) / (1 + days / 250));
  }
  return (IG_TOTAL_VALUE_PER_DAY[metric] ?? 0) * days;
}

const IG_MEDIA = [
  {
    id: "m1",
    media_type: "VIDEO",
    media_product_type: "REELS",
    caption: "  Reel de prueba  ",
    permalink: "https://www.instagram.com/reel/abc/",
    thumbnail_url: "https://cdn.example/reel.jpg",
    timestamp: "2026-03-14T10:00:00+0000",
    like_count: 20,
    comments_count: 5,
  },
  {
    id: "m2",
    media_type: "VIDEO",
    media_product_type: "FEED",
    caption: "Vídeo largo",
    permalink: "https://www.instagram.com/p/def/",
    thumbnail_url: "https://cdn.example/video.jpg",
    timestamp: "2026-03-13T10:00:00+0000",
    like_count: 4,
    comments_count: 1,
  },
  {
    id: "m3",
    media_type: "STORY",
    media_product_type: "STORY",
    caption: "",
    permalink: null,
    thumbnail_url: "https://cdn.example/story.jpg",
    timestamp: "2026-03-12T10:00:00+0000",
    like_count: null,
    comments_count: null,
  },
  {
    id: "m4",
    media_type: "IMAGE",
    media_product_type: "FEED",
    caption: "Foto antigua",
    permalink: "https://www.instagram.com/p/old/",
    thumbnail_url: "https://cdn.example/old.jpg",
    timestamp: "2025-01-01T10:00:00+0000",
    like_count: 1,
    comments_count: 0,
  },
];

/**
 * Real demographics shape: `total_value.breakdowns[]` with ABSOLUTE account
 * counts (not percentages) and raw dimension labels. One dimension per request.
 */
const IG_DEMOGRAPHICS_BY_BREAKDOWN: Record<
  string,
  Array<{ label: string; value: number }>
> = {
  age: [
    { label: "18-24", value: 60 },
    { label: "25-34", value: 40 },
  ],
  gender: [
    { label: "F", value: 300 },
    { label: "M", value: 200 },
  ],
  country: [
    { label: "ES", value: 80 },
    { label: "AR", value: 20 },
  ],
  city: [
    { label: "Madrid", value: 30 },
    { label: "Barcelona", value: 10 },
  ],
};

function demographicsBody(breakdown: string): unknown {
  const entries = IG_DEMOGRAPHICS_BY_BREAKDOWN[breakdown] ?? [];
  return {
    data: [
      {
        name: "follower_demographics",
        period: "lifetime",
        total_value: {
          breakdowns: [
            {
              dimension_keys: [breakdown],
              results: entries.map((entry) => ({
                dimension_values: [entry.label],
                value: entry.value,
              })),
            },
          ],
        },
      },
    ],
  };
}

function igDailyBody(
  metrics: string[],
  from: string,
  to: string,
): { data: Array<{ name: string; values: unknown[] }> } {
  return {
    data: metrics.map((metric) => ({
      name: metric,
      values: Object.entries(IG_DAILY_SERIES[metric] ?? {})
        .filter(([day]) => day >= from && day <= to)
        .map(([day, value]) => ({
          value,
          end_time: `${day}T00:00:00+0000`,
        })),
    })),
  };
}

function igTotalValueBody(
  metrics: string[],
  from: string,
  to: string,
): { data: Array<{ name: string; period: string; total_value?: { value: number } }> } {
  return {
    data: metrics.map((metric) => ({
      name: metric,
      period: "day",
      total_value: { value: igTotalValue(metric, from, to) },
    })),
  };
}

function instagramHandler(
  overrides: {
    demographics?: (url: URL) => Response;
    insights?: (url: URL, metrics: string[]) => Response | null;
    totalValue?: (url: URL, metrics: string[]) => Response | null;
    activeFollowers?: (url: URL) => Response | null;
    followersSnapshot?: (url: URL) => Response | null;
  } = {},
): (url: URL) => Response {
  return (url: URL) => {
    const path = url.pathname;
    if (path === `/${META_GRAPH_API_VERSION}/${IG_ID}/insights`) {
      const metric = url.searchParams.get("metric") ?? "";
      if (metric === "follower_demographics") {
        if (overrides.demographics) return overrides.demographics(url);
        const breakdown = url.searchParams.get("breakdown") ?? "age";
        return jsonResponse(demographicsBody(breakdown));
      }
      if (metric === "active_follower_count") {
        if (overrides.activeFollowers) {
          const custom = overrides.activeFollowers(url);
          if (custom) return custom;
        }
        const { from, to } = rangeFromTimeParams(url);
        return jsonResponse(igDailyBody([metric], from, to));
      }
      const metrics = metric.split(",");
      const { from, to } = rangeFromTimeParams(url);
      if (url.searchParams.get("metric_type") === "total_value") {
        const custom = overrides.totalValue?.(url, metrics);
        if (custom) return custom;
        return jsonResponse(igTotalValueBody(metrics, from, to));
      }
      const custom = overrides.insights?.(url, metrics);
      if (custom) return custom;
      return jsonResponse(igDailyBody(metrics, from, to));
    }
    if (path === `/${META_GRAPH_API_VERSION}/${IG_ID}`) {
      if (overrides.followersSnapshot) {
        const custom = overrides.followersSnapshot(url);
        if (custom) return custom;
      }
      return jsonResponse({ id: IG_ID, followers_count: 1050 });
    }
    if (path === `/${META_GRAPH_API_VERSION}/${IG_ID}/media`) {
      return jsonResponse({ data: IG_MEDIA });
    }
    throw new Error(`Unexpected Instagram URL: ${path}`);
  };
}

// ---------------------------------------------------------------------------
// Instagram tests
// ---------------------------------------------------------------------------

describe("meta provider — Instagram", () => {
  test("collects the real API shapes: daily series, total_value windows, per-dimension demographics and posts", async () => {
    const router = makeRouter((url) => instagramHandler()(url));
    const collection = await collectInstagram(
      META_ENV,
      makeCtx({ fetchImpl: router.fetchImpl }),
    );

    // Daily rows: since 03-12 .. today 03-15.
    expect(collection.daily.map((row) => row.day)).toEqual([
      "2026-03-12",
      "2026-03-13",
      "2026-03-14",
      "2026-03-15",
    ]);
    const day12 = collection.daily[0];
    expect(day12.platform).toBe("instagram");
    expect(day12.views).toBeNull();
    expect(day12.reach).toBe(80);
    expect(day12.followers).toBe(1000);
    expect(day12.posts).toBe(1);
    expect(day12.extras).toEqual({ viewers: 79 });

    // Today: no series row yet (the daily metric lags one day) -> snapshot.
    const todayRow = collection.daily[3];
    expect(todayRow.followers).toBe(1050);
    expect(todayRow.views).toBeNull();
    expect(todayRow.reach).toBeNull();
    expect(collection.notes.join(" ")).not.toMatch(/instantánea de hoy/i);

    // Posts: last 90 days only, real media list has no views -> engagement null.
    expect(collection.posts.map((post) => post.postId).sort()).toEqual([
      "m1",
      "m2",
      "m3",
    ]);
    const reel = collection.posts.find((post) => post.postId === "m1");
    expect(reel).toMatchObject({
      platform: "instagram",
      type: "reel",
      title: "Reel de prueba",
      publishedAt: "2026-03-14",
      thumbnailUrl: "https://cdn.example/reel.jpg",
      url: "https://www.instagram.com/reel/abc/",
      views: null,
      likes: 20,
      comments: 5,
      engagementRate: null,
    });
    expect(collection.posts.find((post) => post.postId === "m2")?.type).toBe(
      "video",
    );
    expect(collection.posts.find((post) => post.postId === "m3")?.type).toBe(
      "story",
    );

    // Demographics: absolute counts -> share = value / sum(dimension), raw labels.
    expect(collection.demographics).toContainEqual({
      platform: "instagram",
      kind: "age",
      label: "18-24",
      share: 0.6,
    });
    expect(collection.demographics).toContainEqual({
      platform: "instagram",
      kind: "age",
      label: "25-34",
      share: 0.4,
    });
    expect(collection.demographics).toContainEqual({
      platform: "instagram",
      kind: "gender",
      label: "F",
      share: 0.6,
    });
    expect(collection.demographics).toContainEqual({
      platform: "instagram",
      kind: "gender",
      label: "M",
      share: 0.4,
    });
    expect(collection.demographics).toContainEqual({
      platform: "instagram",
      kind: "country",
      label: "ES",
      share: 0.8,
    });
    expect(collection.demographics).toContainEqual({
      platform: "instagram",
      kind: "city",
      label: "Madrid",
      share: 0.75,
    });
    // One request per breakdown dimension (combined fails with 500 on real API).
    const demographicsCalls = router.calls.filter(
      (call) => call.url.searchParams.get("metric") === "follower_demographics",
    );
    expect(demographicsCalls).toHaveLength(4);
    for (const call of demographicsCalls) {
      expect(call.url.searchParams.get("metric_type")).toBe("total_value");
      expect(call.url.searchParams.get("period")).toBe("lifetime");
      expect(call.url.searchParams.get("timeframe")).toBe("last_30_days");
      expect(call.url.searchParams.get("breakdown")).not.toContain(",");
    }

    // Period reach: exact-window unique reach for <= 30-day windows (current
    // and previous); > 30-day windows are split into chunks and stay null.
    expect(collection.periodReach).toHaveLength(6);
    const reachByWindow = Object.fromEntries(
      collection.periodReach.map((row) => [
        `${row.fromDate}..${row.toDate}`,
        row.reach,
      ]),
    );
    // 7d current: 03-09..03-15 (7 days).
    expect(reachByWindow["2026-03-09..2026-03-15"]).toBe(
      igTotalValue("reach", "2026-03-09", "2026-03-15"),
    );
    // 7d previous: 03-02..03-08.
    expect(reachByWindow["2026-03-02..2026-03-08"]).toBe(
      igTotalValue("reach", "2026-03-02", "2026-03-08"),
    );
    // 30d current and previous.
    expect(reachByWindow["2026-02-14..2026-03-15"]).toBe(
      igTotalValue("reach", "2026-02-14", "2026-03-15"),
    );
    expect(reachByWindow["2026-01-15..2026-02-13"]).toBe(
      igTotalValue("reach", "2026-01-15", "2026-02-13"),
    );
    // 90d current and previous: chunked -> unique reach cannot be summed.
    expect(reachByWindow["2025-12-16..2026-03-15"]).toBeNull();
    expect(reachByWindow["2025-09-17..2025-12-15"]).toBeNull();
    expect(collection.notes.join(" ")).toMatch(/más de 30 días/i);

    // Period extras: total_value per exact window (current + previous).
    expect(collection.periodExtras).toHaveLength(6);
    const week = collection.periodExtras.find(
      (row) => row.fromDate === "2026-03-09" && row.toDate === "2026-03-15",
    );
    expect(week?.extras).toMatchObject({
      views: 700,
      interactions: 140,
      likes: 84,
      comments: 21,
      shares: 14,
      saves: 21,
      replies: 7,
      profileVisits: 35,
      accountsEngaged: 210,
    });
    const sevenDayReach = igTotalValue("reach", "2026-03-09", "2026-03-15");
    expect(week?.extras.engagementRate).toBeCloseTo((140 / sevenDayReach) * 100, 6);

    // Previous 7d window (03-02..03-08) is stored for variations too.
    const prevWeek = collection.periodExtras.find(
      (row) => row.fromDate === "2026-03-02" && row.toDate === "2026-03-08",
    );
    expect(prevWeek?.extras.views).toBe(700);

    // 90d window: additive metrics are summed over the 30-day chunks; unique
    // metrics (reach, accounts_engaged) cannot be summed -> null, never 0.
    const ninety = collection.periodExtras.find(
      (row) => row.fromDate === "2025-12-16" && row.toDate === "2026-03-15",
    );
    expect(ninety?.extras.views).toBe(100 * 90);
    expect(ninety?.extras.likes).toBe(12 * 90);
    expect(ninety?.extras.accountsEngaged).toBeNull();
    expect(ninety?.extras.engagementRate).toBeNull();
    expect(collection.notes.join(" ")).toMatch(/engagement/i);

    // Call shapes: total_value metrics carry metric_type=total_value and never
    // a bare period=day request; daily metrics never carry metric_type.
    const insightCalls = router.calls.filter((call) =>
      call.url.pathname.endsWith(`/${IG_ID}/insights`),
    );
    for (const call of insightCalls) {
      const metric = call.url.searchParams.get("metric") ?? "";
      if (metric === "follower_demographics") continue;
      const metricType = call.url.searchParams.get("metric_type");
      const isDailyMetric =
        metric === "active_follower_count" ||
        metric.split(",").every((name) => name === "reach" || name === "viewers");
      if (isDailyMetric) {
        expect(metricType).toBeNull();
        expect(call.url.searchParams.get("period")).toBe("day");
      } else {
        expect(metricType).toBe("total_value");
        expect(call.url.searchParams.get("period")).toBe("day");
      }
      // Every Insights window fits the 30-day API cap.
      const since = Number(call.url.searchParams.get("since"));
      const until = Number(call.url.searchParams.get("until"));
      expect(until - since).toBeLessThanOrEqual(30 * 86_400);
    }

    // appsecret_proof on every request; token in header, not URL.
    expect(router.calls.length).toBeGreaterThan(0);
    for (const call of router.calls) {
      expect(call.url.searchParams.get("appsecret_proof")).toBe(EXPECTED_PROOF);
      expect(call.url.searchParams.has("access_token")).toBe(false);
      const headers = call.init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${PAGE_TOKEN}`);
    }
    expect(buildAppSecretProof(PAGE_TOKEN, APP_SECRET)).toBe(EXPECTED_PROOF);
  });

  test("a metric the account cannot read becomes null, never 0", async () => {
    const router = makeRouter((url) =>
      instagramHandler({
        totalValue: (_callUrl, metrics) => {
          if (metrics.includes("likes")) {
            return jsonResponse(
              { error: { message: "Invalid metric", code: 100 } },
              400,
            );
          }
          return null;
        },
      })(url),
    );
    const collection = await collectInstagram(
      META_ENV,
      makeCtx({ fetchImpl: router.fetchImpl }),
    );

    const week = collection.periodExtras.find(
      (row) => row.fromDate === "2026-03-09" && row.toDate === "2026-03-15",
    );
    expect(week?.extras.likes).toBeNull();
    expect(week?.extras.interactions).toBe(140);
    expect(week?.extras.views).toBe(700);
    // Daily series is a separate request and keeps working.
    expect(collection.daily[0].reach).toBe(80);
  });

  test("combined daily insights failure falls back to per-metric requests", async () => {
    let combinedFailures = 0;
    const router = makeRouter((url) =>
      instagramHandler({
        insights: (_callUrl, metrics) => {
          if (metrics.length > 1) {
            combinedFailures += 1;
            return jsonResponse(
              { error: { message: "Invalid metric", code: 100 } },
              400,
            );
          }
          return null;
        },
      })(url),
    );
    const collection = await collectInstagram(
      META_ENV,
      makeCtx({ fetchImpl: router.fetchImpl }),
    );
    expect(combinedFailures).toBeGreaterThan(0);
    expect(collection.daily[0].reach).toBe(80);
    expect(collection.daily[0].extras.viewers).toBe(79);
  });

  test("metrics that ignore the window (same value for every window) are stored null with a note", async () => {
    const router = makeRouter((url) =>
      instagramHandler({
        totalValue: (_callUrl, metrics) =>
          jsonResponse({
            data: metrics.map((name) => ({
              name,
              period: "day",
              total_value: { value: 1234 },
            })),
          }),
      })(url),
    );
    const collection = await collectInstagram(
      META_ENV,
      makeCtx({ fetchImpl: router.fetchImpl }),
    );

    expect(collection.periodReach.every((row) => row.reach === null)).toBe(true);
    for (const row of collection.periodExtras) {
      for (const key of [
        "views",
        "interactions",
        "likes",
        "comments",
        "shares",
        "saves",
        "replies",
        "profileVisits",
        "accountsEngaged",
        "engagementRate",
      ]) {
        expect(row.extras[key]).toBeNull();
      }
    }
    expect(collection.notes.join(" ")).toMatch(/no respeta since\/until/i);
  });

  test("followers fall back to the current snapshot when active_follower_count fails", async () => {
    const router = makeRouter((url) =>
      instagramHandler({
        activeFollowers: () =>
          jsonResponse(
            { error: { message: "Not enough followers", code: 100 } },
            400,
          ),
        followersSnapshot: () =>
          jsonResponse({ id: IG_ID, followers_count: 4321 }),
      })(url),
    );
    const collection = await collectInstagram(
      META_ENV,
      makeCtx({ fetchImpl: router.fetchImpl }),
    );
    const todayRow = collection.daily.find((row) => row.day === TODAY);
    expect(todayRow?.followers).toBe(4321);
    expect(collection.daily.find((row) => row.day === "2026-03-12")?.followers).toBeNull();
    expect(collection.notes.join(" ")).toMatch(/instantánea de hoy/i);
  });

  test("demographics under the follower threshold become not-available notes", async () => {
    const router = makeRouter((url) =>
      instagramHandler({
        demographics: () =>
          jsonResponse(
            {
              error: {
                message:
                  "The account does not have enough followers to access this metric.",
                code: 100,
                error_subcode: 2207001,
              },
            },
            400,
          ),
      })(url),
    );
    const collection = await collectInstagram(
      META_ENV,
      makeCtx({ fetchImpl: router.fetchImpl }),
    );
    expect(collection.demographics).toEqual([]);
    expect(collection.notes.join(" ")).toMatch(/umbral/i);
  });

  test("first collection backfills 90 days by chunking every insights window to <= 30 days", async () => {
    const router = makeRouter((url) => {
      const path = url.pathname;
      if (path === `/${META_GRAPH_API_VERSION}/${IG_ID}/insights`) {
        const metric = url.searchParams.get("metric") ?? "";
        if (metric === "follower_demographics") {
          return jsonResponse(demographicsBody("age"));
        }
        const { from, to } = rangeFromTimeParams(url);
        const days = eachDay(from, to);
        const metrics = metric.split(",");
        if (url.searchParams.get("metric_type") === "total_value") {
          return jsonResponse({
            data: metrics.map((name) => ({
              name,
              period: "day",
              total_value: {
                // Different per window length -> window semantics respected.
                value: name === "reach" ? days.length * 10 : days.length,
              },
            })),
          });
        }
        return jsonResponse({
          data: metrics.map((name) => ({
            name,
            values: days.map((day) => ({
              value:
                name === "active_follower_count"
                  ? 1000 + diffDays("2025-12-16", day) - 1
                  : 5,
              end_time: `${day}T00:00:00+0000`,
            })),
          })),
        });
      }
      if (path === `/${META_GRAPH_API_VERSION}/${IG_ID}`) {
        return jsonResponse({ id: IG_ID, followers_count: 1089 });
      }
      if (path === `/${META_GRAPH_API_VERSION}/${IG_ID}/media`) {
        return jsonResponse({ data: [] });
      }
      throw new Error(`Unexpected Instagram URL: ${path}`);
    });

    const collection = await collectInstagram(
      META_ENV,
      makeCtx({
        fetchImpl: router.fetchImpl,
        since: addDays(TODAY, -89),
      }),
    );

    // 90 daily rows from 2025-12-16 to 2026-03-15.
    expect(collection.daily).toHaveLength(90);
    expect(collection.daily[0].day).toBe("2025-12-16");
    expect(collection.daily[0].followers).toBe(1000);
    expect(collection.daily[89].day).toBe(TODAY);
    expect(collection.daily[89].followers).toBe(1089);
    expect(collection.daily[0].reach).toBe(5);
    expect(collection.daily[0].extras.viewers).toBe(5);

    // Every Insights window stayed inside the 30-day API limit.
    const insightCalls = router.calls.filter((call) =>
      call.url.pathname.endsWith(`/${IG_ID}/insights`),
    );
    expect(insightCalls.length).toBeGreaterThan(3);
    for (const call of insightCalls) {
      if (call.url.searchParams.get("metric") === "follower_demographics") continue;
      const since = Number(call.url.searchParams.get("since"));
      const until = Number(call.url.searchParams.get("until"));
      expect(until - since).toBeLessThanOrEqual(30 * 86_400);
    }
    const activeCalls = insightCalls.filter(
      (call) => call.url.searchParams.get("metric") === "active_follower_count",
    );
    expect(activeCalls).toHaveLength(3);
  });

  test("retries once on 429, reads the usage header and backs off more", async () => {
    let first = true;
    const sleeps: number[] = [];
    const logs: string[] = [];
    const baseHandler = instagramHandler();
    const router = makeRouter((url) => {
      if (
        first &&
        url.pathname.endsWith(`/${IG_ID}/insights`) &&
        url.searchParams.get("metric")?.includes(",")
      ) {
        first = false;
        return jsonResponse(
          { error: { message: "Rate limit" } },
          429,
          {
            "x-business-use-case-usage": JSON.stringify({
              "123": [
                {
                  type: "pages",
                  call_count: 80,
                  total_cputime: 40,
                  total_time: 90,
                },
              ],
            }),
          },
        );
      }
      return baseHandler(url);
    });
    const collection = await collectInstagram(
      META_ENV,
      makeCtx({
        fetchImpl: router.fetchImpl,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        log: (message) => {
          logs.push(message);
        },
      }),
    );
    expect(collection.daily.length).toBeGreaterThan(0);
    expect(sleeps.length).toBe(1);
    // base 1000 + extra (usage >= 75% -> 3000) = 4000 ms
    expect(sleeps[0]).toBeGreaterThan(1_000);
    expect(logs.join(" ")).toMatch(/uso 90%/);
    const insightCalls = router.calls.filter((call) =>
      call.url.pathname.endsWith(`/${IG_ID}/insights`),
    );
    expect(insightCalls.length).toBeGreaterThanOrEqual(2);
  });

  test("aborts the request after the configured timeout", async () => {
    let aborted = false;
    const fetchImpl: FetchLike = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(
            Object.assign(new Error("The operation was aborted"), {
              name: "AbortError",
            }),
          );
        });
      });
    const ctx = makeCtx({ fetchImpl, timeoutMs: 10 });
    await expect(collectInstagram(META_ENV, ctx)).rejects.toThrow(/timeout/i);
    expect(aborted).toBe(true);
  });

  test("post mapper handles media types, unknown engagement and caption truncation", () => {
    expect(
      mapInstagramMediaToPost({
        id: "x1",
        media_type: "CAROUSEL_ALBUM",
        media_product_type: "FEED",
        caption: "Carrusel",
        timestamp: "2026-03-01T00:00:00+0000",
      })?.type,
    ).toBe("post");
    const withoutViews = mapInstagramMediaToPost({
      id: "x2",
      media_type: "VIDEO",
      media_product_type: "REELS",
      timestamp: "2026-03-01T00:00:00+0000",
      like_count: 10,
      comments_count: 2,
    });
    expect(withoutViews?.views).toBeNull();
    expect(withoutViews?.engagementRate).toBeNull();
    // When the media response does include views, engagement = (likes+comments)/views.
    const withViews = mapInstagramMediaToPost({
      id: "x3",
      media_type: "VIDEO",
      media_product_type: "REELS",
      timestamp: "2026-03-01T00:00:00+0000",
      like_count: 20,
      comments_count: 5,
      views: 400,
    });
    expect(withViews?.views).toBe(400);
    expect(withViews?.engagementRate).toBeCloseTo((25 / 400) * 100, 6);
    expect(mapInstagramMediaToPost({})).toBeNull();

    const longCaption =
      "No vamos a decir qué hacía el tío este.\n\n¿Tú qué crees que era?\n\n#kncelados #humor #podcast " +
      "x".repeat(200);
    const title = captionToTitle(longCaption);
    expect(title).not.toBeNull();
    expect(title!.length).toBeLessThanOrEqual(META_POST_TITLE_MAX_LENGTH);
    expect(title!.endsWith("…")).toBe(true);
    expect(title!.includes("\n")).toBe(false);
    expect(captionToTitle("   ")).toBeNull();
  });

  test("parseInsightsBody handles object values and multiple metrics", () => {
    const parsed = parseInsightsBody(
      {
        data: [
          {
            name: "page_actions_post_reactions_total",
            values: [{ value: { like: 3, love: 2 }, end_time: "2026-03-12T00:00:00+0000" }],
          },
        ],
      },
      ["page_actions_post_reactions_total"],
    );
    expect(parsed.page_actions_post_reactions_total?.get("2026-03-12")).toBe(5);
    expect(parseInsightValue({ a: 1, b: 2 })).toBe(3);
    expect(parseInsightValue("nope")).toBeNull();
  });

  test("pure helpers: total_value parsing, chunking, window-semantics guard and demographics marginalisation", () => {
    const parsed = parseTotalValueBody(
      {
        data: [
          { name: "views", period: "day", total_value: { value: 590149 } },
          { name: "replies", period: "day", total_value: { value: 0 } },
          { name: "reposts", period: "day" },
        ],
      },
      ["views", "replies", "reposts", "likes"],
    );
    expect(parsed).toEqual({ views: 590149, replies: 0, reposts: null, likes: null });

    // 90 calendar days -> three chunks of 30 days inclusive.
    const chunks = chunkDateRange("2025-12-16", "2026-03-15");
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toEqual({ from: "2025-12-16", to: "2026-01-14" });
    expect(chunks[1]).toEqual({ from: "2026-01-15", to: "2026-02-13" });
    expect(chunks[2]).toEqual({ from: "2026-02-14", to: "2026-03-15" });
    for (const chunk of chunks) {
      expect(diffDays(chunk.from, chunk.to)).toBeLessThanOrEqual(30);
    }
    expect(chunkDateRange("2026-03-12", "2026-03-15")).toEqual([
      { from: "2026-03-12", to: "2026-03-15" },
    ]);

    expect(
      detectWindowInsensitiveMetrics({
        views: [1234, 1234, 1234],
        likes: [5, 10, 15],
        replies: [0, 0],
        singles: [7],
      }),
    ).toEqual(["views"]);

    // Cross-tabulated breakdown (age x gender) -> each dimension marginalised
    // and shares = value / sum(values of that dimension).
    const crossTab = parseFollowerDemographics({
      data: [
        {
          name: "follower_demographics",
          total_value: {
            breakdowns: [
              {
                dimension_keys: ["age", "gender"],
                results: [
                  { dimension_values: ["18-24", "F"], value: 30 },
                  { dimension_values: ["18-24", "M"], value: 10 },
                  { dimension_values: ["25-34", "F"], value: 40 },
                  { dimension_values: ["25-34", "M"], value: 20 },
                ],
              },
            ],
          },
        },
      ],
    });
    const byKindLabel = (kind: string, label: string) =>
      crossTab.find((row) => row.kind === kind && row.label === label)?.share;
    expect(byKindLabel("age", "18-24")).toBeCloseTo(0.4, 6);
    expect(byKindLabel("age", "25-34")).toBeCloseTo(0.6, 6);
    expect(byKindLabel("gender", "F")).toBeCloseTo(0.7, 6);
    expect(byKindLabel("gender", "M")).toBeCloseTo(0.3, 6);
  });
});

// ---------------------------------------------------------------------------
// Facebook tests
// ---------------------------------------------------------------------------

describe("meta provider — Facebook", () => {
  const FB_SERIES: Record<string, Record<string, number | Record<string, number>>> = {
    page_follows: { "2026-03-12": 500, "2026-03-13": 501, "2026-03-14": 503 },
    page_daily_follows: { "2026-03-12": 1, "2026-03-13": 1, "2026-03-14": 2 },
    page_media_view: { "2026-03-12": 40, "2026-03-13": 50, "2026-03-14": 45 },
    page_total_media_view_unique: {
      "2026-03-12": 30,
      "2026-03-13": 35,
      "2026-03-14": 32,
    },
    page_post_engagements: { "2026-03-12": 5, "2026-03-13": 6, "2026-03-14": 7 },
    page_actions_post_reactions_total: {
      "2026-03-12": { like: 3, love: 1 },
      "2026-03-13": 4,
      "2026-03-14": 5,
    },
  };

  const FB_POSTS = [
    {
      id: "p1",
      message: "Reel de Facebook",
      created_time: "2026-03-14T09:00:00+0000",
      permalink_url: "https://www.facebook.com/page/reel/123/",
      full_picture: "https://cdn.example/fb.jpg",
    },
    {
      id: "p2",
      message: "Vídeo",
      created_time: "2026-03-13T09:00:00+0000",
      permalink_url: "https://www.facebook.com/page/videos/456/",
      full_picture: null,
    },
    {
      id: "p3",
      message: "Antiguo",
      created_time: "2024-01-01T09:00:00+0000",
      permalink_url: "https://www.facebook.com/page/posts/789/",
      full_picture: null,
    },
  ];

  test("collects daily insights, follower series, posts and exact-window extras without deprecated metrics", async () => {
    const router = makeRouter((url) => {
      const path = url.pathname;
      if (path === `/${META_GRAPH_API_VERSION}/${FB_PAGE_ID}/insights`) {
        const metric = url.searchParams.get("metric") ?? "";
        const metrics = metric.split(",");
        const { from, to } = rangeFromTimeParams(url);
        return jsonResponse({
          data: metrics.map((name) => ({
            name,
            values: Object.entries(FB_SERIES[name] ?? {})
              .filter(([day]) => day >= from && day <= to)
              .map(([day, value]) => ({
                value,
                end_time: `${day}T00:00:00+0000`,
              })),
          })),
        });
      }
      if (path === `/${META_GRAPH_API_VERSION}/${FB_PAGE_ID}/posts`) {
        return jsonResponse({ data: FB_POSTS });
      }
      throw new Error(`Unexpected Facebook URL: ${path}`);
    });

    const collection = await collectFacebook(
      META_ENV,
      makeCtx({ fetchImpl: router.fetchImpl }),
    );

    // Never request deprecated classic metrics.
    for (const call of router.calls) {
      const metrics = call.url.searchParams.get("metric") ?? "";
      expect(metrics).not.toMatch(/page_impressions|page_fans|page_engaged_users/);
    }
    expect(
      router.calls.some((call) =>
        (call.url.searchParams.get("metric") ?? "").includes("page_impressions"),
      ),
    ).toBe(false);

    const day12 = collection.daily.find((row) => row.day === "2026-03-12");
    expect(day12?.followers).toBe(500);
    expect(day12?.views).toBe(40);
    expect(day12?.reach).toBe(30);
    expect(day12?.posts).toBe(0);
    expect(day12?.extras.interactions).toBe(5);
    expect(day12?.extras.reactions).toBe(4);

    expect(collection.posts.map((post) => post.postId)).toEqual(["p1", "p2"]);
    expect(collection.posts[0].type).toBe("reel");
    expect(collection.posts[1].type).toBe("video");
    expect(collection.posts[0].title).toBe("Reel de Facebook");

    expect(collection.periodReach.every((row) => row.reach === null)).toBe(true);
    expect(collection.notes.join(" ")).toMatch(/alcance único por ventana/i);
    expect(collection.periodExtras[0].extras.interactions).toBe(5 + 6 + 7);
    expect(collection.periodExtras[0].extras.reactions).toBe(4 + 4 + 5);
    expect(collection.periodExtras[0].extras.comments).toBeNull();
  });

  test("accumulates delta-style page_follows from the last known total", () => {
    const deltaSeries = new Map<string, number>([
      ["2026-03-12", 2],
      ["2026-03-13", 1],
      ["2026-03-14", -1],
    ]);
    const normalized = normalizePageFollowSeries(deltaSeries, {
      day: "2026-03-11",
      followers: 500,
    });
    expect(normalized.usedDeltaAccumulation).toBe(true);
    expect(normalized.values.get("2026-03-12")).toBe(502);
    expect(normalized.values.get("2026-03-13")).toBe(503);
    expect(normalized.values.get("2026-03-14")).toBe(502);
    expect(normalized.note).toMatch(/deltas/i);

    const totalsSeries = new Map<string, number>([
      ["2026-03-12", 500],
      ["2026-03-13", 502],
    ]);
    const asTotals = normalizePageFollowSeries(totalsSeries, {
      day: "2026-03-11",
      followers: 499,
    });
    expect(asTotals.usedDeltaAccumulation).toBe(false);
    expect(asTotals.values.get("2026-03-13")).toBe(502);
  });

  test("facebook post mapper", () => {
    const mapped = mapFacebookPostToPost({
      id: "p1",
      message: " Hola ",
      created_time: "2026-03-14T09:00:00+0000",
      permalink_url: "https://www.facebook.com/page/reel/123/",
      full_picture: "https://cdn.example/fb.jpg",
    });
    expect(mapped).toMatchObject({
      platform: "facebook",
      postId: "p1",
      type: "reel",
      title: "Hola",
      publishedAt: "2026-03-14",
      thumbnailUrl: "https://cdn.example/fb.jpg",
      url: "https://www.facebook.com/page/reel/123/",
      views: null,
    });
    expect(mapFacebookPostToPost({})).toBeNull();
  });
});
