/**
 * Meta collector: Instagram + Facebook through ONE Graph API client.
 *
 * Graph API version: pinned below (`META_GRAPH_API_VERSION`). v23.0 is the
 * version verified against the real accounts (2026-12-15, see
 * docs/analytics-env-fase4.md "API real verificada"); bump it deliberately
 * after re-checking the deprecated metrics listed in
 * docs/research/analytics-integraciones.md (never request page_impressions*,
 * page_fans or any demography metric for Facebook: they return invalid-metric).
 *
 * Real API facts baked into this provider:
 * - Instagram `period=day` (no `metric_type`) only accepts `reach`, `viewers`
 *   and `active_follower_count`/`follower_count`. Everything else
 *   (`views`, `total_interactions`, `profile_views`, `accounts_engaged`,
 *   `likes`, `comments`, `shares`, `saves`, `replies`) must be requested with
 *   `metric_type=total_value&period=day&since&until` and returns ONE total per
 *   requested window (never a daily series).
 * - Instagram Insights rejects windows longer than 30 days
 *   ("There cannot be more than 30 days between since and until"), so every
 *   request is split into <= 30-day chunks. Additive window metrics are summed
 *   across chunks; unique-account metrics (reach, accounts_engaged) cannot be
 *   summed and stay null for windows longer than 30 days.
 * - Instagram `follower_demographics` only works one breakdown dimension per
 *   request (combined `age,gender,country,city` returns a 500) and returns
 *   absolute account counts inside `total_value.breakdowns[].results[]`; shares
 *   are computed as value / sum(values of that dimension).
 * - Facebook Page Insights daily series (`page_follows`, `page_daily_follows`,
 *   `page_media_view`, `page_total_media_view_unique`, `page_post_engagements`,
 *   `page_actions_post_reactions_total`) work with `period=day`; `metric_type=
 *   total_value` is answered 200 but without a `total_value`, so Facebook has
 *   no window-unique reach (null + note).
 *
 * Security:
 * - Every request carries `appsecret_proof = HMAC-SHA256(pageToken, appSecret)`
 *   (Meta best practice).
 * - The page access token goes in the Authorization header, never in the URL.
 * - Requests time out after 15 s and retry ONCE on 429/5xx, backing off longer
 *   when `X-Business-Use-Case-Usage` reports a high rate.
 */

import { createHmac } from "node:crypto";
import { addDays, previousWindow } from "../period";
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

/**
 * Instagram Insights hard limit: "There cannot be more than 30 days (2592000 s)
 * between since and until". Chunks are 30 calendar days inclusive (29 days +
 * the final 23:59:59 second = 2 591 999 s).
 */
export const META_INSIGHTS_MAX_WINDOW_DAYS = 30;

/** Integrity-first message when the API exposes no unique reach per window. */
export const META_PERIOD_REACH_UNAVAILABLE =
  "Alcance único por ventana no disponible en la API (solo alcance diario); se almacena null y se muestra —.";

export const INSTAGRAM_PERIOD_REACH_UNAVAILABLE =
  "Alcance único por ventana no disponible en la API de Instagram; se almacena null y se muestra —.";

export const INSTAGRAM_WINDOW_REACH_LIMIT_NOTE =
  "Alcance único de Instagram: la API limita las consultas a 30 días, por lo que las ventanas de más de 30 días se almacenan sin alcance (null).";

export const INSTAGRAM_ENGAGEMENT_UNAVAILABLE_NOTE =
  "Engagement de Instagram no calculable en las ventanas sin alcance o sin interacciones: se almacena null.";

export const META_DEMOGRAPHICS_THRESHOLD_NOTE =
  "Demografía no disponible: umbral mínimo de 100 seguidores no alcanzado.";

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
 * Parses a `metric_type=total_value` response:
 * `{ data: [{ name, period, total_value: { value } }] }`.
 * A metric absent from `data` (or without `total_value.value`) stays `null`:
 * a failing metric is never reported as 0.
 */
