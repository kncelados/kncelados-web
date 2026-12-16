/**
 * TikTok collector: Business Accounts API v1.3 (organic "TikTok Accounts").
 *
 * Implemented endpoints (documented in `docs/analytics.md`):
 * - `POST /oauth2/token/` — `client_credentials` (or `refresh_token` when
 *   `TIKTOK_REFRESH_TOKEN` is set). Access token cached in memory per process,
 *   never persisted and never logged.
 * - `GET /user/info/` — current `follower_count` (also `likes_count` and
 *   `video_count` when present). Only today's follower snapshot is stored: the
 *   API does not give a historical daily follower series here, so earlier days
 *   stay `null` (never invented).
 * - `GET /video/list/` — paginated per-video accumulations (`item_id`, `title`,
 *   `view_count`, `like_count`, `comment_count`, `share_count`, `create_time`,
 *   `cover_image_url`, `share_url`) mapped to `StoredPostRow` with
 *   `type: "short"` and the publication date computed in Europe/Madrid.
 *
 * Integrity rules:
 * - No daily views series: `daily[].views` is always `null`. Per-video totals
 *   are never split/synthesized into daily rows.
 * - No aggregated reach: `periodReach[].reach` is always `null` (TikTok only
 *   exposes per-video reach and summing it would double-count users).
 * - Period extras (`views`, `likes`, `comments`, `shares`, `engagementRate`)
 *   are sums of the per-video accumulations for videos PUBLISHED inside each
 *   window; they are not daily insights. Metrics that need insight endpoints
 *   not queried here (`profileVisits`, `avgWatchTime`, `completionRate`) are
 *   stored `null` with an honest status note.
 * - Sub-call failures: if `user/info` or `video/list` fails but the other one
 *   succeeds, the collector returns the partial data and records an explicit
 *   "Recolecta parcial" note in the platform status message (the integration
 *   state vocabulary has no `partial` state). Auth failures and double
 *   failures throw so `collect.ts` marks the platform as `error`.
 */

