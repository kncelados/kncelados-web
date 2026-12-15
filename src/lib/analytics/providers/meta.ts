/**
 * Meta collector: Instagram + Facebook through ONE Graph API client.
 *
 * Graph API version: pinned below (`META_GRAPH_API_VERSION`). v23.0 is the
 * version current when this project's Fase 4 audit was written; bump it
 * deliberately after re-checking the deprecated metrics listed in
 * docs/research/analytics-integraciones.md (never request page_impressions*,
 * page_fans or any demography metric for Facebook: they return invalid-metric).
 *
 * Security:
 * - Every request carries `appsecret_proof = HMAC-SHA256(pageToken, appSecret)`
 *   (Meta best practice).
 * - The page access token goes in the Authorization header, never in the URL.
 * - Requests time out after 15 s and retry ONCE on 429/5xx, backing off longer
 *   when `X-Business-Use-Case-Usage` reports a high rate.
 */

import { createHmac } from "node:crypto";
import { addDays } from "../period";
import type {
  DailyMetricRow,
  DemographicKind,
  DemographicRow,
  PeriodExtrasRow,
  PeriodReachRow,
  StoredPostRow,
} from "../store";
import type { IsoDate, PlatformId, PostType } from "../types";
import { fetchWithRetry } from "./http";
import {
  emptyCollection,
  readEnvString,
  type CollectEnv,
  type CollectWindow,
  type PlatformCollection,
  type PlatformCollectContext,
} from "./types";

/** Pinned Graph API version. */
export const META_GRAPH_API_VERSION = "v23.0";
export const META_GRAPH_API_BASE = `https://graph.facebook.com/${META_GRAPH_API_VERSION}`;
export const META_TIMEOUT_MS = 15_000;
export const META_RATE_LIMIT_HEADER = "x-business-use-case-usage";

/** Integrity-first message when only daily reach is exposed by the API. */
export const META_PERIOD_REACH_UNAVAILABLE =
  "Alcance único por ventana no disponible en la API (solo alcance diario); se almacena null y se muestra —.";

export interface MetaConfig {
  appId: string;
  appSecret: string;
  pageToken: string;
  igUserId: string;
  fbPageId: string;
}

export function readMetaConfig(env: CollectEnv): MetaConfig {
  return {
    appId: readEnvString(env, "META_APP_ID"),
    appSecret: readEnvString(env, "META_APP_SECRET"),
    pageToken: readEnvString(env, "META_PAGE_ACCESS_TOKEN"),
    igUserId: readEnvString(env, "IG_USER_ID"),
    fbPageId: readEnvString(env, "FB_PAGE_ID"),
  };
}

export function isInstagramConfigured(env: CollectEnv): boolean {
  const config = readMetaConfig(env);
  return Boolean(
    config.appId &&
      config.appSecret &&
      config.pageToken &&
      config.igUserId,
  );
}

export function isFacebookConfigured(env: CollectEnv): boolean {
  const config = readMetaConfig(env);
  return Boolean(
    config.appId &&
      config.appSecret &&
      config.pageToken &&
      config.fbPageId,
  );
}

export function buildAppSecretProof(token: string, appSecret: string): string {
  return createHmac("sha256", appSecret).update(token).digest("hex");
}

// ---------------------------------------------------------------------------
// Graph API client
// ---------------------------------------------------------------------------

export class MetaApiError extends Error {
  readonly status: number;
  readonly code: number | null;
  readonly subcode: number | null;

  constructor(
    message: string,
    status: number,
    code: number | null = null,
    subcode: number | null = null,
  ) {
    super(message);
    this.name = "MetaApiError";
    this.status = status;
    this.code = code;
    this.subcode = subcode;
  }
}

function isAuthError(error: unknown): boolean {
  return (
    error instanceof MetaApiError &&
    (error.status === 401 || error.status === 403 || error.code === 190)
  );
}