export function parseTotalValueBody(
  body: unknown,
  metrics: readonly string[],
): Record<string, number | null> {
  const result: Record<string, number | null> = {};
  for (const metric of metrics) result[metric] = null;
  const data =
    body && typeof body === "object"
      ? (body as { data?: unknown }).data
      : undefined;
  if (!Array.isArray(data)) return result;

  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const record = item as { name?: unknown; total_value?: unknown };
    if (typeof record.name !== "string") continue;
    if (!(record.name in result)) continue;
    const total = record.total_value;
    if (typeof total === "number" && Number.isFinite(total)) {
      result[record.name] = total;
      continue;
    }
    if (!total || typeof total !== "object" || Array.isArray(total)) continue;
    const value = parseInsightValue((total as { value?: unknown }).value);
    if (value !== null) result[record.name] = value;
  }
  return result;
}

/**
 * Splits an inclusive date range into chunks of at most `maxDays` calendar
 * days. Graph rejects Instagram insights windows longer than 30 days.
 */
export function chunkDateRange(
  since: IsoDate,
  until: IsoDate,
  maxDays = META_INSIGHTS_MAX_WINDOW_DAYS,
): Array<{ from: IsoDate; to: IsoDate }> {
  if (!Number.isInteger(maxDays) || maxDays < 1) {
    throw new Error(`Invalid chunk size: ${String(maxDays)}`);
  }
  const chunks: Array<{ from: IsoDate; to: IsoDate }> = [];
  let cursor = since;
  while (cursor <= until) {
    const cap = addDays(cursor, maxDays - 1);
    const to = cap > until ? until : cap;
    chunks.push({ from: cursor, to });
    cursor = addDays(to, 1);
  }
  return chunks;
}

/**
 * Detects metrics whose values are identical (and non-zero) across every
 * sampled window/chunk: that means the API ignored `since`/`until`, so the
 * figure cannot be trusted as a period total and must be stored as null.
 */
