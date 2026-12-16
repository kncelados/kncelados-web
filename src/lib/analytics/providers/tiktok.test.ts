import { beforeEach, describe, expect, test } from "bun:test";
import { addDays } from "../period";
import type { FetchLike, PlatformCollectContext } from "./types";
import { buildCollectWindows } from "./types";
import {
  collectTiktok,
  dateInMadridFromCreateTime,
  isTiktokConfigured,
  mapTiktokVideo,
  parseTiktokUserInfo,
  parseTiktokVideoList,
  resetTiktokTokenCache,
  TIKTOK_DAILY_VIEWS_NOTE,
  TIKTOK_FOLLOWER_SNAPSHOT_NOTE,
  TIKTOK_PERIOD_REACH_UNAVAILABLE,
  TIKTOK_USER_INFO_FIELDS,
  TIKTOK_VIDEO_FIELDS,
  TIKTOK_VIDEO_LIST_MAX_PAGES,
  TikTokApiError,
} from "./tiktok";

const TODAY = "2026-03-15";
const CLIENT_KEY = "client-key-value";
const CLIENT_SECRET = "client-secret-value";
const ACCESS_TOKEN = "access-token-value";
const TIKTOK_ENV = {
  TIKTOK_CLIENT_KEY: CLIENT_KEY,
  TIKTOK_CLIENT_SECRET: CLIENT_SECRET,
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

function tokenBody(accessToken = ACCESS_TOKEN): unknown {
  return {
    code: 0,
    message: "OK",
    data: { access_token: accessToken, expires_in: 86_400 },
  };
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
    since: addDays(TODAY, -2),
    windows: buildCollectWindows(TODAY),
    followersBaseline: null,
    fetchImpl,
    sleep: async () => {},
    timeoutMs: 1_000,
    log: () => {},
    ...overrides,
  };
}

function headerValue(init: RequestInit | undefined, name: string): string | null {
  if (!init?.headers) return null;
  const headers = new Headers(init.headers as HeadersInit);
  return headers.get(name);
}

function callsFor(calls: RecordedCall[], pathSuffix: string): RecordedCall[] {
  return calls.filter((call) => call.url.pathname.endsWith(pathSuffix));
}

beforeEach(() => {
  resetTiktokTokenCache();
});

describe("TikTok configuration", () => {
  test("requires TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET and never calls the network when missing", async () => {
    expect(isTiktokConfigured({})).toBe(false);
    expect(isTiktokConfigured({ TIKTOK_CLIENT_KEY: CLIENT_KEY })).toBe(false);
    expect(isTiktokConfigured({ TIKTOK_CLIENT_SECRET: CLIENT_SECRET })).toBe(
      false,
    );
    expect(
      isTiktokConfigured({
        TIKTOK_CLIENT_KEY: ` ${CLIENT_KEY} `,
        TIKTOK_CLIENT_SECRET: ` ${CLIENT_SECRET} `,
      }),
    ).toBe(true);

    let networkCalls = 0;
    const fetchImpl: FetchLike = async () => {
      networkCalls += 1;
      return jsonResponse(tokenBody());
    };
    await expect(collectTiktok({}, makeCtx(fetchImpl))).rejects.toThrow(
      /no configurada/,
    );
    expect(networkCalls).toBe(0);
  });
});