/** A 400 from Graph is usually invalid-metric / metric-not-readable. */
function isMetricError(error: unknown): boolean {
  return (
    error instanceof MetaApiError &&
    error.status === 400 &&
    !isAuthError(error)
  );
}

interface GraphErrorPayload {
  error?: {
    message?: unknown;
    code?: unknown;
    error_subcode?: unknown;
  };
}

function graphError(body: unknown): {
  message: string;
  code: number | null;
  subcode: number | null;
} | null {
  if (!body || typeof body !== "object") return null;
  const error = (body as GraphErrorPayload).error;
  if (!error || typeof error !== "object") return null;
  const message =
    typeof error.message === "string" && error.message.trim()
      ? error.message.trim()
      : "Error de la Graph API";
  const code = typeof error.code === "number" ? error.code : null;
  const subcode =
    typeof error.error_subcode === "number" ? error.error_subcode : null;
  return { message, code, subcode };
}

function buildMetaUrl(
  path: string,
  params: Record<string, string | undefined>,
  config: MetaConfig,
): string {
  const url = new URL(`${META_GRAPH_API_BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  url.searchParams.set(
    "appsecret_proof",
    buildAppSecretProof(config.pageToken, config.appSecret),
  );
  return url.toString();
}

async function requestMetaJson(
  config: MetaConfig,
  ctx: PlatformCollectContext,
  path: string,
  params: Record<string, string | undefined>,
  familyLabel: string,
): Promise<unknown> {
  const url = buildMetaUrl(path, params, config);
  const response = await fetchWithRetry(
    url,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.pageToken}`,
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
      rateLimitHeader: META_RATE_LIMIT_HEADER,
    },
  );

  const text = await response.text();
  let body: unknown = null;
  if (text.trim().length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const parsed = graphError(body);
    const message = parsed?.message ?? `HTTP ${response.status}`;
    throw new MetaApiError(
      `${familyLabel} (${path}): ${message}`,
      response.status,
      parsed?.code ?? null,
      parsed?.subcode ?? null,
    );
  }

  return body;
}

// ---------------------------------------------------------------------------
// Insight series parsing
// ---------------------------------------------------------------------------

/** `value` may be a number or an object keyed by breakdown values. */
export function parseInsightValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    let sum = 0;
    let any = false;
    for (const entry of Object.values(value as Record<string, unknown>)) {
      if (typeof entry === "number" && Number.isFinite(entry)) {
        sum += entry;
        any = true;
      }
    }
    return any ? sum : null;
  }
  return null;
}

/**
 * Derives the calendar day from an insight `end_time`. Meta returns an ISO
 * instant; the leading `YYYY-MM-DD` is taken as the account's day (documented
 * assumption: insights are requested with UTC day boundaries).
 */
export function dateFromInsightEndTime(endTime: unknown): IsoDate | null {
  if (typeof endTime !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(endTime);
  return match ? match[1] : null;
}

export type InsightSeries = Map<IsoDate, number>;

export function parseInsightsBody(
  body: unknown,
  metrics: readonly string[],
): Record<string, InsightSeries | null> {
  const result: Record<string, InsightSeries | null> = {};
  for (const metric of metrics) result[metric] = null;
  const data =
    body && typeof body === "object"
      ? (body as { data?: unknown }).data
      : undefined;
  if (!Array.isArray(data)) return result;

  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const record = item as { name?: unknown; values?: unknown };
    if (typeof record.name !== "string") continue;
    if (!(record.name in result)) continue;
    const values = Array.isArray(record.values) ? record.values : [];
    const series: InsightSeries = new Map();
    for (const entry of values) {
      if (!entry || typeof entry !== "object") continue;
      const point = entry as { value?: unknown; end_time?: unknown };
      const day = dateFromInsightEndTime(point.end_time);
      const value = parseInsightValue(point.value);
      if (day === null || value === null) continue;
      series.set(day, value);
    }
    result[record.name] = series;
  }
  return result;
}