export function detectWindowInsensitiveMetrics(
  samples: Record<string, readonly number[]>,
): string[] {
  const result: string[] = [];
  for (const [metric, values] of Object.entries(samples)) {
    const known = values.filter((value) => Number.isFinite(value));
    if (known.length < 2) continue;
    const first = known[0];
    if (first > 0 && known.every((value) => value === first)) {
      result.push(metric);
    }
  }
  return result.sort();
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

/**
 * `metric_type=total_value` variant of `fetchMetricSeries`: one total per
 * metric, falling back metric-by-metric on a metric-class 400.
 */
async function fetchTotalValueMetrics(
  config: MetaConfig,
  ctx: PlatformCollectContext,
  path: string,
  metrics: readonly string[],
  params: Record<string, string>,
  familyLabel: string,
): Promise<Record<string, number | null>> {
  try {
    const body = await requestMetaJson(
      config,
      ctx,
      path,
      { metric: metrics.join(","), ...params },
      familyLabel,
    );
    return parseTotalValueBody(body, metrics);
  } catch (error) {
    if (!isMetricError(error)) throw error;
    const result: Record<string, number | null> = {};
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
        const parsed = parseTotalValueBody(body, [metric]);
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

function insightTimeParams(since: IsoDate, until: IsoDate): Record<string, string> {
  const sinceTs = Math.floor(Date.parse(`${since}T00:00:00.000Z`) / 1000);
  const untilTs = Math.floor(Date.parse(`${until}T23:59:59.000Z`) / 1000);
  return { since: String(sinceTs), until: String(untilTs) };
}

/**
 * Daily series across an arbitrary range, split into <= 30-day chunks and
 * merged by day. A metric-class failure in one chunk keeps the other chunks.
 */
async function fetchMetricSeriesOverRange(
  config: MetaConfig,
  ctx: PlatformCollectContext,
  path: string,
  metrics: readonly string[],
  baseParams: Record<string, string>,
  since: IsoDate,
  until: IsoDate,
  familyLabel: string,
): Promise<Record<string, InsightSeries | null>> {
  const merged: Record<string, InsightSeries | null> = {};
  for (const metric of metrics) merged[metric] = null;
  let firstError: unknown = null;
  let completedChunks = 0;
  for (const chunk of chunkDateRange(since, until)) {
    try {
      const chunkResult = await fetchMetricSeries(
        config,
        ctx,
        path,
        metrics,
        { ...baseParams, ...insightTimeParams(chunk.from, chunk.to) },
        familyLabel,
      );
      completedChunks += 1;
      for (const metric of metrics) {
        const series = chunkResult[metric];
        if (!series || series.size === 0) continue;
        const target = merged[metric] ?? new Map<IsoDate, number>();
        for (const [day, value] of series) target.set(day, value);
        merged[metric] = target;
      }
    } catch (error) {
      if (!isMetricError(error)) throw error;
      if (firstError === null) firstError = error;
    }
  }
  if (completedChunks === 0 && firstError !== null) throw firstError;
  return merged;
}

/**
 * Single daily series across an arbitrary range (chunked <= 30 days). Returns
 * `null` when the metric fails in every chunk (e.g. active_follower_count under
 * the 100-follower threshold).
 */
async function fetchSingleMetricSeriesOverRange(
  config: MetaConfig,
  ctx: PlatformCollectContext,
  path: string,
  metric: string,
  baseParams: Record<string, string>,
  since: IsoDate,
  until: IsoDate,
  familyLabel: string,
): Promise<InsightSeries | null> {
  const merged: InsightSeries = new Map();
  let anySuccess = false;
  for (const chunk of chunkDateRange(since, until)) {
    try {
      const body = await requestMetaJson(
        config,
        ctx,
        path,
        { metric, ...baseParams, ...insightTimeParams(chunk.from, chunk.to) },
        familyLabel,
      );
      anySuccess = true;
      const parsed = parseInsightsBody(body, [metric]);
      const series = parsed[metric];
      if (series) {
        for (const [day, value] of series) merged.set(day, value);
      }
    } catch (error) {
      if (isMetricError(error)) {
        // Try the remaining chunks; one unreadable chunk does not void the rest.
        continue;
      }
      throw error;
    }
  }
  return anySuccess ? merged : null;
}

/** Result of a `total_value` query for one window, split into 30-day chunks. */
export interface TotalValueWindowResult {
  /** Raw per-chunk values (for the window-semantics check). */
  chunks: Array<Record<string, number | null>>;
  /** Sum across chunks; null when the metric is missing in any chunk. */
  additive: Record<string, number | null>;
  /** Single-chunk value; null when the window spans more than one chunk. */
  single: Record<string, number | null>;
}

async function fetchTotalValueWindow(
  config: MetaConfig,
  ctx: PlatformCollectContext,
  path: string,
  metrics: readonly string[],
  from: IsoDate,
  to: IsoDate,
  familyLabel: string,
): Promise<TotalValueWindowResult> {
  const chunks = chunkDateRange(from, to);
  const results: Array<Record<string, number | null>> = [];
  let firstError: unknown = null;
  let completedChunks = 0;
  for (const chunk of chunks) {
    try {
      const values = await fetchTotalValueMetrics(
        config,
        ctx,
        path,
        metrics,
        {
          period: "day",
          metric_type: "total_value",
          ...insightTimeParams(chunk.from, chunk.to),
        },
        familyLabel,
      );
      results.push(values);
      completedChunks += 1;
    } catch (error) {
      if (!isMetricError(error)) throw error;
      if (firstError === null) firstError = error;
      const empty: Record<string, number | null> = {};
      for (const metric of metrics) empty[metric] = null;
      results.push(empty);
    }
  }
  if (completedChunks === 0 && firstError !== null) throw firstError;

  const additive: Record<string, number | null> = {};
  const single: Record<string, number | null> = {};
  for (const metric of metrics) {
    const values = results.map((entry) => entry[metric] ?? null);
    const everyKnown =
      values.length > 0 && values.every((value): value is number => value !== null);
    additive[metric] = everyKnown
      ? (values as number[]).reduce((sum, value) => sum + value, 0)
      : null;
    single[metric] = values.length === 1 ? values[0] : null;
  }
  return { chunks: results, additive, single };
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

/** Daily series metrics that work with `period=day` and no `metric_type`. */
export const INSTAGRAM_DAILY_METRICS = ["reach", "viewers"] as const;

/** Metrics that ONLY work with `metric_type=total_value` (one total/window). */
export const INSTAGRAM_TOTAL_VALUE_METRICS = [
  "views",
  "total_interactions",
  "profile_views",
  "accounts_engaged",
  "likes",
  "comments",
  "shares",
  "saves",
  "replies",
] as const;

/** Graph metric name -> stored extras key (availability.ts metric ids). */
export const INSTAGRAM_TOTAL_VALUE_KEYS: Record<string, string> = {
  views: "views",
  total_interactions: "interactions",
  profile_views: "profileVisits",
  accounts_engaged: "accountsEngaged",
  likes: "likes",
  comments: "comments",
  shares: "shares",
  saves: "saves",
  replies: "replies",
};

/**
 * Unique-account metrics: they cannot be summed across 30-day chunks, so they
 * are stored only for windows that fit in a single request (<= 30 days).
 */
const INSTAGRAM_UNIQUE_METRICS = new Set(["reach", "accounts_engaged"]);

/** Caption-derived title cap (single line, ellipsis on overflow). */
export const META_POST_TITLE_MAX_LENGTH = 120;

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

/**
 * Title from an Instagram caption: collapsed to a single line and truncated.
 * Raw caption text only (no invented names).
 */
export function captionToTitle(caption: unknown): string | null {
  if (typeof caption !== "string") return null;
  const collapsed = caption.replace(/\s+/g, " ").trim();
  if (collapsed.length === 0) return null;
  if (collapsed.length <= META_POST_TITLE_MAX_LENGTH) return collapsed;
  const cut = collapsed.slice(0, META_POST_TITLE_MAX_LENGTH - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > 40 ? cut.slice(0, lastSpace) : cut;
  return `${base.trimEnd()}…`;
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
  const likes = firstNumber(item.like_count);
  const comments = firstNumber(item.comments_count);
  const views = instagramViewsFromMedia(item);
  const engagementRate =
    views !== null && views > 0 && (likes !== null || comments !== null)
      ? (((likes ?? 0) + (comments ?? 0)) / views) * 100
      : null;
  return {
    platform: "instagram",
    postId: id,
    type,
    title: captionToTitle(item.caption),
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
 * Parses `follower_demographics` breakdowns. The real API (verified 2026-12-15)
 * returns ABSOLUTE account counts inside `total_value.breakdowns[].results[]`
 * (`{ dimension_values: ["18-24"], value: 37384 }`). For each dimension the
 * share is `value / sum(values of that dimension)`; labels are kept exactly as
 * returned (raw codes such as `F`, `M`, `ES`, `Sabadell, Cataluña`). With a
 * cross-tabulated breakdown (several `dimension_keys`) each dimension is
 * marginalised by summing its counts across the other dimensions.
 */
export function parseFollowerDemographics(body: unknown): DemographicRow[] {
  const rows: DemographicRow[] = [];
  const data =
    body && typeof body === "object"
      ? (body as { data?: unknown }).data
      : undefined;
  if (!Array.isArray(data)) return rows;

  const kindMap: Record<string, DemographicKind> = {
    age: "age",
    gender: "gender",
    country: "country",
    city: "city",
  };

  // kind -> label -> count (insertion order preserved)
  const counts = new Map<DemographicKind, Map<string, number>>();
  const items = data.filter(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      (entry as { name?: unknown }).name === "follower_demographics",
  );
  const sources = items.length > 0 ? items : data;

  for (const item of sources) {
    if (!item || typeof item !== "object") continue;
    const breakdowns = (item as { total_value?: { breakdowns?: unknown } }).total_value
      ?.breakdowns;
    if (!Array.isArray(breakdowns)) continue;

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
          let bucket = counts.get(kind);
          if (!bucket) {
            bucket = new Map();
            counts.set(kind, bucket);
          }
          bucket.set(label, (bucket.get(label) ?? 0) + value);
        }
      }
    }
  }

  for (const [kind, bucket] of counts) {
    let total = 0;
    for (const value of bucket.values()) total += value;
    if (total <= 0) continue;
    for (const [label, value] of bucket) {
      rows.push({
        platform: "instagram",
        kind,
        label,
        share: value / total,
      });
    }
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

/**
 * One request per dimension: the real API answers 500 when several
 * breakdown dimensions are requested together, and answers 200 with
 * `total_value.breakdowns[]` for each single dimension.
 */
const INSTAGRAM_DEMOGRAPHIC_BREAKDOWNS: readonly string[] = [
  "age",
  "gender",
  "country",
  "city",
];

async function fetchInstagramDemographics(
  config: MetaConfig,
  ctx: PlatformCollectContext,
): Promise<{ rows: DemographicRow[]; notes: string[] }> {
  const rows: DemographicRow[] = [];
  const notes: string[] = [];
  const failed: string[] = [];
  let thresholdOnly = true;
  let lastFailureMessage = "";

  for (const breakdown of INSTAGRAM_DEMOGRAPHIC_BREAKDOWNS) {
    try {
      const body = await requestMetaJson(
        config,
        ctx,
        `/${config.igUserId}/insights`,
        {
          metric: "follower_demographics",
          period: "lifetime",
          metric_type: "total_value",
          breakdown,
          timeframe: "last_30_days",
        },
        "Instagram",
      );
      rows.push(...parseFollowerDemographics(body));
    } catch (error) {
      if (isAuthError(error)) throw error;
      if (!(error instanceof MetaApiError)) throw error;
      failed.push(breakdown);
      lastFailureMessage = (error as MetaApiError).message;
      if (!isDemographicsUnavailable(error)) thresholdOnly = false;
    }
  }

  if (failed.length > 0) {
    if (thresholdOnly && rows.length === 0) {
      notes.push(META_DEMOGRAPHICS_THRESHOLD_NOTE);
    } else if (thresholdOnly) {
      notes.push(
        `${META_DEMOGRAPHICS_THRESHOLD_NOTE} Dimensiones no disponibles: ${failed.join(", ")}.`,
      );
    } else {
      notes.push(
        `Demografía incompleta (${failed.join(", ")}): ${lastFailureMessage}.`,
      );
    }
  } else if (rows.length === 0) {
    notes.push(
      "Demografía no disponible (sin datos o umbral de 100 seguidores no alcanzado).",
    );
  }

  return { rows, notes };
}

export async function collectInstagram(
  env: CollectEnv,
  ctx: PlatformCollectContext,
): Promise<PlatformCollection> {
  const config = readMetaConfig(env);
  const collection = emptyCollection();
  const { igUserId } = config;

  // 1) Daily series (period=day, no metric_type): only reach and viewers work.
  //    Windows are chunked to <= 30 days (Graph hard limit); on a first
  //    collection ctx.since may be 90 days back.
  const dailyInsights = await fetchMetricSeriesOverRange(
    config,
    ctx,
    `/${igUserId}/insights`,
    INSTAGRAM_DAILY_METRICS,
    { period: "day" },
    ctx.since,
    ctx.today,
    "Instagram",
  );

  // 2) Followers: daily `active_follower_count` (cumulative total per day) when
  //    available, else the current `followers_count` snapshot for today.
  const activeFollowers = await fetchSingleMetricSeriesOverRange(
    config,
    ctx,
    `/${igUserId}/insights`,
    "active_follower_count",
    { period: "day" },
    ctx.since,
    ctx.today,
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

  // 4) Daily rows for [since, today]. Instagram gives NO daily views series
  //    (views only exists as a window total_value), so `views` stays null.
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
      views: null,
      reach: seriesValue("reach"),
      posts: postsByDate.get(day) ?? 0,
      extras: {
        viewers: seriesValue("viewers"),
      },
    };
  });
  collection.daily = dailyRows;

  // 5) Period total_value queries for every preset window AND its previous
  //    window (same length immediately before), so variations are computable.
  const targets: Array<{ from: IsoDate; to: IsoDate }> = [];
  for (const window of ctx.windows) {
    targets.push({ from: window.from, to: window.to });
    const previous = previousWindow(window);
    targets.push({ from: previous.from, to: previous.to });
  }
  const queryMetrics = [...INSTAGRAM_TOTAL_VALUE_METRICS, "reach"];
  const windowResults: Array<{
    from: IsoDate;
    to: IsoDate;
    result: TotalValueWindowResult;
  }> = [];
  const samples: Record<string, number[]> = {};
  for (const target of targets) {
    const result = await fetchTotalValueWindow(
      config,
      ctx,
      `/${igUserId}/insights`,
      queryMetrics,
      target.from,
      target.to,
      "Instagram",
    );
    for (const chunkValues of result.chunks) {
      for (const [metric, value] of Object.entries(chunkValues)) {
        if (value === null) continue;
        (samples[metric] ??= []).push(value);
      }
    }
    windowResults.push({ ...target, result });
  }

  // Window-semantics guard: if a metric returns the same non-zero value for
  // every window/chunk the API ignored since/until -> discard it (null + note).
  const insensitive = new Set(detectWindowInsensitiveMetrics(samples));
  if (insensitive.size > 0) {
    const keys = [...insensitive]
      .map((metric) => INSTAGRAM_TOTAL_VALUE_KEYS[metric] ?? metric)
      .sort();
    collection.notes.push(
      `La API de Instagram devuelve el mismo valor para ventanas de distinta duración en: ${keys.join(", ")}. Se almacena null porque la métrica no respeta since/until.`,
    );
  }

  const reachRows: PeriodReachRow[] = [];
  const extrasRows: PeriodExtrasRow[] = [];
  let reachLimitedByChunks = false;
  let engagementMissing = false;

  for (const entry of windowResults) {
    const { result } = entry;
    const chunkCount = result.chunks.length;

    let reach: number | null;
    if (insensitive.has("reach")) {
      reach = null;
    } else if (chunkCount > 1) {
      // Unique accounts cannot be summed across 30-day chunks.
      reach = null;
      reachLimitedByChunks = true;
    } else {
      reach = result.single.reach ?? null;
    }
    reachRows.push({
      platform: "instagram",
      fromDate: entry.from,
      toDate: entry.to,
      reach,
    });

    const extras: Record<string, number | null> = {};
    for (const metric of INSTAGRAM_TOTAL_VALUE_METRICS) {
      const key = INSTAGRAM_TOTAL_VALUE_KEYS[metric];
      if (insensitive.has(metric)) {
        extras[key] = null;
      } else if (INSTAGRAM_UNIQUE_METRICS.has(metric)) {
        extras[key] = chunkCount > 1 ? null : result.single[metric] ?? null;
      } else {
        extras[key] = result.additive[metric] ?? null;
      }
    }
    const interactions = extras.interactions ?? null;
    const engagementRate =
      interactions !== null && reach !== null && reach > 0
        ? (interactions / reach) * 100
        : null;
    if (engagementRate === null) engagementMissing = true;
    extras.engagementRate = engagementRate;

    extrasRows.push({
      platform: "instagram",
      fromDate: entry.from,
      toDate: entry.to,
      extras,
    });
  }

  collection.periodReach = reachRows;
  collection.periodExtras = extrasRows;

  const anyReach = reachRows.some((row) => row.reach !== null);
  if (!anyReach) {
    collection.notes.push(INSTAGRAM_PERIOD_REACH_UNAVAILABLE);
  } else if (reachLimitedByChunks) {
    collection.notes.push(INSTAGRAM_WINDOW_REACH_LIMIT_NOTE);
  }
  if (engagementMissing) {
    collection.notes.push(INSTAGRAM_ENGAGEMENT_UNAVAILABLE_NOTE);
  }

  // 6) Demographics (one breakdown per request; threshold errors are notes).
  const demographics = await fetchInstagramDemographics(config, ctx);
  collection.demographics = demographics.rows;
  collection.notes.push(...demographics.notes);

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
 * `page_follows` returns the cumulative follower total per day (verified
 * 2026-12-15: 124829 ... 125018 over 7 days). If the values are clearly deltas
 * (every value far below the last known total before the refetched window),
 * they are accumulated from that baseline. Without a baseline the series is
 * interpreted as totals (documented assumption, also reported in the status
 * notes when deltas are detected).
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
  return {
    platform: "facebook",
    postId: id,
    type,
    title: captionToTitle(item.message),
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

  // Facebook answers metric_type=total_value with 200 but no `total_value`
  // (verified 2026-12-15), so there is no window-unique reach: null + note.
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
