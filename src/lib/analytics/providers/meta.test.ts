import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { addDays } from "../period";
import type { PlatformCollectContext, FetchLike } from "./types";
import { buildCollectWindows } from "./types";
import {
  buildAppSecretProof,
  collectFacebook,
  collectInstagram,
  mapFacebookPostToPost,
  mapInstagramMediaToPost,
  META_GRAPH_API_VERSION,
  normalizePageFollowSeries,
  parseInsightValue,
  parseInsightsBody,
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
// Instagram fixtures
// ---------------------------------------------------------------------------

const IG_SERIES: Record<string, Record<string, number>> = {
  views: { "2026-03-12": 100, "2026-03-13": 120, "2026-03-14": 90 },
  reach: { "2026-03-12": 80, "2026-03-13": 95, "2026-03-14": 70 },
  profile_views: { "2026-03-12": 10, "2026-03-13": 12, "2026-03-14": 8 },
  total_interactions: { "2026-03-12": 15, "2026-03-13": 20, "2026-03-14": 11 },
  likes: { "2026-03-12": 8, "2026-03-13": 12, "2026-03-14": 6 },
  comments: { "2026-03-12": 2, "2026-03-13": 3, "2026-03-14": 1 },
  shares: { "2026-03-12": 1, "2026-03-13": 2, "2026-03-14": 1 },
  saved: { "2026-03-12": 4, "2026-03-13": 3, "2026-03-14": 3 },
  active_follower_count: {
    "2026-03-12": 1000,
    "2026-03-13": 1010,
    "2026-03-14": 1025,
  },
};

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
    views: 400,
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

const IG_DEMOGRAPHICS = {
  data: [
    {
      name: "follower_demographics",
      total_value: {
        breakdowns: [
          {
            dimension_keys: ["age"],
            results: [
              { dimension_values: ["18-24"], value: 60 },
              { dimension_values: ["25-34"], value: 40 },
            ],
          },
          {
            dimension_keys: ["gender"],
            results: [{ dimension_values: ["female"], value: 55 }],
          },
          {
            dimension_keys: ["country"],
            results: [{ dimension_values: ["ES"], value: 80 }],
          },
          {
            dimension_keys: ["city"],
            results: [{ dimension_values: ["Madrid"], value: 30 }],
          },
        ],
      },
    },
  ],
};

function igInsightBody(
  metrics: string[],
  from: string,
  to: string,
): { data: Array<{ name: string; values: unknown[] }> } {
  return {
    data: metrics.map((metric) => ({
      name: metric,
      values: Object.entries(IG_SERIES[metric] ?? {})
        .filter(([day]) => day >= from && day <= to)
        .map(([day, value]) => ({
          value,
          end_time: `${day}T00:00:00+0000`,
        })),
    })),
  };
}

function instagramHandler(
  overrides: {
    demographics?: (url: URL) => Response;
    insights?: (url: URL, metrics: string[]) => Response | null;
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
        return jsonResponse(IG_DEMOGRAPHICS);
      }
      if (metric === "active_follower_count") {
        if (overrides.activeFollowers) {
          const custom = overrides.activeFollowers(url);
          if (custom) return custom;
        }
        const { from, to } = rangeFromTimeParams(url);
        return jsonResponse(igInsightBody([metric], from, to));
      }
      const metrics = metric.split(",");
      const custom = overrides.insights?.(url, metrics);
      if (custom) return custom;
      const { from, to } = rangeFromTimeParams(url);
      return jsonResponse(igInsightBody(metrics, from, to));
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
  test("parses multi-metric daily insights, followers, posts, demographics and window extras", async () => {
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
    expect(day12.views).toBe(100);
    expect(day12.reach).toBe(80);
    expect(day12.followers).toBe(1000);
    expect(day12.posts).toBe(1);
    expect(day12.extras).toEqual({
      interactions: 15,
      likes: 8,
      comments: 2,
      shares: 1,
      saves: 4,
      profileVisits: 10,
    });
    // Today uses the current snapshot because the series has no 03-15 row.
    const todayRow = collection.daily[3];
    expect(todayRow.followers).toBe(1050);
    expect(todayRow.views).toBeNull();
    expect(todayRow.reach).toBeNull();

    // Followers series present -> no "solo instantánea" note.
    expect(collection.notes.join(" ")).not.toMatch(/instantánea de hoy/i);

    // Posts: last 90 days only, type mapping + engagement rate.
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
      views: 400,
      likes: 20,
      comments: 5,
    });
    expect(reel?.engagementRate).toBeCloseTo(25 / 400, 6);
    expect(collection.posts.find((post) => post.postId === "m2")?.type).toBe(
      "video",
    );
    expect(collection.posts.find((post) => post.postId === "m3")?.type).toBe(
      "story",
    );

    // Demographics mapped with 0..1 shares and raw labels.
    expect(collection.demographics).toContainEqual({
      platform: "instagram",
      kind: "age",
      label: "18-24",
      share: 0.6,
    });
    expect(collection.demographics).toContainEqual({
      platform: "instagram",
      kind: "gender",
      label: "female",
      share: 0.55,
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
      share: 0.3,
    });

    // Period windows + null reach fallback.
    expect(collection.periodReach).toHaveLength(3);
    expect(collection.periodReach.every((row) => row.reach === null)).toBe(true);
    expect(collection.periodReach.map((row) => row.fromDate)).toEqual([
      "2026-03-09",
      "2026-02-14",
      "2025-12-16",
    ]);
    expect(collection.notes.join(" ")).toMatch(
      /alcance único por ventana no disponible/i,
    );

    // Period extras are summed per exact window.
    expect(collection.periodExtras).toHaveLength(3);
    const week = collection.periodExtras[0];
    expect(week.fromDate).toBe("2026-03-09");
    expect(week.extras.likes).toBe(8 + 12 + 6);
    expect(week.extras.interactions).toBe(15 + 20 + 11);
    expect(week.extras.saves).toBe(4 + 3 + 3);
    expect(week.extras.engagementRate).toBeNull();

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
        insights: (callUrl, metrics) => {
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
    const day12 = collection.daily[0];
    expect(day12.extras.likes).toBeNull();
    expect(day12.extras.comments).toBe(2);
    expect(day12.views).toBe(100);
    // Window extras: failing metric is null, the others still sum.
    expect(collection.periodExtras[0].extras.likes).toBeNull();
    expect(collection.periodExtras[0].extras.comments).toBe(2 + 3 + 1);
  });

  test("combined insights failure falls back to per-metric requests", async () => {
    let combinedFailures = 0;
    const router = makeRouter((url) =>
      instagramHandler({
        insights: (callUrl, metrics) => {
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
    // Per-metric fallback still populates the successful metrics.
    expect(collection.daily[0].views).toBe(100);
    expect(collection.daily[0].reach).toBe(80);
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

  test("post mapper handles media types and unknown engagement", () => {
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
    expect(mapInstagramMediaToPost({})).toBeNull();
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