/**
 * Requests several metrics in one call. If Graph rejects the combined request
 * with a metric-class 400 (one metric unreadable), it falls back to one request
 * per metric and marks the failing metrics `null` — never 0. If every metric
 * fails, the first error is propagated so the platform is marked `error`.
 */
async function fetchMetricSeries(
  config: MetaConfig,
  ctx: PlatformCollectContext,
  path: string,
  metrics: readonly string[],
  params: Record<string, string>,
  familyLabel: string,
): Promise<Record<string, InsightSeries | null>> {
  try {
    const body = await requestMetaJson(
      config,
      ctx,
      path,
      { metric: metrics.join(","), ...params },
      familyLabel,
    );
    return parseInsightsBody(body, metrics);
  } catch (error) {
    if (!isMetricError(error)) throw error;
    const result: Record<string, InsightSeries | null> = {};
    let firstError: unknown = null;
    let successes = 0;
    for (const metric of metrics) {
      try {
        const body = await requestMetaJson(
          config,
          ctx,
          path,
          { ...params, metric },
          familyLabel,
        );
        const parsed = parseInsightsBody(body, [metric]);
        result[metric] = parsed[metric] ?? null;
        successes += 1;
      } catch (inner) {
        if (!isMetricError(inner)) throw inner;
        if (firstError === null) firstError = inner;
        result[metric] = null;
      }
    }
    if (successes === 0 && firstError !== null) throw firstError;
    return result;
  }
}

async function fetchSingleMetricSeries(
  config: MetaConfig,
  ctx: PlatformCollectContext,
  path: string,
  metric: string,
  params: Record<string, string>,
  familyLabel: string,
): Promise<InsightSeries | null> {
  try {
    const body = await requestMetaJson(
      config,
      ctx,
      path,
      { metric, ...params },
      familyLabel,
    );
    const parsed = parseInsightsBody(body, [metric]);
    return parsed[metric] ?? null;
  } catch (error) {
    if (isMetricError(error)) return null;
    throw error;
  }
}

function insightTimeParams(since: IsoDate, until: IsoDate): Record<string, string> {
  const sinceTs = Math.floor(Date.parse(`${since}T00:00:00.000Z`) / 1000);
  const untilTs = Math.floor(Date.parse(`${until}T23:59:59.000Z`) / 1000);
  return { since: String(sinceTs), until: String(untilTs) };
}

function sumSeriesInWindow(
  series: InsightSeries | null | undefined,
  from: IsoDate,
  to: IsoDate,
): number | null {
  if (!series) return null;
  let sum = 0;
  let known = false;
  for (const [day, value] of series) {
    if (day < from || day > to) continue;
    sum += value;
    known = true;
  }
  return known ? sum : null;
}

function reachRowsUnavailable(
  platform: PlatformId,
  windows: readonly CollectWindow[],
): PeriodReachRow[] {
  return windows.map((window) => ({
    platform,
    fromDate: window.from,
    toDate: window.to,
    reach: null,
  }));
}