describe("TikTok OAuth token", () => {
  test("uses client_credentials when no refresh token is configured and caches the token in memory", async () => {
    const logs: string[] = [];
    const { fetchImpl, calls } = makeRouter((url) => {
      if (url.pathname.endsWith("/oauth2/token/")) {
        return jsonResponse(tokenBody());
      }
      if (url.pathname.endsWith("/user/info/")) {
        return jsonResponse({
          code: 0,
          message: "OK",
          data: {
            user: {
              follower_count: 502_000,
              likes_count: 12_000_000,
              video_count: 320,
            },
          },
        });
      }
      return jsonResponse({ code: 0, message: "OK", data: { videos: [] } });
    });

    const ctx = makeCtx(fetchImpl, { log: (m) => logs.push(m) });
    const collection = await collectTiktok(TIKTOK_ENV, ctx);
    await collectTiktok(TIKTOK_ENV, makeCtx(fetchImpl, { log: (m) => logs.push(m) }));

    const tokenCalls = callsFor(calls, "/oauth2/token/");
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0].init?.method).toBe("POST");
    expect(headerValue(tokenCalls[0].init, "content-type")).toBe(
      "application/json",
    );
    const requestBody = JSON.parse(String(tokenCalls[0].init?.body)) as Record<
      string,
      string
    >;
    expect(requestBody).toEqual({
      app_id: CLIENT_KEY,
      secret: CLIENT_SECRET,
      grant_type: "client_credentials",
    });

    const userInfoCalls = callsFor(calls, "/user/info/");
    expect(userInfoCalls).toHaveLength(2);
    expect(headerValue(userInfoCalls[0].init, "access-token")).toBe(
      ACCESS_TOKEN,
    );
    expect(userInfoCalls[0].url.searchParams.get("fields")).toBe(
      TIKTOK_USER_INFO_FIELDS,
    );
    const videoListCalls = callsFor(calls, "/video/list/");
    expect(videoListCalls).toHaveLength(2);
    expect(headerValue(videoListCalls[0].init, "access-token")).toBe(
      ACCESS_TOKEN,
    );
    expect(videoListCalls[0].url.searchParams.get("fields")).toBe(
      TIKTOK_VIDEO_FIELDS,
    );
    // Secrets and access token are never logged.
    expect(logs.join("\n")).not.toContain(CLIENT_SECRET);
    expect(logs.join("\n")).not.toContain(ACCESS_TOKEN);

    // Follower snapshot for today only; earlier days and every daily views stay null.
    const today = collection.daily.find((row) => row.day === TODAY);
    expect(today?.followers).toBe(502_000);
    expect(today?.views).toBeNull();
    for (const row of collection.daily) {
      expect(row.views).toBeNull();
      if (row.day !== TODAY) expect(row.followers).toBeNull();
    }
    expect(collection.notes).toContain(TIKTOK_DAILY_VIEWS_NOTE);
    expect(collection.notes).toContain(TIKTOK_FOLLOWER_SNAPSHOT_NOTE);
    expect(collection.notes).toContain(TIKTOK_PERIOD_REACH_UNAVAILABLE);
    expect(collection.periodReach.every((row) => row.reach === null)).toBe(
      true,
    );
  });

  test("uses refresh_token grant when TIKTOK_REFRESH_TOKEN is configured", async () => {
    const { fetchImpl, calls } = makeRouter((url) => {
      if (url.pathname.endsWith("/oauth2/token/")) {
        return jsonResponse(tokenBody());
      }
      if (url.pathname.endsWith("/user/info/")) {
        return jsonResponse({
          code: 0,
          message: "OK",
          data: { follower_count: 100, likes_count: 1, video_count: 2 },
        });
      }
      return jsonResponse({ code: 0, message: "OK", data: { list: [] } });
    });

    await collectTiktok(
      { ...TIKTOK_ENV, TIKTOK_REFRESH_TOKEN: "refresh-token-value" },
      makeCtx(fetchImpl),
    );
    const tokenCall = callsFor(calls, "/oauth2/token/")[0];
    const requestBody = JSON.parse(String(tokenCall.init?.body)) as Record<
      string,
      string
    >;
    expect(requestBody).toEqual({
      app_id: CLIENT_KEY,
      secret: CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: "refresh-token-value",
    });
  });
});