import { createHash } from "node:crypto";
import { todayInMadrid } from "../format";
import { addDays, eachDay } from "../period";
import type {
  DailyMetricRow,
  PeriodExtrasRow,
  PeriodReachRow,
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

export const TIKTOK_API_BASE = "https://business-api.tiktok.com/open_api/v1.3";
export const TIKTOK_OAUTH_PATH = "/oauth2/token/";
export const TIKTOK_USER_INFO_PATH = "/user/info/";
export const TIKTOK_VIDEO_LIST_PATH = "/video/list/";
export const TIKTOK_TIMEOUT_MS = 15_000;
export const TIKTOK_POSTS_LOOKBACK_DAYS = 90;
/** Hard cap for `video/list` pagination to avoid runaway loops. */
export const TIKTOK_VIDEO_LIST_MAX_PAGES = 20;
export const TIKTOK_VIDEO_LIST_PAGE_SIZE = 20;
export const TIKTOK_USER_INFO_FIELDS =
  "follower_count,likes_count,video_count";
export const TIKTOK_VIDEO_FIELDS =
  "item_id,title,view_count,like_count,comment_count,share_count,create_time,cover_image_url,share_url";

export const TIKTOK_DAILY_VIEWS_NOTE =
  "Serie diaria de visualizaciones no disponible en la API de TikTok (solo acumulados por vídeo); se almacena null y nunca se reparte por días.";
export const TIKTOK_FOLLOWER_SNAPSHOT_NOTE =
  "Seguidores: instantánea de hoy (follower_count de user/info); la API no expone serie histórica diaria en esta colecta y los días anteriores quedan null.";
export const TIKTOK_PERIOD_REACH_UNAVAILABLE =
  "Alcance único por ventana no disponible en la API de TikTok (solo alcance por vídeo); se almacena null y se muestra —.";
export const TIKTOK_PERIOD_EXTRAS_NOTE =
  "Vistas e interacciones de periodo se suman de los acumulados por vídeo de los vídeos publicados en cada ventana; no es una serie diaria.";
export const TIKTOK_INSIGHTS_UNAVAILABLE_NOTE =
  "Visitas al perfil, tiempo medio de visualización y porcentaje de finalización quedan null: requieren endpoints de insights de la Business Accounts API no consultados en esta colecta.";

export interface TiktokConfig {
  clientKey: string;
  clientSecret: string;
  /** Optional long-lived refresh token; otherwise client_credentials is used. */
  refreshToken: string;
}

export function readTiktokConfig(env: CollectEnv): TiktokConfig {
  return {
    clientKey: readEnvString(env, "TIKTOK_CLIENT_KEY"),
    clientSecret: readEnvString(env, "TIKTOK_CLIENT_SECRET"),
    refreshToken: readEnvString(env, "TIKTOK_REFRESH_TOKEN"),
  };
}

function hasRequiredConfig(config: TiktokConfig): boolean {
  return Boolean(config.clientKey && config.clientSecret);
}

export function isTiktokConfigured(env: CollectEnv): boolean {
  return hasRequiredConfig(readTiktokConfig(env));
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
const DEFAULT_TOKEN_TTL_SECONDS = 86_400;
let tokenCache: CachedToken | null = null;

/** Test helper: clears the in-memory access token cache. */
export function resetTiktokTokenCache(): void {
  tokenCache = null;
}

function tokenCacheKey(config: TiktokConfig): string {
  return createHash("sha256")
    .update(
      `${config.clientKey}\n${config.clientSecret}\n${config.refreshToken}`,
    )
    .digest("hex");
}

export class TikTokApiError extends Error {
  readonly status: number | null;
  readonly code: number | string | null;

  constructor(
    message: string,
    status: number | null = null,
    code: number | string | null = null,
  ) {
    super(message);
    this.name = "TikTokApiError";
    this.status = status;
    this.code = code;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAuthError(error: unknown): boolean {
  return (
    error instanceof TikTokApiError &&
    (error.status === 401 || error.status === 403)
  );
}

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

function stringValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

interface TikTokErrorInfo {
  code: number | string | null;
  message: string;
}

/**
 * TikTok Business API signals errors both with HTTP status codes and with a
 * JSON envelope (`{ code: <non-zero>, message }` or `{ error: { code } }`).
 */
function parseTikTokError(body: unknown): TikTokErrorInfo | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const code = record.code;
  if (code !== undefined && code !== null) {
    const success = code === 0 || code === "0" || code === "";
    if (!success) {
      const message =
        stringValue(record.message) ??
        stringValue(record.msg) ??
        "Error de la API de TikTok";
      return {
        code:
          typeof code === "number" || typeof code === "string" ? code : null,
        message,
      };
    }
  }
  const error = record.error;
  if (error && typeof error === "object" && !Array.isArray(error)) {
    const nested = error as Record<string, unknown>;
    const nestedCode = nested.code;
    const success =
      nestedCode === undefined ||
      nestedCode === null ||
      nestedCode === "ok" ||
      nestedCode === "OK" ||
      nestedCode === 0 ||
      nestedCode === "0";
    if (!success) {
      return {
        code:
          typeof nestedCode === "number" || typeof nestedCode === "string"
            ? nestedCode
            : null,
        message:
          stringValue(nested.message) ??
          stringValue(record.message) ??
          "Error de la API de TikTok",
      };
    }
  }
  return null;
}

function buildTiktokUrl(
  path: string,
  params: Record<string, string | undefined> = {},
): string {
  const url = new URL(`${TIKTOK_API_BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

interface TikTokRequestOptions {
  method: "GET" | "POST";
  query?: Record<string, string | undefined>;
  body?: unknown;
  family?: string;
}

async function requestTiktokJson(
  ctx: PlatformCollectContext,
  path: string,
  accessToken: string | null,
  options: TikTokRequestOptions,
): Promise<unknown> {
  const family = options.family ?? "TikTok";
  const url = buildTiktokUrl(path, options.query);
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (accessToken !== null) headers["Access-Token"] = accessToken;
  let requestBody: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    requestBody = JSON.stringify(options.body);
  }

  const response = await fetchWithRetry(
    url,
    {
      method: options.method,
      headers,
      body: requestBody,
    },
    {
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      retries: 1,
      sleep: ctx.sleep,
      log: ctx.log,
      family,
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
    if (response.status === 401 || response.status === 403) {
      resetTiktokTokenCache();
    }
    const parsed = parseTikTokError(payload);
    throw new TikTokApiError(
      `${family} (${path}): ${parsed?.message ?? `HTTP ${response.status}`}`,
      response.status,
      parsed?.code ?? null,
    );
  }

  const apiError = parseTikTokError(payload);
  if (apiError) {
    throw new TikTokApiError(
      `${family} (${path}): ${apiError.message}`,
      response.status,
      apiError.code,
    );
  }

  return payload;
}

async function getAccessToken(
  config: TiktokConfig,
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

  const body: Record<string, string> = {
    app_id: config.clientKey,
    secret: config.clientSecret,
    grant_type: config.refreshToken ? "refresh_token" : "client_credentials",
  };
  if (config.refreshToken) body.refresh_token = config.refreshToken;

  const payload = await requestTiktokJson(ctx, TIKTOK_OAUTH_PATH, null, {
    method: "POST",
    body,
    family: "TikTok OAuth",
  });

  const record =
    payload && typeof payload === "object"
      ? (payload as { data?: unknown }).data
      : undefined;
  const data =
    record && typeof record === "object" && !Array.isArray(record)
      ? (record as Record<string, unknown>)
      : (payload as Record<string, unknown> | null);
  const accessToken = stringValue(data?.access_token);
  if (!accessToken) {
    throw new TikTokApiError(
      "TikTok OAuth: respuesta sin access_token",
      200,
    );
  }
  const expiresInSeconds = numberValue(data?.expires_in);
  const ttlSeconds =
    expiresInSeconds !== null && expiresInSeconds > 0
      ? expiresInSeconds
      : DEFAULT_TOKEN_TTL_SECONDS;
  tokenCache = {
    cacheKey,
    accessToken,
    expiresAtMs: Date.now() + ttlSeconds * 1000,
  };
  return accessToken;
}

// ---------------------------------------------------------------------------
// Domain mapping
// ---------------------------------------------------------------------------

/** Converts Unix seconds (or ms) from `create_time` to a Europe/Madrid day. */
export function dateInMadridFromCreateTime(value: unknown): IsoDate | null {
  const raw = numberValue(value);
  if (raw === null || raw <= 0) return null;
  const ms = raw > 1_000_000_000_000 ? raw : raw * 1000;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return todayInMadrid(date);
}

export interface TiktokUserInfo {
  followerCount: number | null;
  likesCount: number | null;
  videoCount: number | null;
}

export function parseTiktokUserInfo(body: unknown): TiktokUserInfo {
  const outer =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const data = outer.data;
  let candidate: Record<string, unknown> = {};
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const dataRecord = data as Record<string, unknown>;
    for (const key of ["user", "user_info", "userInfo"]) {
      const nested = dataRecord[key];
      if (nested && typeof nested === "object" && !Array.isArray(nested)) {
        candidate = nested as Record<string, unknown>;
        break;
      }
    }
    if (Object.keys(candidate).length === 0) candidate = dataRecord;
  }
  return {
    followerCount: numberValue(
      candidate.follower_count ?? candidate.followerCount,
    ),
    likesCount: numberValue(candidate.likes_count ?? candidate.likesCount),
    videoCount: numberValue(candidate.video_count ?? candidate.videoCount),
  };
}

function pickFirstNumber(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = numberValue(record[key]);
    if (value !== null) return value;
  }
  return null;
}

export function mapTiktokVideo(
  video: Record<string, unknown>,
): StoredPostRow | null {
  const id = stringValue(video.item_id) ?? stringValue(video.id);
  if (!id) return null;
  const views = pickFirstNumber(video, ["view_count", "viewCount"]);
  const likes = pickFirstNumber(video, ["like_count", "likeCount"]);
  const comments = pickFirstNumber(video, ["comment_count", "commentCount"]);
  const shares = pickFirstNumber(video, ["share_count", "shareCount"]);
  const interactionsKnown =
    likes !== null || comments !== null || shares !== null;
  const engagementRate =
    views !== null && views > 0 && interactionsKnown
      ? (((likes ?? 0) + (comments ?? 0) + (shares ?? 0)) / views) * 100
      : null;

  // TikTok videos are short-form content in the dashboard taxonomy.
  const type: PostType = "short";
  return {
    platform: "tiktok",
    postId: id,
    type,
    title: stringValue(video.title),
    publishedAt: dateInMadridFromCreateTime(video.create_time),
    thumbnailUrl:
      stringValue(video.cover_image_url) ??
      stringValue(video.coverImageUrl),
    url: stringValue(video.share_url) ?? stringValue(video.shareUrl),
    views,
    likes,
    comments,
    shares,
    engagementRate,
  };
}

export interface TiktokVideoPage {
  videos: Record<string, unknown>[];
  cursor: string | null;
  hasMore: boolean;
}

export function parseTiktokVideoList(body: unknown): TiktokVideoPage {
  const outer =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const data = outer.data;
  let rawVideos: unknown[] = [];
  let container: Record<string, unknown> = {};
  if (Array.isArray(data)) {
    rawVideos = data;
  } else if (data && typeof data === "object") {
    container = data as Record<string, unknown>;
    for (const key of ["videos", "list", "items"]) {
      const candidate = container[key];
      if (Array.isArray(candidate)) {
        rawVideos = candidate;
        break;
      }
    }
  } else if (Array.isArray(outer.videos)) {
    rawVideos = outer.videos;
  }

  const videos = rawVideos.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );

  const cursorRaw = container.cursor ?? container.next_cursor ?? null;
  const cursor =
    typeof cursorRaw === "string" && cursorRaw.trim().length > 0
      ? cursorRaw.trim()
      : typeof cursorRaw === "number" && Number.isFinite(cursorRaw)
        ? String(cursorRaw)
        : null;

  const hasMoreRaw = container.has_more ?? container.hasMore;
  const hasMore =
    typeof hasMoreRaw === "boolean"
      ? hasMoreRaw
      : typeof hasMoreRaw === "number"
        ? hasMoreRaw !== 0
        : false;

  return { videos, cursor, hasMore };
}

async function fetchTiktokUserInfo(
  token: string,
  ctx: PlatformCollectContext,
): Promise<TiktokUserInfo> {
  const body = await requestTiktokJson(ctx, TIKTOK_USER_INFO_PATH, token, {
    method: "GET",
    query: { fields: TIKTOK_USER_INFO_FIELDS },
  });
  return parseTiktokUserInfo(body);
}

async function fetchTiktokVideos(
  token: string,
  ctx: PlatformCollectContext,
): Promise<{ videos: Record<string, unknown>[]; truncated: boolean }> {
  const videos: Record<string, unknown>[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;
  let truncated = false;

  for (;;) {
    if (pages >= TIKTOK_VIDEO_LIST_MAX_PAGES) {
      truncated = true;
      break;
    }
    const query: Record<string, string | undefined> = {
      fields: TIKTOK_VIDEO_FIELDS,
      max_count: String(TIKTOK_VIDEO_LIST_PAGE_SIZE),
    };
    if (cursor !== undefined) query.cursor = cursor;
    const body = await requestTiktokJson(ctx, TIKTOK_VIDEO_LIST_PATH, token, {
      method: "GET",
      query,
    });
    pages += 1;
    const page = parseTiktokVideoList(body);
    videos.push(...page.videos);
    if (!page.hasMore) break;
    if (!page.cursor || page.cursor === cursor || seenCursors.has(page.cursor)) {
      truncated = true;
      break;
    }
    seenCursors.add(page.cursor);
    cursor = page.cursor;
  }

  return { videos, truncated };
}

// ---------------------------------------------------------------------------
// Collector
// ---------------------------------------------------------------------------

type NumericPostField = "views" | "likes" | "comments" | "shares";

function sumPostField(
  posts: readonly StoredPostRow[],
  field: NumericPostField,
): number | null {
  let sum = 0;
  let any = false;
  for (const post of posts) {
    const value = post[field];
    if (typeof value === "number" && Number.isFinite(value)) {
      sum += value;
      any = true;
    }
  }
  return any ? sum : null;
}

export async function collectTiktok(
  env: CollectEnv,
  ctx: PlatformCollectContext,
): Promise<PlatformCollection> {
  const config = readTiktokConfig(env);
  if (!hasRequiredConfig(config)) {
    throw new TikTokApiError(
      "TikTok: integración no configurada (faltan TIKTOK_CLIENT_KEY o TIKTOK_CLIENT_SECRET).",
      401,
    );
  }

  const collection = emptyCollection();
  collection.notes.push(TIKTOK_DAILY_VIEWS_NOTE);
  collection.notes.push(TIKTOK_FOLLOWER_SNAPSHOT_NOTE);
  collection.notes.push(TIKTOK_PERIOD_REACH_UNAVAILABLE);
  collection.notes.push(TIKTOK_PERIOD_EXTRAS_NOTE);
  collection.notes.push(TIKTOK_INSIGHTS_UNAVAILABLE_NOTE);

  const token = await getAccessToken(config, ctx);

  let userInfo: TiktokUserInfo | null = null;
  let userError: unknown = null;
  try {
    userInfo = await fetchTiktokUserInfo(token, ctx);
  } catch (error) {
    if (isAuthError(error)) throw error;
    userError = error;
  }

  let rawVideos: Record<string, unknown>[] = [];
  let videosTruncated = false;
  let videoError: unknown = null;
  try {
    const result = await fetchTiktokVideos(token, ctx);
    rawVideos = result.videos;
    videosTruncated = result.truncated;
  } catch (error) {
    if (isAuthError(error)) throw error;
    videoError = error;
  }

  if (userError && videoError) {
    const statusSource =
      userError instanceof TikTokApiError
        ? userError
        : videoError instanceof TikTokApiError
          ? videoError
          : null;
    throw new TikTokApiError(
      `TikTok: user/info falló (${errorMessage(userError)}) y video/list falló (${errorMessage(videoError)})`,
      statusSource?.status ?? null,
    );
  }
  if (userError) {
    collection.notes.push(
      `Recolecta parcial: user/info falló (${errorMessage(userError)}).`,
    );
  }
  if (videoError) {
    collection.notes.push(
      `Recolecta parcial: video/list falló (${errorMessage(videoError)}).`,
    );
  }

  const followerSnapshot = userInfo?.followerCount ?? null;
  if (!userError && followerSnapshot === null) {
    collection.notes.push(
      "user/info no devolvió follower_count; la instantánea de seguidores de hoy queda null.",
    );
  }

  const windowStart = addDays(ctx.today, -(TIKTOK_POSTS_LOOKBACK_DAYS - 1));
  const postsById = new Map<string, StoredPostRow>();
  for (const raw of rawVideos) {
    const post = mapTiktokVideo(raw);
    if (!post) continue;
    if (post.publishedAt === null) continue;
    if (post.publishedAt < windowStart || post.publishedAt > ctx.today) {
      continue;
    }
    postsById.set(post.postId, post);
  }
  collection.posts = [...postsById.values()];

  if (videosTruncated) {
    collection.notes.push(
      `publicaciones: se alcanzó el límite de ${TIKTOK_VIDEO_LIST_MAX_PAGES} páginas de video/list; los vídeos más antiguos de los últimos ${TIKTOK_POSTS_LOOKBACK_DAYS} días no se refrescan.`,
    );
  }

  const postsByDate = new Map<IsoDate, number>();
  for (const post of collection.posts) {
    if (post.publishedAt === null) continue;
    postsByDate.set(
      post.publishedAt,
      (postsByDate.get(post.publishedAt) ?? 0) + 1,
    );
  }

  // Daily rows: only today carries the current follower snapshot; no daily
  // views series exists, so views stays null on every day (never synthesized
  // from per-video totals).
  const dates =
    ctx.since <= ctx.today ? eachDay(ctx.since, ctx.today) : [ctx.today];
  const dailyRows: DailyMetricRow[] = dates.map((day) => ({
    platform: "tiktok",
    day,
    followers: day === ctx.today ? followerSnapshot : null,
    views: null,
    reach: null,
    posts: postsByDate.get(day) ?? 0,
    extras: {},
  }));
  collection.daily = dailyRows;

  // Reach is only exposed per video; an aggregate would double-count users.
  const reachRows: PeriodReachRow[] = ctx.windows.map((window) => ({
    platform: "tiktok",
    fromDate: window.from,
    toDate: window.to,
    reach: null,
  }));
  collection.periodReach = reachRows;

  // Period extras from real per-video accumulations of videos published inside
  // each window. Metrics needing insights endpoints stay null.
  const extrasRows: PeriodExtrasRow[] = ctx.windows.map((window) => {
    const inWindow = collection.posts.filter(
      (post) =>
        post.publishedAt !== null &&
        post.publishedAt >= window.from &&
        post.publishedAt <= window.to,
    );
    const views = sumPostField(inWindow, "views");
    const likes = sumPostField(inWindow, "likes");
    const comments = sumPostField(inWindow, "comments");
    const shares = sumPostField(inWindow, "shares");
    const interactionsKnown =
      likes !== null || comments !== null || shares !== null;
    const engagementRate =
      views !== null && views > 0 && interactionsKnown
        ? (((likes ?? 0) + (comments ?? 0) + (shares ?? 0)) / views) * 100
        : null;
    return {
      platform: "tiktok",
      fromDate: window.from,
      toDate: window.to,
      extras: {
        views,
        likes,
        comments,
        shares,
        engagementRate,
        profileVisits: null,
        avgWatchTime: null,
        completionRate: null,
      },
    };
  });
  collection.periodExtras = extrasRows;

  return collection;
}