function datesInRange(dates: Iterable<IsoDate>, since: IsoDate, today: IsoDate): Set<IsoDate> {
  const result = new Set<IsoDate>();
  for (const day of dates) {
    if (day >= since && day <= today) result.add(day);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Instagram
// ---------------------------------------------------------------------------

export const INSTAGRAM_DAILY_METRICS = [
  "views",
  "reach",
  "profile_views",
  "total_interactions",
  "likes",
  "comments",
  "shares",
  "saved",
] as const;

const INSTAGRAM_EXTRA_METRICS = [
  "total_interactions",
  "likes",
  "comments",
  "shares",
  "saved",
  "profile_views",
] as const;

function mapInstagramType(mediaType: string, productType: string): PostType {
  const media = mediaType.toUpperCase();
  const product = productType.toUpperCase();
  if (product === "REELS") return "reel";
  if (media === "STORY") return "story";
  if (media === "VIDEO") return "video";
  if (product === "FEED" || media === "IMAGE" || media === "CAROUSEL_ALBUM") {
    return "post";
  }
  return "post";
}

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function instagramViewsFromMedia(item: Record<string, unknown>): number | null {
  const direct = firstNumber(item.views);
  if (direct !== null) return direct;
  const insights = item.insights;
  if (!insights || typeof insights !== "object") return null;
  const data = (insights as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as { name?: unknown; values?: unknown };
    if (record.name !== "views") continue;
    if (!Array.isArray(record.values) || record.values.length === 0) continue;
    const point = record.values[0] as { value?: unknown } | undefined;
    const value = parseInsightValue(point?.value);
    if (value !== null) return value;
  }
  return null;
}

export function mapInstagramMediaToPost(
  item: Record<string, unknown>,
): StoredPostRow | null {
  const id = typeof item.id === "string" ? item.id.trim() : "";
  if (!id) return null;
  const timestamp = typeof item.timestamp === "string" ? item.timestamp : "";
  const publishedAt = /^\d{4}-\d{2}-\d{2}/.test(timestamp)
    ? timestamp.slice(0, 10)
    : null;
  const type = mapInstagramType(
    typeof item.media_type === "string" ? item.media_type : "",
    typeof item.media_product_type === "string" ? item.media_product_type : "",
  );
  const caption =
    typeof item.caption === "string" && item.caption.trim().length > 0
      ? item.caption.trim()
      : null;
  const likes = firstNumber(item.like_count);
  const comments = firstNumber(item.comments_count);
  const views = instagramViewsFromMedia(item);
  const engagementRate =
    views !== null && views > 0 && (likes !== null || comments !== null)
      ? ((likes ?? 0) + (comments ?? 0)) / views
      : null;
  return {
    platform: "instagram",
    postId: id,
    type,
    title: caption,
    publishedAt,
    thumbnailUrl:
      typeof item.thumbnail_url === "string" && item.thumbnail_url.length > 0
        ? item.thumbnail_url
        : null,
    url: typeof item.permalink === "string" && item.permalink.length > 0 ? item.permalink : null,
    views,
    likes,
    comments,
    shares: null,
    engagementRate,
  };
}

/**
 * Parses `follower_demographics` breakdowns. Meta returns percentages (0..100)
 * inside `total_value.breakdowns[]`; with several dimensions we marginalise
 * each dimension (sum the shares sharing the same value) without renormalising.
 * Shares are stored as 0..1.
 */
export function parseFollowerDemographics(body: unknown): DemographicRow[] {
  const rows: DemographicRow[] = [];
  const data =
    body && typeof body === "object"
      ? (body as { data?: unknown }).data
      : undefined;
  if (!Array.isArray(data)) return rows;
  const item = data.find(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      (entry as { name?: unknown }).name === "follower_demographics",
  ) ?? data[0];
  if (!item || typeof item !== "object") return rows;

  const kindMap: Record<string, DemographicKind> = {
    age: "age",
    gender: "gender",
    country: "country",
    city: "city",
  };
  const buckets = new Map<string, { kind: DemographicKind; label: string; share: number }>();
  const breakdowns = (item as { total_value?: { breakdowns?: unknown } }).total_value
    ?.breakdowns;
  if (!Array.isArray(breakdowns)) return rows;

  for (const breakdown of breakdowns) {
    if (!breakdown || typeof breakdown !== "object") continue;
    const record = breakdown as { dimension_keys?: unknown; results?: unknown };
    const keys = Array.isArray(record.dimension_keys)
      ? record.dimension_keys.map(String)
      : [];
    const results = Array.isArray(record.results) ? record.results : [];
    for (const result of results) {
      if (!result || typeof result !== "object") continue;
      const entry = result as { dimension_values?: unknown; value?: unknown };
      const values = Array.isArray(entry.dimension_values)
        ? entry.dimension_values.map(String)
        : [];
      const value = parseInsightValue(entry.value);
      if (value === null || value <= 0) continue;
      for (let index = 0; index < keys.length; index += 1) {
        const kind = kindMap[keys[index].toLowerCase()];
        const label = values[index];
        if (!kind || !label) continue;
        const key = `${kind}|${label}`;
        const current = buckets.get(key);
        if (current) current.share += value / 100;
        else buckets.set(key, { kind, label, share: value / 100 });
      }
    }
  }

  for (const bucket of buckets.values()) {
    rows.push({
      platform: "instagram",
      kind: bucket.kind,
      label: bucket.label,
      share: bucket.share,
    });
  }
  return rows;
}

function isDemographicsUnavailable(error: unknown): boolean {
  if (!(error instanceof MetaApiError)) return false;
  if (error.subcode === 2207001) return true;
  return /not enough followers|100 followers|does not have enough|demographics/i.test(
    error.message,
  );
}

async function fetchInstagramDemographics(
  config: MetaConfig,
  ctx: PlatformCollectContext,
): Promise<{ rows: DemographicRow[]; note: string | null }> {
  try {
    const body = await requestMetaJson(
      config,
      ctx,
      `/${config.igUserId}/insights`,
      {
        metric: "follower_demographics",
        breakdown: "age,gender,country,city",
        timeframe: "last_30_days",
        timezone: "Europe/Madrid",
      },
      "Instagram",
    );
    const rows = parseFollowerDemographics(body);
    if (rows.length === 0) {
      return {
        rows: [],
        note: "Demografía no disponible (sin datos o umbral de 100 seguidores no alcanzado).",
      };
    }
    return { rows, note: null };
  } catch (error) {
    if (isAuthError(error)) throw error;
    if (isDemographicsUnavailable(error)) {
      return {
        rows: [],
        note: "Demografía no disponible: umbral mínimo de 100 seguidores no alcanzado.",
      };
    }
    if (error instanceof MetaApiError) {
      return {
        rows: [],
        note: `Demografía no disponible (${error.message}).`,
      };
    }
    throw error;
  }
}

export async function collectInstagram(
  env: CollectEnv,
  ctx: PlatformCollectContext,
): Promise<PlatformCollection> {
  const config = readMetaConfig(env);
  const collection = emptyCollection();
  const { igUserId } = config;
  const timeParams = insightTimeParams(ctx.since, ctx.today);

  // 1) Daily account insights (per-metric errors become null, never 0).
  const dailyInsights = await fetchMetricSeries(
    config,
    ctx,
    `/${igUserId}/insights`,
    INSTAGRAM_DAILY_METRICS,
    { period: "day", ...timeParams },
    "Instagram",
  );

  // 2) Followers: daily `active_follower_count` when available, else snapshot.
  const activeFollowers = await fetchSingleMetricSeries(
    config,
    ctx,
    `/${igUserId}/insights`,
    "active_follower_count",
    { period: "day", ...timeParams },
    "Instagram",
  );
  let followerSnapshot: number | null = null;
  try {
    const body = await requestMetaJson(
      config,
      ctx,
      `/${igUserId}`,
      { fields: "followers_count" },
      "Instagram",
    );
    followerSnapshot = parseInsightValue(
      (body as { followers_count?: unknown } | null)?.followers_count,
    );
  } catch (error) {
    if (isAuthError(error)) throw error;
    if (!(error instanceof MetaApiError)) throw error;
    followerSnapshot = null;
  }
  if (!activeFollowers || activeFollowers.size === 0) {
    collection.notes.push(
      "Serie diaria de seguidores (active_follower_count) no disponible; se guarda la instantánea de hoy.",
    );
  }

  // 3) Media / posts (last 90 days only).
  const mediaBody = await requestMetaJson(
    config,
    ctx,
    `/${igUserId}/media`,
    {
      fields:
        "id,media_type,media_product_type,caption,permalink,thumbnail_url,timestamp,like_count,comments_count",
      limit: "50",
    },
    "Instagram",
  );
  const mediaItems =
    mediaBody && typeof mediaBody === "object" && Array.isArray((mediaBody as { data?: unknown }).data)
      ? ((mediaBody as { data: unknown[] }).data)
      : [];
  const windowStart = addDays(ctx.today, -89);
  const posts = mediaItems
    .map((item) =>
      item && typeof item === "object"
        ? mapInstagramMediaToPost(item as Record<string, unknown>)
        : null,
    )
    .filter((post): post is StoredPostRow => post !== null)
    .filter(
      (post) =>
        post.publishedAt !== null &&
        post.publishedAt >= windowStart &&
        post.publishedAt <= ctx.today,
    );
  collection.posts = posts;

  const postsByDate = new Map<IsoDate, number>();
  for (const post of posts) {
    if (post.publishedAt === null) continue;
    postsByDate.set(post.publishedAt, (postsByDate.get(post.publishedAt) ?? 0) + 1);
  }

  // 4) Daily rows for [since, today].
  const insightDates = new Set<IsoDate>();
  for (const series of Object.values(dailyInsights)) {
    if (!series) continue;
    for (const day of series.keys()) insightDates.add(day);
  }
  if (activeFollowers) {
    for (const day of activeFollowers.keys()) insightDates.add(day);
  }
  const dates = datesInRange(
    [...insightDates, ...postsByDate.keys(), ctx.today],
    ctx.since,
    ctx.today,
  );
  const sortedDates = [...dates].sort();
  const dailyRows: DailyMetricRow[] = sortedDates.map((day) => {
    const seriesValue = (metric: string): number | null =>
      dailyInsights[metric]?.get(day) ?? null;
    const followersFromSeries = activeFollowers?.get(day) ?? null;
    // The current snapshot is stored for today; the daily series wins when present.
    const followers =
      day === ctx.today
        ? followersFromSeries ?? followerSnapshot
        : followersFromSeries;
    return {
      platform: "instagram",
      day,
      followers,
      views: seriesValue("views"),
      reach: seriesValue("reach"),
      posts: postsByDate.get(day) ?? 0,
      extras: {
        interactions: seriesValue("total_interactions"),
        likes: seriesValue("likes"),
        comments: seriesValue("comments"),
        shares: seriesValue("shares"),
        saves: seriesValue("saved"),
        profileVisits: seriesValue("profile_views"),
      },
    };
  });
  collection.daily = dailyRows;

  // 5) Period reach: the API only exposes daily uniques -> null + note.
  collection.periodReach = reachRowsUnavailable("instagram", ctx.windows);
  collection.notes.push(META_PERIOD_REACH_UNAVAILABLE);

  // 6) Period extras per exact window (additive counts only).
  for (const window of ctx.windows) {
    const windowInsights = await fetchMetricSeries(
      config,
      ctx,
      `/${igUserId}/insights`,
      INSTAGRAM_EXTRA_METRICS,
      {
        period: "day",
        ...insightTimeParams(window.from, window.to),
      },
      "Instagram",
    );
    collection.periodExtras.push({
      platform: "instagram",
      fromDate: window.from,
      toDate: window.to,
      extras: {
        interactions: sumSeriesInWindow(
          windowInsights["total_interactions"],
          window.from,
          window.to,
        ),
        likes: sumSeriesInWindow(windowInsights.likes, window.from, window.to),
        comments: sumSeriesInWindow(
          windowInsights.comments,
          window.from,
          window.to,
        ),
        shares: sumSeriesInWindow(windowInsights.shares, window.from, window.to),
        saves: sumSeriesInWindow(windowInsights.saved, window.from, window.to),
        profileVisits: sumSeriesInWindow(
          windowInsights["profile_views"],
          window.from,
          window.to,
        ),
        // Reach is null for every window -> engagement rate is not computable.
        engagementRate: null,
      },
    });
  }

  // 7) Demographics (threshold errors are stored as not-available notes).
  const demographics = await fetchInstagramDemographics(config, ctx);
  collection.demographics = demographics.rows;
  if (demographics.note) collection.notes.push(demographics.note);

  return collection;
}

// ---------------------------------------------------------------------------
// Facebook
// ---------------------------------------------------------------------------

export const FACEBOOK_DAILY_METRICS = [
  "page_follows",
  "page_daily_follows",
  "page_media_view",
  "page_total_media_view_unique",
  "page_post_engagements",
  "page_actions_post_reactions_total",
] as const;

export interface NormalizedFollowerSeries {
  values: InsightSeries;
  usedDeltaAccumulation: boolean;
  note: string | null;
}

/**
 * `page_follows` is expected to return the cumulative follower total per day.
 * If the values are clearly deltas (every value far below the last known total
 * before the refetched window), they are accumulated from that baseline.
 * Without a baseline the series is interpreted as totals (documented
 * assumption, also reported in the status notes when deltas are detected).
 */
export function normalizePageFollowSeries(
  series: InsightSeries | null,
  baseline: { day: IsoDate; followers: number } | null,
): NormalizedFollowerSeries {
  const result = new Map<IsoDate, number>();
  if (!series || series.size === 0) {
    return { values: result, usedDeltaAccumulation: false, note: null };
  }
  const entries = [...series.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  );
  const maxValue = Math.max(...entries.map(([, value]) => value));
  const deltaLike =
    baseline !== null &&
    baseline.followers > 0 &&
    maxValue < baseline.followers * 0.5;

  if (!deltaLike) {
    for (const [day, value] of entries) result.set(day, value);
    return { values: result, usedDeltaAccumulation: false, note: null };
  }

  let total = baseline.followers;
  for (const [day, delta] of entries) {
    total += delta;
    result.set(day, total);
  }
  return {
    values: result,
    usedDeltaAccumulation: true,
    note: `page_follows devuelto como deltas: acumulado desde el último total conocido (${baseline.followers} seguidores el ${baseline.day}).`,
  };
}

export function mapFacebookPostToPost(
  item: Record<string, unknown>,
): StoredPostRow | null {
  const id = typeof item.id === "string" ? item.id.trim() : "";
  if (!id) return null;
  const createdTime =
    typeof item.created_time === "string" ? item.created_time : "";
  const publishedAt = /^\d{4}-\d{2}-\d{2}/.test(createdTime)
    ? createdTime.slice(0, 10)
    : null;
  const permalink =
    typeof item.permalink_url === "string" && item.permalink_url.length > 0
      ? item.permalink_url
      : null;
  let type: PostType = "post";
  if (permalink) {
    if (permalink.includes("/reel/")) type = "reel";
    else if (permalink.includes("/videos/")) type = "video";
  }
  const message =
    typeof item.message === "string" && item.message.trim().length > 0
      ? item.message.trim()
      : null;
  return {
    platform: "facebook",
    postId: id,
    type,
    title: message,
    publishedAt,
    thumbnailUrl:
      typeof item.full_picture === "string" && item.full_picture.length > 0
        ? item.full_picture
        : null,
    url: permalink,
    views: null,
    likes: null,
    comments: null,
    shares: null,
    engagementRate: null,
  };
}

export async function collectFacebook(
  env: CollectEnv,
  ctx: PlatformCollectContext,
): Promise<PlatformCollection> {
  const config = readMetaConfig(env);
  const collection = emptyCollection();
  const { fbPageId } = config;
  const timeParams = insightTimeParams(ctx.since, ctx.today);

  const dailyInsights = await fetchMetricSeries(
    config,
    ctx,
    `/${fbPageId}/insights`,
    FACEBOOK_DAILY_METRICS,
    { period: "day", ...timeParams },
    "Facebook",
  );

  const followers = normalizePageFollowSeries(
    dailyInsights.page_follows ?? null,
    ctx.followersBaseline,
  );
  if (followers.note) {
    collection.notes.push(followers.note);
  } else {
    collection.notes.push(
      "page_follows interpretado como total acumulado diario (sin acumulación de deltas).",
    );
  }

  const postsBody = await requestMetaJson(
    config,
    ctx,
    `/${fbPageId}/posts`,
    {
      fields: "id,message,created_time,permalink_url,full_picture",
      limit: "50",
    },
    "Facebook",
  );
  const postItems =
    postsBody &&
    typeof postsBody === "object" &&
    Array.isArray((postsBody as { data?: unknown }).data)
      ? (postsBody as { data: unknown[] }).data
      : [];
  const windowStart = addDays(ctx.today, -89);
  const posts = postItems
    .map((item) =>
      item && typeof item === "object"
        ? mapFacebookPostToPost(item as Record<string, unknown>)
        : null,
    )
    .filter((post): post is StoredPostRow => post !== null)
    .filter(
      (post) =>
        post.publishedAt !== null &&
        post.publishedAt >= windowStart &&
        post.publishedAt <= ctx.today,
    );
  collection.posts = posts;

  const postsByDate = new Map<IsoDate, number>();
  for (const post of posts) {
    if (post.publishedAt === null) continue;
    postsByDate.set(post.publishedAt, (postsByDate.get(post.publishedAt) ?? 0) + 1);
  }

  const metricDates = new Set<IsoDate>();
  for (const series of Object.values(dailyInsights)) {
    if (!series) continue;
    for (const day of series.keys()) metricDates.add(day);
  }
  for (const day of followers.values.keys()) metricDates.add(day);
  const dates = datesInRange(
    [...metricDates, ...postsByDate.keys(), ctx.today],
    ctx.since,
    ctx.today,
  );
  const sortedDates = [...dates].sort();
  collection.daily = sortedDates.map((day) => {
    const seriesValue = (metric: string): number | null =>
      dailyInsights[metric]?.get(day) ?? null;
    return {
      platform: "facebook",
      day,
      followers: followers.values.get(day) ?? null,
      views: seriesValue("page_media_view"),
      reach: seriesValue("page_total_media_view_unique"),
      posts: postsByDate.get(day) ?? 0,
      extras: {
        interactions: seriesValue("page_post_engagements"),
        reactions: seriesValue("page_actions_post_reactions_total"),
        dailyFollows: seriesValue("page_daily_follows"),
      },
    };
  });

  collection.periodReach = reachRowsUnavailable("facebook", ctx.windows);
  collection.notes.push(META_PERIOD_REACH_UNAVAILABLE);

  for (const window of ctx.windows) {
    const windowInsights = await fetchMetricSeries(
      config,
      ctx,
      `/${fbPageId}/insights`,
      ["page_post_engagements", "page_actions_post_reactions_total"],
      {
        period: "day",
        ...insightTimeParams(window.from, window.to),
      },
      "Facebook",
    );
    const windowPosts = posts.filter(
      (post) =>
        post.publishedAt !== null &&
        post.publishedAt >= window.from &&
        post.publishedAt <= window.to,
    );
    collection.periodExtras.push({
      platform: "facebook",
      fromDate: window.from,
      toDate: window.to,
      extras: {
        interactions: sumSeriesInWindow(
          windowInsights.page_post_engagements,
          window.from,
          window.to,
        ),
        reactions: sumSeriesInWindow(
          windowInsights.page_actions_post_reactions_total,
          window.from,
          window.to,
        ),
        comments: sumKnownNumbers(windowPosts.map((post) => post.comments)),
        shares: sumKnownNumbers(windowPosts.map((post) => post.shares)),
      },
    });
  }

  // Facebook exposes no demography through the API (deprecated metrics).
  collection.demographics = [];
  return collection;
}

function sumKnownNumbers(values: (number | null)[]): number | null {
  const known = values.filter(
    (value): value is number => value !== null && Number.isFinite(value),
  );
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