describe("TikTok mapping", () => {
  test("parseTiktokUserInfo handles nested and flat data envelopes", () => {
    expect(
      parseTiktokUserInfo({
        code: 0,
        data: {
          user: {
            follower_count: 502_000,
            likes_count: 12_345,
            video_count: 320,
          },
        },
      }),
    ).toEqual({
      followerCount: 502_000,
      likesCount: 12_345,
      videoCount: 320,
    });
    expect(
      parseTiktokUserInfo({
        code: 0,
        data: { follower_count: "42" },
      }),
    ).toEqual({
      followerCount: 42,
      likesCount: null,
      videoCount: null,
    });
    expect(parseTiktokUserInfo({ code: 0, data: {} })).toEqual({
      followerCount: null,
      likesCount: null,
      videoCount: null,
    });
  });

  test("dateInMadridFromCreateTime converts Unix seconds using Europe/Madrid and rejects invalid input", () => {
    // 2026-03-14T23:30:00Z is already 2026-03-15 00:30 in Madrid (CET, UTC+1).
    const crossing = Math.floor(Date.parse("2026-03-14T23:30:00Z") / 1000);
    expect(dateInMadridFromCreateTime(crossing)).toBe("2026-03-15");
    expect(dateInMadridFromCreateTime(String(crossing))).toBe("2026-03-15");
    expect(dateInMadridFromCreateTime(crossing * 1000)).toBe("2026-03-15");
    expect(dateInMadridFromCreateTime(undefined)).toBeNull();
    expect(dateInMadridFromCreateTime(0)).toBeNull();
    expect(dateInMadridFromCreateTime("not-a-date")).toBeNull();
  });

  test("mapTiktokVideo maps fields and preserves nulls when the API omits them", () => {
    const complete = mapTiktokVideo({
      item_id: "tt-1",
      title: "  Vídeo de prueba  ",
      view_count: 1000,
      like_count: 100,
      comment_count: 10,
      share_count: 5,
      create_time: Math.floor(Date.parse("2026-03-14T10:00:00Z") / 1000),
      cover_image_url: "https://cdn.example/cover.jpg",
      share_url: "https://www.tiktok.com/@kncelados/video/1",
    });
    expect(complete).toEqual({
      platform: "tiktok",
      postId: "tt-1",
      type: "short",
      title: "Vídeo de prueba",
      publishedAt: "2026-03-14",
      thumbnailUrl: "https://cdn.example/cover.jpg",
      url: "https://www.tiktok.com/@kncelados/video/1",
      views: 1000,
      likes: 100,
      comments: 10,
      shares: 5,
      engagementRate: 11.5,
    });

    const sparse = mapTiktokVideo({
      item_id: "tt-2",
      create_time: Math.floor(Date.parse("2026-03-13T10:00:00Z") / 1000),
    });
    expect(sparse).toEqual({
      platform: "tiktok",
      postId: "tt-2",
      type: "short",
      title: null,
      publishedAt: "2026-03-13",
      thumbnailUrl: null,
      url: null,
      views: null,
      likes: null,
      comments: null,
      shares: null,
      engagementRate: null,
    });

    expect(
      mapTiktokVideo({
        item_id: "tt-3",
        view_count: 0,
        like_count: 2,
      })?.engagementRate,
    ).toBeNull();
    expect(mapTiktokVideo({ title: "sin id" })).toBeNull();
  });

  test("parseTiktokVideoList supports list/videos containers and cursor metadata", () => {
    const page = parseTiktokVideoList({
      code: 0,
      data: {
        list: [{ item_id: "a" }, null, "bad", { item_id: "b" }],
        cursor: 123,
        has_more: true,
      },
    });
    expect(page.videos).toHaveLength(2);
    expect(page.cursor).toBe("123");
    expect(page.hasMore).toBe(true);

    const lastPage = parseTiktokVideoList({
      code: 0,
      data: { videos: [{ item_id: "c" }], has_more: false },
    });
    expect(lastPage.videos).toHaveLength(1);
    expect(lastPage.cursor).toBeNull();
    expect(lastPage.hasMore).toBe(false);
  });
});

