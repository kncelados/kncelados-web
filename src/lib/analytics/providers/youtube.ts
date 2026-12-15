/**
 * YouTube collector: Data API v3 + Analytics API v2.
 *
 * OAuth: `GOOGLE_REFRESH_TOKEN` is the long-lived credential; the short-lived
 * access token is obtained from https://oauth2.googleapis.com/token and cached
 * in memory per process (never persisted, never logged).
 *
 * Notes / documented assumptions:
 * - `subscriberCount` from Data API v3 is rounded to 3 significant digits by
 *   YouTube (documented platform behaviour); it is stored as returned.
 * - Daily follower/subscriber totals are derived from the current snapshot by
 *   walking backwards with the Analytics `subscribersGained - subscribersLost`
 *   net change of each day (days without an Analytics row contribute 0).
 * - Impressions and thumbnail CTR live only in the Reporting API bulk reports
 *   (`channel_reach_basic_a1` / `channel_reach_combined_a1`), which need their
 *   own scheduled job. They are deferred and reported as
 *   `impressions: pendiente (informes masivos)`.
 * - Demographics store the raw API label (ISO country code, `ageXX-YY`,
 *   `male`/`female`) with shares 0..1 (API returns percentages 0..100).
 */

import { createHash } from "node:crypto";
import { addDays } from "../period";
import type {
  DailyMetricRow,
  DemographicKind,
  DemographicRow,
  PeriodExtrasRow,
  StoredPostRow,
} from "../store";
import type { IsoDate, PostType } from "../types";
import { fetchWithRetry } from "./http";
import {
  emptyCollection,
  readEnvString,
  type CollectEnv,
  type PlatformCollection,
  type PlatformCollectContext,
} from "./types";

export const YOUTUBE_OAUTH_URL = "https://oauth2.googleapis.com/token";
export const YOUTUBE_DATA_API_BASE = "https://www.googleapis.com/youtube/v3";
export const YOUTUBE_ANALYTICS_API_BASE =
  "https://youtubeanalytics.googleapis.com/v2";
export const YOUTUBE_TIMEOUT_MS = 15_000;
export const YOUTUBE_IMPRESSIONS_DEFERRED_MESSAGE =
  "impressions: pendiente (informes masivos)";

export interface YoutubeConfig {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  channelId: string;
}

export function readYoutubeConfig(env: CollectEnv): YoutubeConfig {
  return {
    refreshToken: readEnvString(env, "GOOGLE_REFRESH_TOKEN"),
    clientId: readEnvString(env, "GOOGLE_CLIENT_ID"),
    clientSecret: readEnvString(env, "GOOGLE_CLIENT_SECRET"),
    channelId: readEnvString(env, "YT_CHANNEL_ID"),
  };
}

export function isYoutubeConfigured(env: CollectEnv): boolean {
  const config = readYoutubeConfig(env);
  return Boolean(
    config.refreshToken &&
      config.clientId &&
      config.clientSecret &&
      config.channelId,
  );
}

// ---------------------------------------------------------------------------
// OAuth token cache (per process)
// ---------------------------------------------------------------------------

interface CachedToken {
  cacheKey: string;
  accessToken: string;
  expiresAtMs: number;
}

const TOKEN_EXPIRY_MARGIN_MS = 60_000;
let tokenCache: CachedToken | null = null;

/** Test helper: clears the in-memory access token cache. */
export function resetYoutubeTokenCache(): void {
  tokenCache = null;
}

function tokenCacheKey(config: YoutubeConfig): string {
  return createHash("sha256")
    .update(`${config.clientId}\n${config.clientSecret}\n${config.refreshToken}`)
    .digest("hex");
}

export class YouTubeApiError extends Error {
  readonly status: number;
  readonly reason: string | null;

  constructor(message: string, status: number, reason: string | null = null) {
    super(message);
    this.name = "YouTubeApiError";
    this.status = status;
    this.reason = reason;
  }
}

interface GoogleErrorPayload {
  error?: {
    message?: unknown;
    errors?: Array<{ reason?: unknown }>;
  };
}

