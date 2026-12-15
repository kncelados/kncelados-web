/**
 * YouTube collector: Data API v3 + Analytics API v2.
 *
 * OAuth: `GOOGLE_REFRESH_TOKEN` is the long-lived credential; the short-lived
 * access token is obtained from https://oauth2.googleapis.com/token and cached
 * in memory per process (never persisted, never logged).
 *
 * Real API verified on 2026-12-15 (read-only probe of the kncelados channel;
 * see `docs/analytics-env-fase4.md` §5 bis). Documented assumptions:
 * - `subscriberCount` from Data API v3 is rounded to 3 significant digits by
 *   YouTube (documented platform behaviour); it is stored as returned.
 * - Daily subscriber totals are derived from today's snapshot by walking
 *   backwards with the Analytics `subscribersGained - subscribersLost` net
 *   change of each day. Analytics lags 2-3 days, so the newest days have no
 *   Analytics row: their metrics stay `null` (never 0) and the backward walk
 *   carries the last known total (the snapshot itself is rounded to 3
 *   significant digits, so the lag sits below the rounding granularity).
 * - Shorts vs long-form split uses the `creatorContentType` DIMENSION
 *   (`dimensions=day,creatorContentType` for days, `dimensions=creatorContentType`
 *   for a window). Parsing the value in `filters` (`creatorContentType==SHORTS`)
 *   is rejected with HTTP 400 "Invalid value (SHORTS)". Verified values are
 *   `shorts` and `videoOnDemand`; any other non-empty value (for example
 *   `liveStream`) is counted as long-form so both buckets always add up to the
 *   channel total. A missing bucket on a given day is stored as `null`, not 0.
 * - Impressions and thumbnail CTR live only in the Reporting API bulk reports
 *   (`channel_reach_basic_a1` / `channel_reach_combined_a1`), which need their
 *   own scheduled job. The Analytics API answers HTTP 400 "Unknown identifier"
 *   for `impressions` / `impressionsCtr`. They are deferred and reported as
 *   `impressions: pendiente (informes masivos)`.
 * - `dimensions=country` is not a supported query (HTTP 400 "The query is not
 *   supported"), so country demographics are skipped with a status note; they
 *   are never invented or derived.
 * - A video is a Short when its ISO-8601 duration is ≤ 180 s. YouTube Shorts
 *   can be up to 3 minutes long, so the 60 s rule of thumb is not used.
 */

import { createHash } from "node:crypto";
import { YOUTUBE_DEMOGRAPHICS_NOTE } from "../availability";
import { addDays, eachDay } from "../period";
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
export const YOUTUBE_COUNTRY_UNAVAILABLE_MESSAGE = YOUTUBE_DEMOGRAPHICS_NOTE;
/** YouTube Shorts can be up to 3 minutes long (documented assumption). */
export const YOUTUBE_SHORTS_MAX_DURATION_SECONDS = 180;
/** Hard cap for the uploads playlist pagination (50 items per page). */
export const YOUTUBE_UPLOADS_MAX_PAGES = 20;
export const YOUTUBE_UPLOADS_PAGE_SIZE = 50;
/** `videos.list` accepts at most 50 ids per request. */
export const YOUTUBE_VIDEOS_BATCH_SIZE = 50;
/** Only posts published within this window are (re)fetched and stored. */
export const YOUTUBE_POSTS_LOOKBACK_DAYS = 90;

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

function itemsArray(body: unknown): unknown[] {
  if (!body || typeof body !== "object") return [];
  const items = (body as { items?: unknown }).items;
  return Array.isArray(items) ? items : [];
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
// Creator content type: Shorts vs long-form
// ---------------------------------------------------------------------------

export type YoutubeContentBucket = "shorts" | "long";

/**
 * Classifies the raw `creatorContentType` dimension value.
 * Verified values (2026-12-15): `shorts` and `videoOnDemand`. Any other
 * non-empty value (`liveStream`, future values) counts as long-form so that
 * `shorts + long` always equals the channel total.
 */
export function youtubeContentBucket(value: unknown): YoutubeContentBucket | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (normalized.length === 0) return null;
  return normalized.toLowerCase() === "shorts" ? "shorts" : "long";
}