describe("TikTok collector", () => {
  test("paginates video/list and maps videos to StoredPostRow with Europe/Madrid dates", async () => {
    const pageOneVideo = {
      item_id: "tt-1",
      title: "Vídeo uno",
      view_count: 1000,
      like_count: 100,
      comment_count: 10,
      share_count: 5,
      // 2026-03-14T23:30:00Z -> 2026-03-15 in Madrid.
      create_time: Math.floor(Date.parse("2026-03-14T23:30:00Z") / 1000),
      cover_image_url: "https://cdn.example/1.jpg",
      share_url: "https://www.tiktok.com/@kncelados/video/1",
    };
    const pageTwoRecentVideo = {
      item_id: "tt-2",
      title: "Vídeo dos",
      view_count: 500,
      like_count: 50,
      comment_count: 5,
      share_count: 2,
      create_time: Math.floor(Date.parse("2026-03-13T10:00:00Z") / 1000),
    };
    const oldVideo = {
      item_id: "tt-old",
      title: "Antiguo",
      view_count: 999_999,
      create_time: Math.floor(Date.parse("2025-01-01T10:00:00Z") / 1000),
    };

    const { fetchImpl, calls } = makeRouter((url) => {
      if (url.pathname.endsWith("/oauth2/token/")) {
        return jsonResponse(tokenBody());
      }
      if (url.pathname.endsWith("/user/info/")) {
        return jsonResponse({
          code: 0,
          message: "OK",
          data: { follower_count: 502_000 },
        });
      }
      const cursor = url.searchParams.get("cursor");
      if (cursor === "next-page") {
        return jsonResponse({
          code: 0,
          message: "OK",
          data: {
            videos: [pageTwoRecentVideo, oldVideo],
            has_more: false,
          },
        });
      }
      return jsonResponse({
        code: 0,
        message: "OK",
        data: {
          videos: [pageOneVideo],
          cursor: "next-page",
          has_more: true,
        },
      });
    });

    const collection = await collectTiktok(
      TIKTOK_ENV,
      makeCtx(fetchImpl, { since: addDays(TODAY, -4) }),
    );

    const videoListCalls = callsFor(calls, "/video/list/");
    expect(videoListCalls).toHaveLength(2);
    expect(videoListCalls[0].url.searchParams.get("cursor")).toBeNull();
    expect(videoListCalls[1].url.searchParams.get("cursor")).toBe("next-page");
    expect(videoListCalls[0].url.searchParams.get("fields")).toBe(
      TIKTOK_VIDEO_FIELDS,
    );

    expect(collection.posts).toHaveLength(2);
    const first = collection.posts.find((post) => post.postId === "tt-1");
    expect(first).toMatchObject({
      platform: "tiktok",
      postId: "tt-1",
      type: "short",
      title: "Vídeo uno",
      publishedAt: "2026-03-15",
      thumbnailUrl: "https://cdn.example/1.jpg",
      url: "https://www.tiktok.com/@kncelados/video/1",
      views: 1000,
      likes: 100,
      comments: 10,
      shares: 5,
    });
    const second = collection.posts.find((post) => post.postId === "tt-2");
    expect(second).toMatchObject({
      publishedAt: "2026-03-13",
      thumbnailUrl: null,
      url: null,
    });
    expect(collection.posts.some((post) => post.postId === "tt-old")).toBe(
      false,
    );

    // Daily views are never synthesized from per-video totals.
    for (const row of collection.daily) {
      expect(row.views).toBeNull();
    }
    const today = collection.daily.find((row) => row.day === TODAY);
    expect(today?.followers).toBe(502_000);
    expect(today?.posts).toBe(1);
    const previous = collection.daily.find((row) => row.day === "2026-03-13");
    expect(previous?.followers).toBeNull();
    expect(previous?.posts).toBe(1);

    // Period extras sum real per-video accumulations for videos published in the window.
    const sevenDay = collection.periodExtras.find(
      (row) => row.fromDate === "2026-03-09" && row.toDate === TODAY,
    );
    expect(sevenDay?.extras).toMatchObject({
      views: 1500,
      likes: 150,
      comments: 15,
      shares: 7,
      profileVisits: null,
      avgWatchTime: null,
      completionRate: null,
    });
    expect(sevenDay?.extras.engagementRate).toBeCloseTo(
      ((150 + 15 + 7) / 1500) * 100,
      6,
    );
  });

  test("a sub-call failure returns partial data with an honest note instead of fabricating numbers", async () => {
    const { fetchImpl } = makeRouter((url) => {
      if (url.pathname.endsWith("/oauth2/token/")) {
        return jsonResponse(tokenBody());
      }
      if (url.pathname.endsWith("/user/info/")) {
        return jsonResponse({ code: 40001, message: "permission denied" }, 400);
      }
      return jsonResponse({
        code: 0,
        message: "OK",
        data: {
          videos: [
            {
              item_id: "tt-1",
              title: "Solo vídeo",
              view_count: 10,
              create_time: Math.floor(
                Date.parse("2026-03-14T10:00:00Z") / 1000,
              ),
            },
          ],
          has_more: false,
        },
      });
    });

    const collection = await collectTiktok(TIKTOK_ENV, makeCtx(fetchImpl));
    expect(collection.posts).toHaveLength(1);
    const today = collection.daily.find((row) => row.day === TODAY);
    expect(today?.followers).toBeNull();
    expect(today?.views).toBeNull();
    expect(collection.notes.some((note) => note.includes("Recolecta parcial: user/info falló"))).toBe(true);

    // Reverse case: video/list fails but the follower snapshot is still stored.
    resetTiktokTokenCache();
    const reverse = makeRouter((url) => {
      if (url.pathname.endsWith("/oauth2/token/")) {
        return jsonResponse(tokenBody());
      }
      if (url.pathname.endsWith("/user/info/")) {
        return jsonResponse({
          code: 0,
          message: "OK",
          data: { follower_count: 777 },
        });
      }
      return jsonResponse({ code: 40002, message: "video list error" }, 400);
    });
    const partial = await collectTiktok(
      TIKTOK_ENV,
      makeCtx(reverse.fetchImpl),
    );
    expect(partial.posts).toHaveLength(0);
    expect(partial.daily.find((row) => row.day === TODAY)?.followers).toBe(777);
    expect(
      partial.notes.some((note) =>
        note.includes("Recolecta parcial: video/list falló"),
      ),
    ).toBe(true);
  });

  test("throws when both sub-calls fail", async () => {
    const { fetchImpl } = makeRouter((url) => {
      if (url.pathname.endsWith("/oauth2/token/")) {
        return jsonResponse(tokenBody());
      }
      return jsonResponse({ code: 40000, message: "bad request" }, 400);
    });
    await expect(collectTiktok(TIKTOK_ENV, makeCtx(fetchImpl))).rejects.toThrow(
      /user\/info falló.*video\/list falló/,
    );
  });

  test("pagination stops at the page cap and records a truncation note", async () => {
    let page = 0;
    const { fetchImpl, calls } = makeRouter((url) => {
      if (url.pathname.endsWith("/oauth2/token/")) {
        return jsonResponse(tokenBody());
      }
      if (url.pathname.endsWith("/user/info/")) {
        return jsonResponse({
          code: 0,
          message: "OK",
          data: { follower_count: 1 },
        });
      }
      page += 1;
      return jsonResponse({
        code: 0,
        message: "OK",
        data: {
          videos: [],
          cursor: `cursor-${page}`,
          has_more: true,
        },
      });
    });

    const collection = await collectTiktok(TIKTOK_ENV, makeCtx(fetchImpl));
    expect(callsFor(calls, "/video/list/")).toHaveLength(
      TIKTOK_VIDEO_LIST_MAX_PAGES,
    );
    expect(
      collection.notes.some((note) => note.includes("límite de 20 páginas")),
    ).toBe(true);
  });

  test("HTTP 401 is not retried and surfaces as an auth error", async () => {
    let sleepCalls = 0;
    const { fetchImpl, calls } = makeRouter((url) => {
      if (url.pathname.endsWith("/oauth2/token/")) {
        return jsonResponse(tokenBody());
      }
      if (url.pathname.endsWith("/user/info/")) {
        return jsonResponse({ code: 40100, message: "invalid token" }, 401);
      }
      return jsonResponse({ code: 0, message: "OK", data: { videos: [] } });
    });

    let error: unknown = null;
    try {
      await collectTiktok(
        TIKTOK_ENV,
        makeCtx(fetchImpl, {
          sleep: async () => {
            sleepCalls += 1;
          },
        }),
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(TikTokApiError);
    expect((error as TikTokApiError).status).toBe(401);
    expect(callsFor(calls, "/user/info/")).toHaveLength(1);
    expect(callsFor(calls, "/video/list/")).toHaveLength(0);
    expect(sleepCalls).toBe(0);
  });

  test("HTTP 429 and 5xx retry once through the shared helper (no retry storm)", async () => {
    for (const status of [429, 503]) {
      resetTiktokTokenCache();
      let sleepCalls = 0;
      const { fetchImpl, calls } = makeRouter((url) => {
        if (url.pathname.endsWith("/oauth2/token/")) {
          return jsonResponse(
            { code: status, message: `upstream ${status}` },
            status,
          );
        }
        return jsonResponse(tokenBody());
      });

      let error: unknown = null;
      try {
        await collectTiktok(
          TIKTOK_ENV,
          makeCtx(fetchImpl, {
            sleep: async () => {
              sleepCalls += 1;
            },
          }),
        );
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(TikTokApiError);
      expect((error as TikTokApiError).status).toBe(status);
      expect(callsFor(calls, "/oauth2/token/")).toHaveLength(2);
      expect(sleepCalls).toBe(1);
      expect(callsFor(calls, "/user/info/")).toHaveLength(0);
    }
  });
});