function googleError(body: unknown): { message: string; reason: string | null } | null {
  if (!body || typeof body !== "object") return null;
  const error = (body as GoogleErrorPayload).error;
  if (!error || typeof error !== "object") return null;
  const message =
    typeof error.message === "string" && error.message.trim().length > 0
      ? error.message.trim()
      : "Error de la API de Google";
  const first = Array.isArray(error.errors) ? error.errors[0] : undefined;
  const reason =
    first && typeof first.reason === "string" ? first.reason : null;
  return { message, reason };
}

async function getAccessToken(
  config: YoutubeConfig,
  ctx: PlatformCollectContext,
): Promise<string> {
  const cacheKey = tokenCacheKey(config);
  const nowMs = Date.now();
  if (
    tokenCache &&
    tokenCache.cacheKey === cacheKey &&
    tokenCache.expiresAtMs - TOKEN_EXPIRY_MARGIN_MS > nowMs
  ) {
    return tokenCache.accessToken;
  }

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: config.refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  }).toString();

  const response = await fetchWithRetry(
    YOUTUBE_OAUTH_URL,
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body,
    },
    {
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      retries: 1,
      sleep: ctx.sleep,
      log: ctx.log,
      family: "YouTube OAuth",
    },
  );

  const text = await response.text();
  let payload: unknown = null;
  if (text.trim().length > 0) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const parsed = googleError(payload);
    throw new YouTubeApiError(
      `YouTube OAuth: ${parsed?.message ?? `HTTP ${response.status}`}`,
      response.status,
      parsed?.reason ?? null,
    );
  }

  const record =
    payload && typeof payload === "object"
      ? (payload as { access_token?: unknown; expires_in?: unknown })
      : {};
  const accessToken =
    typeof record.access_token === "string" ? record.access_token : "";
  if (!accessToken) {
    throw new YouTubeApiError("YouTube OAuth: respuesta sin access_token", 200);
  }
  const expiresInSeconds =
    typeof record.expires_in === "number" && Number.isFinite(record.expires_in)
      ? record.expires_in
      : 3600;
  tokenCache = {
    cacheKey,
    accessToken,
    expiresAtMs: Date.now() + expiresInSeconds * 1000,
  };
  return accessToken;
}

// ---------------------------------------------------------------------------
// API request helpers
// ---------------------------------------------------------------------------