interface BucketTotals {
  views: number | null;
  minutes: number | null;
}

interface DayBuckets {
  shorts: BucketTotals;
  long: BucketTotals;
}

function emptyBuckets(): DayBuckets {
  return {
    shorts: { views: null, minutes: null },
    long: { views: null, minutes: null },
  };
}

function sumNullable(left: number | null, right: number | null): number | null {
  if (left === null) return right;
  if (right === null) return left;
  return left + right;
}

function addToBucket(
  target: BucketTotals,
  views: number | null,
  minutes: number | null,
): void {
  target.views = sumNullable(target.views, views);
  target.minutes = sumNullable(target.minutes, minutes);
}

/** Groups a `creatorContentType` table (with or without `day`) by bucket. */
export function bucketTotalsByDay(
  rows: readonly AnalyticsRow[],
  includeDay: boolean,
): {
  byDay: Map<IsoDate, DayBuckets>;
  totals: DayBuckets;
} {
  const byDay = new Map<IsoDate, DayBuckets>();
  const totals = emptyBuckets();
  for (const row of rows) {
    const bucket = youtubeContentBucket(row.creatorContentType);
    if (bucket === null) continue;
    const views = rowNumber(row, "views");
    const minutes = rowNumber(row, "estimatedMinutesWatched");
    addToBucket(bucket === "shorts" ? totals.shorts : totals.long, views, minutes);
    if (!includeDay) continue;
    const day = row.day;
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    let entry = byDay.get(day);
    if (!entry) {
      entry = emptyBuckets();
      byDay.set(day, entry);
    }
    addToBucket(bucket === "shorts" ? entry.shorts : entry.long, views, minutes);
  }
  return { byDay, totals };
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

/** Shorts are videos up to 3 minutes long (YouTube Shorts limit). */
export function youtubeTypeFromDuration(seconds: number | null): PostType {
  if (seconds === null) return "video";
  return seconds <= YOUTUBE_SHORTS_MAX_DURATION_SECONDS ? "short" : "video";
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
// Demographics label mapping
// ---------------------------------------------------------------------------

/**
 * Mapping table (raw Analytics label -> stored label, verified 2026-12-15):
 *
 *   ageGroup:  age13-17 -> 13-17 · age18-24 -> 18-24 · age25-34 -> 25-34 ·
 *              age35-44 -> 35-44 · age45-54 -> 45-54 · age55-64 -> 55-64 ·
 *              age65-   -> 65+   (the `age` prefix is stripped and the
 *              open-ended `65-` bucket becomes `65+`)
 *   gender:    male -> Hombres · female -> Mujeres ·
 *              genderUserSpecified -> Sin especificar
 *
 * Any other label is stored trimmed and unchanged; shares are never
 * renormalised (the API already returns percentages 0..100).
 */
export function mapYoutubeAgeLabel(raw: string): string {
  const trimmed = raw.trim();
  const stripped = trimmed.toLowerCase().startsWith("age")
    ? trimmed.slice(3).trim()
    : trimmed;
  if (/^\d+\s*-$/.test(stripped)) {
    return `${stripped.replace(/[\s-]+$/, "")}+`;
  }
  return stripped;
}

export function mapYoutubeGenderLabel(raw: string): string {
  const trimmed = raw.trim();
  switch (trimmed.toLowerCase()) {
    case "male":
      return "Hombres";
    case "female":
      return "Mujeres";
    case "genderuserspecified":
      return "Sin especificar";
    default:
      return trimmed;
  }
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

const SPLIT_METRICS = ["views", "estimatedMinutesWatched"];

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

function hoursFromMinutes(minutes: number | null): number | null {
  return minutes === null ? null : minutes / 60;
}

interface UploadItem {
  videoId: string;
  publishedAt: IsoDate | null;
}

function parseUploadItem(item: unknown): UploadItem | null {
  if (!item || typeof item !== "object") return null;
  const record = item as {
    contentDetails?: { videoId?: unknown; videoPublishedAt?: unknown };
    snippet?: { resourceId?: { videoId?: unknown }; publishedAt?: unknown };
  };
  const videoId =
    stringValue(record.contentDetails?.videoId) ??
    stringValue(record.snippet?.resourceId?.videoId);
  if (!videoId) return null;
  const publishedRaw =
    stringValue(record.contentDetails?.videoPublishedAt) ??
    stringValue(record.snippet?.publishedAt);
  const publishedAt =
    publishedRaw && /^\d{4}-\d{2}-\d{2}/.test(publishedRaw)
      ? publishedRaw.slice(0, 10)
      : null;
  return { videoId, publishedAt };
}

/**
 * Walks the uploads playlist (newest first) until an item is older than
 * `windowStart`, a page has no `nextPageToken` or the page cap is reached.
 * Returns the video ids inside the window plus a truncation flag.
 */
async function fetchUploadVideoIds(
  ctx: PlatformCollectContext,
  token: string,
  playlistId: string,
  windowStart: IsoDate,
): Promise<{ videoIds: string[]; truncated: boolean }> {
  const videoIds: string[] = [];
  const seen = new Set<string>();
  let pageToken: string | null = null;
  let pages = 0;
  let truncated = false;
  let reachedWindowStart = false;

  while (!reachedWindowStart) {
    if (pages >= YOUTUBE_UPLOADS_MAX_PAGES) {
      if (pageToken !== null) truncated = true;
      break;
    }
    const playlistUrl = buildUrl(YOUTUBE_DATA_API_BASE, "/playlistItems", {
      part: "snippet,contentDetails",
      playlistId,
      maxResults: String(YOUTUBE_UPLOADS_PAGE_SIZE),
      pageToken: pageToken ?? undefined,
    });
    const body = await requestGoogleJson(
      ctx,
      token,
      playlistUrl,
      "YouTube Data",
    );
    pages += 1;
    for (const raw of itemsArray(body)) {
      const item = parseUploadItem(raw);
      if (!item) continue;
      if (item.publishedAt !== null && item.publishedAt < windowStart) {
        // The uploads playlist is reverse-chronological: the rest is older.
        reachedWindowStart = true;
        break;
      }
      if (seen.has(item.videoId)) continue;
      seen.add(item.videoId);
      videoIds.push(item.videoId);
    }
    if (reachedWindowStart) break;
    const nextPageToken =
      body && typeof body === "object"
        ? stringValue((body as { nextPageToken?: unknown }).nextPageToken)
        : null;
    if (nextPageToken === null) break;
    pageToken = nextPageToken;
  }

  return { videoIds, truncated };
}

/** Fetches video details in batches of 50 (`videos.list` limit). */
async function fetchVideosByIds(
  ctx: PlatformCollectContext,
  token: string,
  videoIds: readonly string[],
): Promise<Record<string, unknown>[]> {
  const videos: Record<string, unknown>[] = [];
  for (let index = 0; index < videoIds.length; index += YOUTUBE_VIDEOS_BATCH_SIZE) {
    const batch = videoIds.slice(index, index + YOUTUBE_VIDEOS_BATCH_SIZE);
    const videosUrl = buildUrl(YOUTUBE_DATA_API_BASE, "/videos", {
      part: "snippet,statistics,contentDetails",
      id: batch.join(","),
    });
    const body = await requestGoogleJson(ctx, token, videosUrl, "YouTube Data");
    for (const item of itemsArray(body)) {
      if (item && typeof item === "object") {
        videos.push(item as Record<string, unknown>);
      }
    }
  }
  return videos;
}

export async function collectYoutube(
  env: CollectEnv,
  ctx: PlatformCollectContext,
): Promise<PlatformCollection> {
  const config = readYoutubeConfig(env);
  const collection = emptyCollection();
  const token = await getAccessToken(config, ctx);
  collection.notes.push(YOUTUBE_IMPRESSIONS_DEFERRED_MESSAGE);
  collection.notes.push(YOUTUBE_COUNTRY_UNAVAILABLE_MESSAGE);

  // 1) Channel snapshot (subscriberCount is rounded to 3 significant digits by
  //    YouTube) and uploads playlist, in a single Data API call.
  const channelUrl = buildUrl(YOUTUBE_DATA_API_BASE, "/channels", {
    part: "contentDetails,statistics",
    id: config.channelId,
  });
  const channelBody = await requestGoogleJson(
    ctx,
    token,
    channelUrl,
    "YouTube Data",
  );
  const firstChannel = itemsArray(channelBody)[0];
  if (!firstChannel || typeof firstChannel !== "object") {
    throw new YouTubeApiError(
      `YouTube Data: canal ${config.channelId} no encontrado`,
      200,
    );
  }
  const channelRecord = firstChannel as {
    statistics?: unknown;
    contentDetails?: { relatedPlaylists?: { uploads?: unknown } };
  };
  const channelStatistics =
    channelRecord.statistics && typeof channelRecord.statistics === "object"
      ? (channelRecord.statistics as Record<string, unknown>)
      : {};
  const subscriberSnapshot = numericString(channelStatistics.subscriberCount);
  const uploadsPlaylistId = stringValue(
    channelRecord.contentDetails?.relatedPlaylists?.uploads,
  );

  // 2) Posts: uploads playlist (paginated) + videos.list (batches of 50).
  const windowStart = addDays(ctx.today, -(YOUTUBE_POSTS_LOOKBACK_DAYS - 1));
  const postsById = new Map<string, StoredPostRow>();
  if (uploadsPlaylistId !== null) {
    const { videoIds, truncated } = await fetchUploadVideoIds(
      ctx,
      token,
      uploadsPlaylistId,
      windowStart,
    );
    if (truncated) {
      collection.notes.push(
        `publicaciones: se alcanzó el límite de ${YOUTUBE_UPLOADS_MAX_PAGES} páginas de la playlist de subidas; las más antiguas de los últimos ${YOUTUBE_POSTS_LOOKBACK_DAYS} días no se refrescan.`,
      );
    }
    const videos = await fetchVideosByIds(ctx, token, videoIds);
    for (const video of videos) {
      const post = mapYoutubeVideo(video);
      if (!post || post.publishedAt === null) continue;
      if (post.publishedAt < windowStart || post.publishedAt > ctx.today) continue;
      postsById.set(post.postId, post);
    }
  }
  collection.posts = [...postsById.values()];
  const postsByDate = new Map<IsoDate, number>();
  for (const post of collection.posts) {
    if (post.publishedAt === null) continue;
    postsByDate.set(post.publishedAt, (postsByDate.get(post.publishedAt) ?? 0) + 1);
  }

  // 3) Daily Analytics. YouTube Analytics has no 30-day window limit (probed
  //    2026-12-15: 90 and even 365 days with `dimensions=day` answer 200 in a
  //    single request), so no chunking is needed.
  const dailyRows = await queryAnalytics(ctx, token, {
    startDate: ctx.since,
    endDate: ctx.today,
    dimensions: "day",
    metrics: DAILY_ANALYTICS_METRICS,
  });
  const dailyByDay = indexByDay(dailyRows);

  // 4) Shorts vs long daily split: one query using the creatorContentType
  //    dimension (`filters=creatorContentType==SHORTS` is rejected with 400).
  const splitRows = await queryAnalytics(ctx, token, {
    startDate: ctx.since,
    endDate: ctx.today,
    dimensions: "day,creatorContentType",
    metrics: SPLIT_METRICS,
  });
  const splitByDay = bucketTotalsByDay(splitRows, true).byDay;

  // 5) Daily rows. Analytics lags 2-3 days, so the newest days have no
  //    Analytics row: their metric values stay null (never 0). Followers are
  //    derived from today's snapshot walking backwards with the net subscriber
  //    change of each day; days without a row carry the last known total.
  const dates = eachDay(
    ctx.since <= ctx.today ? ctx.since : ctx.today,
    ctx.today,
  );

  const followersByDay = new Map<IsoDate, number>();
  if (subscriberSnapshot !== null && dates.length > 0) {
    followersByDay.set(ctx.today, subscriberSnapshot);
    let total = subscriberSnapshot;
    let cursor = ctx.today;
    while (cursor > dates[0]) {
      const row = dailyByDay.get(cursor);
      const gained = rowNumber(row, "subscribersGained");
      const lost = rowNumber(row, "subscribersLost");
      const net = (gained ?? 0) - (lost ?? 0);
      total -= net;
      cursor = addDays(cursor, -1);
      followersByDay.set(cursor, total);
    }
  }

  collection.daily = dates.map((day): DailyMetricRow => {
    const row = dailyByDay.get(day);
    const split = splitByDay.get(day);
    const minutes = rowNumber(row, "estimatedMinutesWatched");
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
        watchHours: hoursFromMinutes(minutes),
        subscribersGained: rowNumber(row, "subscribersGained"),
        subscribersLost: rowNumber(row, "subscribersLost"),
        shortsViews: split?.shorts.views ?? null,
        longViews: split?.long.views ?? null,
        shortsWatchHours: hoursFromMinutes(split?.shorts.minutes ?? null),
        longWatchHours: hoursFromMinutes(split?.long.minutes ?? null),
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
  //    daily averages) plus the same window grouped by creatorContentType.
  const periodExtras: PeriodExtrasRow[] = [];
  for (const window of ctx.windows) {
    const totals = await queryAnalytics(ctx, token, {
      startDate: window.from,
      endDate: window.to,
      metrics: WINDOW_TOTAL_METRICS,
    });
    const totalsRow = totals[0];
    const split = await queryAnalytics(ctx, token, {
      startDate: window.from,
      endDate: window.to,
      dimensions: "creatorContentType",
      metrics: SPLIT_METRICS,
    });
    const buckets = bucketTotalsByDay(split, false).totals;
    periodExtras.push({
      platform: "youtube",
      fromDate: window.from,
      toDate: window.to,
      extras: {
        watchHours: hoursFromMinutes(
          rowNumber(totalsRow, "estimatedMinutesWatched"),
        ),
        avgViewDuration: rowNumber(totalsRow, "averageViewDuration"),
        audienceRetention: rowNumber(totalsRow, "averageViewPercentage"),
        likes: rowNumber(totalsRow, "likes"),
        comments: rowNumber(totalsRow, "comments"),
        shortsViews: buckets.shorts.views,
        longViews: buckets.long.views,
        shortsWatchHours: hoursFromMinutes(buckets.shorts.minutes),
        longWatchHours: hoursFromMinutes(buckets.long.minutes),
        // Reporting API bulk reports are deferred (see status note).
        impressions: null,
        thumbnailCtr: null,
      },
    });
  }
  collection.periodExtras = periodExtras;

  // 7) Demographics: ageGroup + gender for the last 30 days. `country` is not
  //    a supported query, so it is never requested (see status note).
  const demographicsStart = addDays(ctx.today, -29);
  const demographicQueries: Array<{
    dimension: string;
    kind: DemographicKind;
    mapLabel: (raw: string) => string;
  }> = [
    { dimension: "ageGroup", kind: "age", mapLabel: mapYoutubeAgeLabel },
    { dimension: "gender", kind: "gender", mapLabel: mapYoutubeGenderLabel },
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
      const raw =
        typeof rawLabel === "string" ? rawLabel.trim() : String(rawLabel ?? "");
      const label = raw.length > 0 ? query.mapLabel(raw) : "";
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