function buildUrl(
  baseUrl: string,
  path: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(`${baseUrl}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

async function requestGoogleJson(
  ctx: PlatformCollectContext,
  token: string,
  url: string,
  familyLabel: string,
): Promise<unknown> {
  const response = await fetchWithRetry(
    url,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    },
    {
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      retries: 1,
      sleep: ctx.sleep,
      log: ctx.log,
      family: familyLabel,
    },
  );

  const text = await response.text();
  let payload: unknown = null;
  if (text.trim().length > 0) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const parsed = googleError(payload);
    const path = (() => {
      try {
        return new URL(url).pathname;
      } catch {
        return "request";
      }
    })();
    throw new YouTubeApiError(
      `${familyLabel} (${path}): ${parsed?.message ?? `HTTP ${response.status}`}`,
      response.status,
      parsed?.reason ?? null,
    );
  }
  return payload;
}

// ---------------------------------------------------------------------------
// Analytics table parsing
// ---------------------------------------------------------------------------

export type AnalyticsRow = Record<string, string | number>;

export function parseAnalyticsResponse(body: unknown): AnalyticsRow[] {
  if (!body || typeof body !== "object") return [];
  const record = body as { columnHeaders?: unknown; rows?: unknown };
  const headers = Array.isArray(record.columnHeaders)
    ? record.columnHeaders
        .map((header) =>
          header && typeof header === "object"
            ? (header as { name?: unknown }).name
            : undefined,
        )
        .filter((name): name is string => typeof name === "string")
    : [];
  const rows = Array.isArray(record.rows) ? record.rows : [];
  const result: AnalyticsRow[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const parsed: AnalyticsRow = {};
    headers.forEach((header, index) => {
      const value = row[index];
      if (typeof value === "number" || typeof value === "string") {
        parsed[header] = value;
      }
    });
    result.push(parsed);
  }
  return result;
}

function rowNumber(row: AnalyticsRow | undefined, key: string): number | null {
  if (!row) return null;
  const value = row[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

interface AnalyticsQueryInput {
  startDate: IsoDate;
  endDate: IsoDate;
  metrics: string[];
  dimensions?: string;
  filters?: string;
}

async function queryAnalytics(
  ctx: PlatformCollectContext,
  token: string,
  query: AnalyticsQueryInput,
): Promise<AnalyticsRow[]> {
  const url = buildUrl(YOUTUBE_ANALYTICS_API_BASE, "/reports", {
    ids: "channel==MINE",
    startDate: query.startDate,
    endDate: query.endDate,
    metrics: query.metrics.join(","),
    dimensions: query.dimensions,
    filters: query.filters,
  });
  const body = await requestGoogleJson(ctx, token, url, "YouTube Analytics");
  return parseAnalyticsResponse(body);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function numericString(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// ISO 8601 duration → seconds → Shorts vs long
// ---------------------------------------------------------------------------

export function parseIso8601Duration(value: string): number | null {
  if (typeof value !== "string") return null;
  const match =
    /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(
      value.trim(),
    );
  if (!match) return null;
  const days = match[1] ? Number(match[1]) : 0;
  const hours = match[2] ? Number(match[2]) : 0;
  const minutes = match[3] ? Number(match[3]) : 0;
  const seconds = match[4] ? Number(match[4]) : 0;
  if (![days, hours, minutes, seconds].every((part) => Number.isFinite(part))) {
    return null;
  }
  if (value.trim() === "P" || value.trim() === "PT") return null;
  return days * 86_400 + hours * 3_600 + minutes * 60 + seconds;
}

export function youtubeTypeFromDuration(seconds: number | null): PostType {
  if (seconds === null) return "video";
  return seconds <= 60 ? "short" : "video";
}

function pickThumbnail(snippet: unknown): string | null {
  if (!snippet || typeof snippet !== "object") return null;
  const thumbnails = (snippet as { thumbnails?: unknown }).thumbnails;
  if (!thumbnails || typeof thumbnails !== "object") return null;
  const record = thumbnails as Record<string, unknown>;
  for (const size of ["medium", "high", "default", "standard"]) {
    const entry = record[size];
    if (entry && typeof entry === "object") {
      const url = stringValue((entry as { url?: unknown }).url);
      if (url) return url;
    }
  }
  return null;
}

export function mapYoutubeVideo(video: Record<string, unknown>): StoredPostRow | null {
  const id = stringValue(video.id);
  if (!id) return null;
  const snippet =
    video.snippet && typeof video.snippet === "object"
      ? (video.snippet as Record<string, unknown>)
      : {};
  const statistics =
    video.statistics && typeof video.statistics === "object"
      ? (video.statistics as Record<string, unknown>)
      : {};
  const contentDetails =
    video.contentDetails && typeof video.contentDetails === "object"
      ? (video.contentDetails as Record<string, unknown>)
      : {};
  const publishedRaw = stringValue(snippet.publishedAt);
  const publishedAt =
    publishedRaw && /^\d{4}-\d{2}-\d{2}/.test(publishedRaw)
      ? publishedRaw.slice(0, 10)
      : null;
  const duration = parseIso8601Duration(
    typeof contentDetails.duration === "string" ? contentDetails.duration : "",
  );
  const type = youtubeTypeFromDuration(duration);
  const title = stringValue(snippet.title);
  const views = numericString(statistics.viewCount);
  const likes = numericString(statistics.likeCount);
  const comments = numericString(statistics.commentCount);
  const engagementRate =
    views !== null && views > 0 && (likes !== null || comments !== null)
      ? (((likes ?? 0) + (comments ?? 0)) / views) * 100
      : null;
  return {
    platform: "youtube",
    postId: id,
    type,
    title,
    publishedAt,
    thumbnailUrl: pickThumbnail(snippet),
    url:
      type === "short"
        ? `https://www.youtube.com/shorts/${id}`
        : `https://www.youtube.com/watch?v=${id}`,
    views,
    likes,
    comments,
    shares: null,
    engagementRate,
  };
}

// ---------------------------------------------------------------------------
// Collector
// ---------------------------------------------------------------------------

const DAILY_ANALYTICS_METRICS = [
  "views",
  "estimatedMinutesWatched",
  "averageViewDuration",
  "averageViewPercentage",
  "likes",
  "comments",
  "subscribersGained",
  "subscribersLost",
];

const WINDOW_TOTAL_METRICS = [
  "views",
  "estimatedMinutesWatched",
  "averageViewDuration",
  "averageViewPercentage",
  "likes",
  "comments",
];

function indexByDay(rows: AnalyticsRow[]): Map<IsoDate, AnalyticsRow> {
  const map = new Map<IsoDate, AnalyticsRow>();
  for (const row of rows) {
    const day = row.day;
    if (typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
      map.set(day, row);
    }
  }
  return map;
}

export async function collectYoutube(
  env: CollectEnv,
  ctx: PlatformCollectContext,
): Promise<PlatformCollection> {
  const config = readYoutubeConfig(env);
  const collection = emptyCollection();
  const token = await getAccessToken(config, ctx);
  collection.notes.push(YOUTUBE_IMPRESSIONS_DEFERRED_MESSAGE);

  // 1) Channel snapshot (subscriberCount rounded to 3 significant digits by YouTube).
  const statsUrl = buildUrl(YOUTUBE_DATA_API_BASE, "/channels", {
    part: "statistics",
    id: config.channelId,
  });
  const statsBody = await requestGoogleJson(ctx, token, statsUrl, "YouTube Data");
  const statsItems =
    statsBody && typeof statsBody === "object" && Array.isArray((statsBody as { items?: unknown }).items)
      ? ((statsBody as { items: unknown[] }).items)
      : [];
  const firstChannel = statsItems[0];
  if (!firstChannel || typeof firstChannel !== "object") {
    throw new YouTubeApiError(
      `YouTube Data: canal ${config.channelId} no encontrado`,
      200,
    );
  }
  const channelStatistics =
    (firstChannel as { statistics?: unknown }).statistics &&
    typeof (firstChannel as { statistics?: unknown }).statistics === "object"
      ? ((firstChannel as { statistics: Record<string, unknown> }).statistics)
      : {};
  const subscriberSnapshot = numericString(channelStatistics.subscriberCount);

  // 2) Uploads playlist -> playlist items -> videos.
  const uploadsUrl = buildUrl(YOUTUBE_DATA_API_BASE, "/channels", {
    part: "contentDetails",
    id: config.channelId,
  });
  const uploadsBody = await requestGoogleJson(ctx, token, uploadsUrl, "YouTube Data");
  const uploadsItems =
    uploadsBody && typeof uploadsBody === "object" && Array.isArray((uploadsBody as { items?: unknown }).items)
      ? ((uploadsBody as { items: unknown[] }).items)
      : [];
  const uploadsFirst = uploadsItems[0];
  const uploadsPlaylistId =
    uploadsFirst && typeof uploadsFirst === "object"
      ? stringValue(
          (
            (
              (uploadsFirst as { contentDetails?: { relatedPlaylists?: { uploads?: unknown } } })
                .contentDetails ?? {}
            ).relatedPlaylists ?? {}
          ).uploads,
        )
      : null;

  let videoIds: string[] = [];
  if (uploadsPlaylistId) {
    const playlistUrl = buildUrl(YOUTUBE_DATA_API_BASE, "/playlistItems", {
      part: "snippet,contentDetails",
      playlistId: uploadsPlaylistId,
      maxResults: "50",
    });
    const playlistBody = await requestGoogleJson(
      ctx,
      token,
      playlistUrl,
      "YouTube Data",
    );
    const playlistItems =
      playlistBody &&
      typeof playlistBody === "object" &&
      Array.isArray((playlistBody as { items?: unknown }).items)
        ? ((playlistBody as { items: unknown[] }).items)
        : [];
    videoIds = playlistItems
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const record = item as {
          contentDetails?: { videoId?: unknown };
          snippet?: { resourceId?: { videoId?: unknown } };
        };
        return (
          stringValue(record.contentDetails?.videoId) ??
          stringValue(record.snippet?.resourceId?.videoId)
        );
      })
      .filter((id): id is string => id !== null);
  }

  const windowStart = addDays(ctx.today, -89);
  const posts: StoredPostRow[] = [];
  if (videoIds.length > 0) {
    const videosUrl = buildUrl(YOUTUBE_DATA_API_BASE, "/videos", {
      part: "snippet,statistics,contentDetails",
      id: videoIds.slice(0, 50).join(","),
    });
    const videosBody = await requestGoogleJson(
      ctx,
      token,
      videosUrl,
      "YouTube Data",
    );
    const videosItems =
      videosBody &&
      typeof videosBody === "object" &&
      Array.isArray((videosBody as { items?: unknown }).items)
        ? ((videosBody as { items: unknown[] }).items)
        : [];
    for (const item of videosItems) {
      if (!item || typeof item !== "object") continue;
      const post = mapYoutubeVideo(item as Record<string, unknown>);
      if (!post || post.publishedAt === null) continue;
      if (post.publishedAt < windowStart || post.publishedAt > ctx.today) continue;
      posts.push(post);
    }
  }
  collection.posts = posts;
  const postsByDate = new Map<IsoDate, number>();
  for (const post of posts) {
    if (post.publishedAt === null) continue;
    postsByDate.set(post.publishedAt, (postsByDate.get(post.publishedAt) ?? 0) + 1);
  }

  // 3) Daily Analytics.
  const dailyRows = await queryAnalytics(ctx, token, {
    startDate: ctx.since,
    endDate: ctx.today,
    dimensions: "day",
    metrics: DAILY_ANALYTICS_METRICS,
  });
  const dailyByDay = indexByDay(dailyRows);

  // 4) Shorts vs long daily split (two filtered queries).
  const shortsRows = await queryAnalytics(ctx, token, {
    startDate: ctx.since,
    endDate: ctx.today,
    dimensions: "day",
    metrics: ["views", "estimatedMinutesWatched"],
    filters: "creatorContentType==SHORTS",
  });
  const longRows = await queryAnalytics(ctx, token, {
    startDate: ctx.since,
    endDate: ctx.today,
    dimensions: "day",
    metrics: ["views", "estimatedMinutesWatched"],
    filters: "creatorContentType==VIDEO_ON_DEMAND",
  });
  const shortsByDay = indexByDay(shortsRows);
  const longByDay = indexByDay(longRows);

  // 5) Daily rows, deriving followers backwards from the snapshot.
  const dateSet = new Set<IsoDate>([ctx.today, ...postsByDate.keys()]);
  for (const day of dailyByDay.keys()) dateSet.add(day);
  for (const day of shortsByDay.keys()) dateSet.add(day);
  for (const day of longByDay.keys()) dateSet.add(day);
  const dates = [...dateSet]
    .filter((day) => day >= ctx.since && day <= ctx.today)
    .sort();

  const followersByDay = new Map<IsoDate, number>();
  if (subscriberSnapshot !== null && dates.length > 0) {
    const minDate = dates[0];
    followersByDay.set(ctx.today, subscriberSnapshot);
    let total = subscriberSnapshot;
    let cursor = ctx.today;
    while (cursor > minDate) {
      const row = dailyByDay.get(cursor);
      const gained = rowNumber(row, "subscribersGained") ?? 0;
      const lost = rowNumber(row, "subscribersLost") ?? 0;
      total -= gained - lost;
      cursor = addDays(cursor, -1);
      followersByDay.set(cursor, total);
    }
  }

  collection.daily = dates.map((day): DailyMetricRow => {
    const row = dailyByDay.get(day);
    const shorts = shortsByDay.get(day);
    const long = longByDay.get(day);
    const minutes = rowNumber(row, "estimatedMinutesWatched");
    const shortsMinutes = rowNumber(shorts, "estimatedMinutesWatched");
    const longMinutes = rowNumber(long, "estimatedMinutesWatched");
    return {
      platform: "youtube",
      day,
      followers: followersByDay.get(day) ?? null,
      views: rowNumber(row, "views"),
      reach: null,
      posts: postsByDate.get(day) ?? 0,
      extras: {
        likes: rowNumber(row, "likes"),
        comments: rowNumber(row, "comments"),
        avgViewDuration: rowNumber(row, "averageViewDuration"),
        audienceRetention: rowNumber(row, "averageViewPercentage"),
        watchHours: minutes === null ? null : minutes / 60,
        subscribersGained: rowNumber(row, "subscribersGained"),
        subscribersLost: rowNumber(row, "subscribersLost"),
        shortsViews: rowNumber(shorts, "views"),
        longViews: rowNumber(long, "views"),
        shortsWatchHours:
          shortsMinutes === null ? null : shortsMinutes / 60,
        longWatchHours: longMinutes === null ? null : longMinutes / 60,
      },
    };
  });

  // YouTube Analytics has no unique-people reach; impressions are not reach.
  collection.periodReach = ctx.windows.map((window) => ({
    platform: "youtube",
    fromDate: window.from,
    toDate: window.to,
    reach: null,
  }));

  // 6) Period extras: exact source-windowed Analytics queries (never summed
  //    daily averages).
  const periodExtras: PeriodExtrasRow[] = [];
  for (const window of ctx.windows) {
    const totals = await queryAnalytics(ctx, token, {
      startDate: window.from,
      endDate: window.to,
      metrics: WINDOW_TOTAL_METRICS,
    });
    const totalsRow = totals[0];
    const windowMinutes = rowNumber(totalsRow, "estimatedMinutesWatched");
    const shorts = await queryAnalytics(ctx, token, {
      startDate: window.from,
      endDate: window.to,
      metrics: ["views", "estimatedMinutesWatched"],
      filters: "creatorContentType==SHORTS",
    });
    const long = await queryAnalytics(ctx, token, {
      startDate: window.from,
      endDate: window.to,
      metrics: ["views", "estimatedMinutesWatched"],
      filters: "creatorContentType==VIDEO_ON_DEMAND",
    });
    const shortsRow = shorts[0];
    const longRow = long[0];
    const shortsMinutes = rowNumber(shortsRow, "estimatedMinutesWatched");
    const longMinutes = rowNumber(longRow, "estimatedMinutesWatched");
    periodExtras.push({
      platform: "youtube",
      fromDate: window.from,
      toDate: window.to,
      extras: {
        watchHours: windowMinutes === null ? null : windowMinutes / 60,
        avgViewDuration: rowNumber(totalsRow, "averageViewDuration"),
        audienceRetention: rowNumber(totalsRow, "averageViewPercentage"),
        likes: rowNumber(totalsRow, "likes"),
        comments: rowNumber(totalsRow, "comments"),
        shortsViews: rowNumber(shortsRow, "views"),
        longViews: rowNumber(longRow, "views"),
        shortsWatchHours:
          shortsMinutes === null ? null : shortsMinutes / 60,
        longWatchHours: longMinutes === null ? null : longMinutes / 60,
        // Reporting API bulk reports are deferred (see status note).
        impressions: null,
        thumbnailCtr: null,
      },
    });
  }
  collection.periodExtras = periodExtras;

  // 7) Demographics: three Analytics queries for the last 30 days.
  const demographicsStart = addDays(ctx.today, -29);
  const demographicQueries: Array<{ dimension: string; kind: DemographicKind }> = [
    { dimension: "ageGroup", kind: "age" },
    { dimension: "gender", kind: "gender" },
    { dimension: "country", kind: "country" },
  ];
  const demographics: DemographicRow[] = [];
  for (const query of demographicQueries) {
    const rows = await queryAnalytics(ctx, token, {
      startDate: demographicsStart,
      endDate: ctx.today,
      dimensions: query.dimension,
      metrics: ["viewerPercentage"],
    });
    for (const row of rows) {
      const rawLabel = row[query.dimension];
      const label =
        typeof rawLabel === "string" ? rawLabel.trim() : String(rawLabel ?? "");
      const pct = rowNumber(row, "viewerPercentage");
      if (!label || pct === null || pct <= 0) continue;
      demographics.push({
        platform: "youtube",
        kind: query.kind,
        label,
        share: pct / 100,
      });
    }
  }
  collection.demographics = demographics;

  return collection;
}
