/**
 * Server-only persistence layer for the analytics dashboard (Fase 4).
 *
 * The daily collectors (Meta / YouTube / manual CSV) will write through the
 * `AnalyticsStore` contract below. Every write is upsert-based (or replace-all
 * for demographics) so re-running a collector never duplicates rows.
 *
 * No top-level side effects: the Supabase client is only created inside
 * `getStore`, and `createAnalyticsStore` accepts an injected client so tests
 * can exercise the store without a network or credentials.
 */

import { createClient } from "@supabase/supabase-js";
import { isValidIsoDate } from "./period";
import {
  isPlatformId,
  PLATFORM_IDS,
  type AnalyticsDataset,
  type DailyPoint,
  type DemographicShare,
  type IntegrationState,
  type IsoDate,
  type IsoDateTime,
  type PlatformDemographics,
  type PlatformId,
  type PlatformSeries,
  type PlatformStatus,
  type PostRecord,
  type PostType,
} from "./types";

// ---------------------------------------------------------------------------
// Tables and conflict keys (single source of truth for the collectors)
// ---------------------------------------------------------------------------

export const ANALYTICS_TABLES = {
  daily: "analytics_metric_daily",
  periodReach: "analytics_period_reach",
  periodExtras: "analytics_period_extras",
  posts: "analytics_posts",
  demographics: "analytics_demographics",
  platformStatus: "analytics_platform_status",
} as const;

export const UPSERT_CONFLICT_KEYS = {
  daily: "platform,day",
  periodReach: "platform,from_date,to_date",
  periodExtras: "platform,from_date,to_date",
  posts: "platform,post_id",
  demographics: "platform,kind,label",
  platformStatus: "platform",
} as const;

export const UPSERT_CHUNK_SIZE = 500;

// ---------------------------------------------------------------------------
// Storage-facing row types
// ---------------------------------------------------------------------------

export type DemographicKind = "gender" | "age" | "country" | "city";
export type PlatformStatusSource = "api" | "manual" | "none";

export interface DailyMetricRow {
  platform: PlatformId;
  day: IsoDate;
  followers: number | null;
  /** Video views or Spotify audio plays for that day. */
  views: number | null;
  /** Daily unique-reach snapshot (non-deduplicated across days). */
  reach: number | null;
  posts: number | null;
  /** Daily extras such as likes, comments, shares, saves or watch time. */
  extras: Record<string, number | null>;
}

export interface PeriodReachRow {
  platform: PlatformId;
  fromDate: IsoDate;
  toDate: IsoDate;
  /** Unique accounts for the exact window; null when not available. */
  reach: number | null;
}

export interface PeriodExtrasRow {
  platform: PlatformId;
  fromDate: IsoDate;
  toDate: IsoDate;
  extras: Record<string, number | null>;
}

export interface StoredPostRow {
  platform: PlatformId;
  postId: string;
  type: PostType | null;
  title: string | null;
  publishedAt: IsoDate | null;
  thumbnailUrl: string | null;
  url: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  engagementRate: number | null;
}

export interface DemographicRow {
  platform: PlatformId;
  kind: DemographicKind;
  label: string;
  /** Share as provided by the source (0..1); never renormalised here. */
  share: number;
}

export interface StoredStatusRow {
  platform: PlatformId;
  state: IntegrationState;
  source: PlatformStatusSource;
  lastUpdated: IsoDateTime | null;
  message: string | null;
}

/** Daily rows grouped by platform, as returned by `getDatasetForDays`. */
export interface PlatformDailyData {
  platform: PlatformId;
  days: DailyMetricRow[];
}

// ---------------------------------------------------------------------------
// Environment and configuration
// ---------------------------------------------------------------------------

export interface AnalyticsStoreEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  [key: string]: unknown;
}

function readEnvString(env: AnalyticsStoreEnv, key: keyof AnalyticsStoreEnv): string {
  const value = env[key];
  return typeof value === "string" ? value.trim() : "";
}

/** True when both server-side Supabase variables are present and non-empty. */
export function isSupabaseConfigured(env: AnalyticsStoreEnv | undefined | null): boolean {
  if (!env) return false;
  return Boolean(readEnvString(env, "SUPABASE_URL") && readEnvString(env, "SUPABASE_SERVICE_ROLE_KEY"));
}

// ---------------------------------------------------------------------------
// Injectable Supabase client surface
// ---------------------------------------------------------------------------

export interface StoreError {
  message: string;
  code?: string;
  details?: string;
  hint?: string;
}

export interface StoreResult<T = unknown> {
  data: T | null;
  error: StoreError | null;
}

export interface StoreQuery extends PromiseLike<StoreResult<unknown>> {
  eq(column: string, value: string | number): StoreQuery;
  gte(column: string, value: string | number): StoreQuery;
  lte(column: string, value: string | number): StoreQuery;
  order(column: string, options?: { ascending?: boolean }): StoreQuery;
  maybeSingle(): PromiseLike<StoreResult<unknown>>;
}

export interface StoreTable {
  upsert(
    rows: Record<string, unknown>[],
    options: { onConflict: string },
  ): PromiseLike<StoreResult<unknown>>;
  insert(rows: Record<string, unknown>[]): PromiseLike<StoreResult<unknown>>;
  delete(): StoreQuery;
  select(columns: string): StoreQuery;
}

export interface StoreClient {
  from(table: string): StoreTable;
}

// ---------------------------------------------------------------------------
// Validation helpers (pure, exported for tests and collectors)
// ---------------------------------------------------------------------------

const DEMOGRAPHIC_KINDS: readonly DemographicKind[] = ["gender", "age", "country", "city"];
const INTEGRATION_STATES: readonly IntegrationState[] = ["ok", "stale", "error", "not-connected"];
const STATUS_SOURCES: readonly PlatformStatusSource[] = ["api", "manual", "none"];
const POST_TYPES: readonly PostType[] = ["reel", "short", "video", "story", "episode", "post"];

export function assertPlatformId(value: string, context = "platform"): PlatformId {
  if (typeof value !== "string" || !isPlatformId(value)) {
    throw new Error(`Unknown platform "${String(value)}" (${context})`);
  }
  return value;
}

export function assertIsoDate(value: string, context: string): IsoDate {
  if (typeof value !== "string" || !isValidIsoDate(value)) {
    throw new Error(`Invalid ISO date "${String(value)}" (${context})`);
  }
  return value;
}

export function assertDateWindow(from: IsoDate, to: IsoDate, context: string): void {
  assertIsoDate(from, `${context}.from`);
  assertIsoDate(to, `${context}.to`);
  if (from > to) throw new Error(`Invalid date window ${from}..${to} (${context})`);
}

export function assertDemographicKind(value: string, context = "demographic kind"): DemographicKind {
  if (typeof value !== "string" || !DEMOGRAPHIC_KINDS.includes(value as DemographicKind)) {
    throw new Error(`Unknown demographic kind "${String(value)}" (${context})`);
  }
  return value as DemographicKind;
}

function assertIntegrationState(value: string, context: string): IntegrationState {
  if (typeof value !== "string" || !INTEGRATION_STATES.includes(value as IntegrationState)) {
    throw new Error(`Unknown integration state "${String(value)}" (${context})`);
  }
  return value as IntegrationState;
}

function assertStatusSource(value: string, context: string): PlatformStatusSource {
  if (typeof value !== "string" || !STATUS_SOURCES.includes(value as PlatformStatusSource)) {
    throw new Error(`Unknown platform status source "${String(value)}" (${context})`);
  }
  return value as PlatformStatusSource;
}

function assertStoredPostType(value: string, context: string): PostType {
  if (typeof value !== "string" || !POST_TYPES.includes(value as PostType)) {
    throw new Error(`Unknown post type "${String(value)}" (${context})`);
  }
  return value as PostType;
}

function assertNullableNumber(value: unknown, context: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${context}: expected a finite number or null`);
  }
  return value;
}

function assertNullableString(value: unknown, context: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error(`${context}: expected a string or null`);
  return value;
}

/**
 * Splits rows into batches for batched upserts (Supabase/PostgREST request
 * size limits). Pure and deterministic.
 */
export function chunkRows<T>(rows: readonly T[], size = UPSERT_CHUNK_SIZE): T[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(`Invalid chunk size: ${String(size)}`);
  }
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// Row payload normalisation
// ---------------------------------------------------------------------------

function normalizeExtras(extras: unknown, context: string): Record<string, number | null> {
  if (extras === null || extras === undefined) return {};
  if (typeof extras !== "object" || Array.isArray(extras)) {
    throw new Error(`${context}: extras must be an object`);
  }
  const result: Record<string, number | null> = {};
  for (const [key, value] of Object.entries(extras as Record<string, unknown>)) {
    if (value === null) {
      result[key] = null;
      continue;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      result[key] = value;
      continue;
    }
    throw new Error(`${context}: extra "${key}" must be a finite number or null`);
  }
  return result;
}

function dailyRowToDb(row: DailyMetricRow): Record<string, unknown> {
  const context = "daily row";
  return {
    platform: assertPlatformId(row.platform, context),
    day: assertIsoDate(row.day, context),
    followers: assertNullableNumber(row.followers, `${context}.followers`),
    views: assertNullableNumber(row.views, `${context}.views`),
    reach: assertNullableNumber(row.reach, `${context}.reach`),
    posts: assertNullableNumber(row.posts, `${context}.posts`),
    extras: normalizeExtras(row.extras, `${context}.extras`),
  };
}

function periodReachRowToDb(row: PeriodReachRow): Record<string, unknown> {
  const context = "period reach row";
  assertDateWindow(row.fromDate, row.toDate, context);
  return {
    platform: assertPlatformId(row.platform, context),
    from_date: row.fromDate,
    to_date: row.toDate,
    reach: assertNullableNumber(row.reach, `${context}.reach`),
  };
}

function periodExtrasRowToDb(row: PeriodExtrasRow): Record<string, unknown> {
  const context = "period extras row";
  assertDateWindow(row.fromDate, row.toDate, context);
  return {
    platform: assertPlatformId(row.platform, context),
    from_date: row.fromDate,
    to_date: row.toDate,
    extras: normalizeExtras(row.extras, `${context}.extras`),
  };
}

function postRowToDb(post: StoredPostRow): Record<string, unknown> {
  const context = "post row";
  if (typeof post.postId !== "string" || post.postId.trim() === "") {
    throw new Error(`${context}: postId must be a non-empty string`);
  }
  const type =
    post.type === null || post.type === undefined
      ? null
      : assertStoredPostType(post.type, `${context}.type`);
  const publishedAt =
    post.publishedAt === null || post.publishedAt === undefined
      ? null
      : assertIsoDate(post.publishedAt, `${context}.publishedAt`);
  return {
    platform: assertPlatformId(post.platform, context),
    post_id: post.postId,
    type,
    title: assertNullableString(post.title, `${context}.title`),
    published_at: publishedAt,
    thumbnail_url: assertNullableString(post.thumbnailUrl, `${context}.thumbnailUrl`),
    url: assertNullableString(post.url, `${context}.url`),
    views: assertNullableNumber(post.views, `${context}.views`),
    likes: assertNullableNumber(post.likes, `${context}.likes`),
    comments: assertNullableNumber(post.comments, `${context}.comments`),
    shares: assertNullableNumber(post.shares, `${context}.shares`),
    engagement_rate: assertNullableNumber(post.engagementRate, `${context}.engagementRate`),
  };
}

function demographicRowToDb(row: DemographicRow): Record<string, unknown> {
  const context = "demographic row";
  const platform = assertPlatformId(row.platform, context);
  const kind = assertDemographicKind(row.kind, context);
  if (typeof row.label !== "string" || row.label.trim() === "") {
    throw new Error(`${context}: label must be a non-empty string`);
  }
  if (typeof row.share !== "number" || !Number.isFinite(row.share)) {
    throw new Error(`${context}: share must be a finite number`);
  }
  return { platform, kind, label: row.label, share: row.share };
}

function statusRowToDb(status: StoredStatusRow): Record<string, unknown> {
  const context = "platform status";
  return {
    platform: assertPlatformId(status.platform, context),
    state: assertIntegrationState(status.state, context),
    source: assertStatusSource(status.source, context),
    last_updated: assertNullableString(status.lastUpdated, `${context}.lastUpdated`),
    message: assertNullableString(status.message, `${context}.message`),
  };
}

// ---------------------------------------------------------------------------
// Database row parsing (snake_case -> camelCase, validated)
// ---------------------------------------------------------------------------

function asRow(value: unknown, context: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${context}: expected a row object`);
  }
  return value as Record<string, unknown>;
}

function readString(row: Record<string, unknown>, key: string, context: string): string {
  const value = row[key];
  if (typeof value !== "string") {
    throw new Error(`${context}: column "${key}" must be a string`);
  }
  return value;
}

function readNullableString(
  row: Record<string, unknown>,
  key: string,
  context: string,
): string | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new Error(`${context}: column "${key}" must be a string or null`);
  }
  return value;
}

function readNullableNumber(
  row: Record<string, unknown>,
  key: string,
  context: string,
): number | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${context}: column "${key}" must be a finite number or null`);
  }
  return value;
}

function readNumber(row: Record<string, unknown>, key: string, context: string): number {
  const value = readNullableNumber(row, key, context);
  if (value === null) throw new Error(`${context}: column "${key}" must be a number`);
  return value;
}

function parseNullableIsoDate(value: string | null, context: string): IsoDate | null {
  if (value === null) return null;
  return assertIsoDate(value, context);
}

function parseExtrasValue(value: unknown, context: string): Record<string, number | null> {
  return normalizeExtras(value, `${context}.extras`);
}

export function parseDailyDbRow(value: unknown, context = "daily row"): DailyMetricRow {
  const row = asRow(value, context);
  return {
    platform: assertPlatformId(readString(row, "platform", context), context),
    day: assertIsoDate(readString(row, "day", context), context),
    followers: readNullableNumber(row, "followers", context),
    views: readNullableNumber(row, "views", context),
    reach: readNullableNumber(row, "reach", context),
    posts: readNullableNumber(row, "posts", context),
    extras: parseExtrasValue(row.extras, context),
  };
}

export function parsePostDbRow(value: unknown, context = "post row"): StoredPostRow {
  const row = asRow(value, context);
  const rawType = readNullableString(row, "type", context);
  return {
    platform: assertPlatformId(readString(row, "platform", context), context),
    postId: readString(row, "post_id", context),
    type: rawType === null ? null : assertStoredPostType(rawType, `${context}.type`),
    title: readNullableString(row, "title", context),
    publishedAt: parseNullableIsoDate(
      readNullableString(row, "published_at", context),
      `${context}.published_at`,
    ),
    thumbnailUrl: readNullableString(row, "thumbnail_url", context),
    url: readNullableString(row, "url", context),
    views: readNullableNumber(row, "views", context),
    likes: readNullableNumber(row, "likes", context),
    comments: readNullableNumber(row, "comments", context),
    shares: readNullableNumber(row, "shares", context),
    engagementRate: readNullableNumber(row, "engagement_rate", context),
  };
}

export function parseDemographicDbRow(value: unknown, context = "demographic row"): DemographicRow {
  const row = asRow(value, context);
  return {
    platform: assertPlatformId(readString(row, "platform", context), context),
    kind: assertDemographicKind(readString(row, "kind", context), context),
    label: readString(row, "label", context),
    share: readNumber(row, "share", context),
  };
}

export function parseStatusDbRow(value: unknown, context = "platform status row"): StoredStatusRow {
  const row = asRow(value, context);
  return {
    platform: assertPlatformId(readString(row, "platform", context), context),
    state: assertIntegrationState(readString(row, "state", context), context),
    source: assertStatusSource(readString(row, "source", context), context),
    lastUpdated: readNullableString(row, "last_updated", context),
    message: readNullableString(row, "message", context),
  };
}

// ---------------------------------------------------------------------------
// Pure builders (tested without network)
// ---------------------------------------------------------------------------

export function defaultPlatformStatus(platform: PlatformId): PlatformStatus {
  return {
    platform,
    state: "not-connected",
    lastUpdated: null,
    source: "none",
    message: "Integración pendiente de conectar.",
  };
}

export function toPlatformStatus(row: StoredStatusRow): PlatformStatus {
  const context = "platform status";
  const status: PlatformStatus = {
    platform: assertPlatformId(row.platform, context),
    state: assertIntegrationState(row.state, context),
    lastUpdated: row.lastUpdated,
    source: assertStatusSource(row.source, context),
  };
  if (row.message !== null && row.message !== undefined) status.message = row.message;
  return status;
}

function emptyDemographics(platform: PlatformId): PlatformDemographics {
  return {
    platform,
    available: false,
    reason: "Sin datos demográficos almacenados.",
    gender: [],
    age: [],
    countries: [],
    cities: [],
    spainShare: null,
    source: "—",
    updatedAt: null,
    window: null,
    population: null,
    populationLabel: null,
  };
}

/**
 * Groups raw demographic rows by platform and kind into the dashboard shape.
 * Shares are preserved exactly as stored: this function never invents or
 * renormalises distributions.
 */
export function buildDemographicsFromRows(
  rows: readonly DemographicRow[],
): Record<PlatformId, PlatformDemographics> {
  const grouped: Record<
    PlatformId,
    {
      gender: DemographicShare[];
      age: DemographicShare[];
      countries: DemographicShare[];
      cities: DemographicShare[];
      count: number;
    }
  > = {} as Record<
    PlatformId,
    {
      gender: DemographicShare[];
      age: DemographicShare[];
      countries: DemographicShare[];
      cities: DemographicShare[];
      count: number;
    }
  >;
  for (const platform of PLATFORM_IDS) {
    grouped[platform] = {
      gender: [],
      age: [],
      countries: [],
      cities: [],
      count: 0,
    };
  }

  for (const row of rows) {
    const context = "demographic row";
    const platform = assertPlatformId(row.platform, context);
    const kind = assertDemographicKind(row.kind, context);
    if (typeof row.label !== "string" || row.label.trim() === "") {
      throw new Error(`${context}: label must be a non-empty string`);
    }
    if (typeof row.share !== "number" || !Number.isFinite(row.share)) {
      throw new Error(`${context}: share must be a finite number`);
    }
    const share: DemographicShare = { label: row.label, share: row.share };
    const bucket = grouped[platform];
    switch (kind) {
      case "gender":
        bucket.gender.push(share);
        break;
      case "age":
        bucket.age.push(share);
        break;
      case "country":
        bucket.countries.push(share);
        break;
      case "city":
        bucket.cities.push(share);
        break;
    }
    bucket.count += 1;
  }

  const result = {} as Record<PlatformId, PlatformDemographics>;
  for (const platform of PLATFORM_IDS) {
    const bucket = grouped[platform];
    if (bucket.count === 0) {
      result[platform] = emptyDemographics(platform);
      continue;
    }
    const spain = bucket.countries.find((entry) => entry.label === "España");
    // The stored demographics table has no date, window or population
    // columns: those metadata stay null (never invented).
    result[platform] = {
      platform,
      available: true,
      gender: bucket.gender,
      age: bucket.age,
      countries: bucket.countries,
      cities: bucket.cities,
      spainShare: spain ? spain.share : null,
      source: "Datos almacenados en la base de datos",
      updatedAt: null,
      window: null,
      population: null,
      populationLabel: null,
    };
  }
  return result;
}

/** Maps stored posts inside a date window (inclusive) to dashboard posts. */
export function postsInWindow(
  rows: readonly StoredPostRow[],
  from: IsoDate,
  to: IsoDate,
): PostRecord[] {
  assertDateWindow(from, to, "postsInWindow");
  const result: PostRecord[] = [];
  for (const row of rows) {
    const platform = assertPlatformId(row.platform, "post row");
    if (row.publishedAt === null || row.publishedAt === undefined) continue;
    const publishedAt = assertIsoDate(row.publishedAt, "post row.publishedAt");
    if (publishedAt < from || publishedAt > to) continue;
    result.push({
      id: row.postId,
      platform,
      type: row.type === null || row.type === undefined ? "post" : row.type,
      title: row.title ?? "",
      date: publishedAt,
      thumbnail: row.thumbnailUrl ?? null,
      url: row.url ?? null,
      views: row.views ?? null,
      likes: row.likes ?? null,
      comments: row.comments ?? null,
      shares: row.shares ?? null,
      engagementRate: row.engagementRate ?? null,
    });
  }
  return result;
}

export interface StoredDatasetInput {
  today: IsoDate;
  /** Window used for posts (daily rows are already queried for that window). */
  window: { from: IsoDate; to: IsoDate };
  daily: readonly PlatformDailyData[];
  posts: readonly StoredPostRow[];
  demographics: Record<PlatformId, PlatformDemographics>;
  statuses: Record<PlatformId, PlatformStatus>;
  periodReach: readonly PeriodReachRow[];
  periodExtras: readonly PeriodExtrasRow[];
}

function windowKey(platform: PlatformId, from: IsoDate, to: IsoDate): string {
  return `${platform}|${from}|${to}`;
}

/**
 * Assembles an `AnalyticsDataset` from persisted rows. Reach is only resolved
 * by exact window match. Manual TikTok counter fields are additive by day;
 * unique viewers and reach are never summed across dates.
 */
export function assembleStoredDataset(input: StoredDatasetInput): AnalyticsDataset {
  const series = {} as Record<PlatformId, PlatformSeries>;
  for (const platform of PLATFORM_IDS) {
    series[platform] = { platform, days: [] };
  }
  for (const entry of input.daily) {
    const platform = assertPlatformId(entry.platform, "daily data");
    const days: DailyPoint[] = entry.days
      .map((row) => {
        const rowPlatform = assertPlatformId(row.platform, "daily row");
        if (rowPlatform !== platform) {
          throw new Error(
            `daily row platform mismatch: expected "${platform}", got "${rowPlatform}"`,
          );
        }
        const posts = assertNullableNumber(row.posts, "daily row.posts");
        return {
          date: assertIsoDate(row.day, "daily row.day"),
          followers: assertNullableNumber(row.followers, "daily row.followers"),
          views: assertNullableNumber(row.views, "daily row.views"),
          posts: posts ?? 0,
        } satisfies DailyPoint;
      })
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    series[platform] = { platform, days };
  }

  const reachMap = new Map<string, number | null>();
  for (const row of input.periodReach) {
    const platform = assertPlatformId(row.platform, "period reach row");
    assertDateWindow(row.fromDate, row.toDate, "period reach row");
    reachMap.set(
      windowKey(platform, row.fromDate, row.toDate),
      assertNullableNumber(row.reach, "period reach row.reach"),
    );
  }

  const extrasMap = new Map<string, Record<string, number | null>>();
  for (const row of input.periodExtras) {
    const platform = assertPlatformId(row.platform, "period extras row");
    assertDateWindow(row.fromDate, row.toDate, "period extras row");
    extrasMap.set(
      windowKey(platform, row.fromDate, row.toDate),
      normalizeExtras(row.extras, "period extras row.extras"),
    );
  }

  const manualTikTok = input.statuses?.tiktok?.source === "manual"
    ? input.daily.find((entry) => entry.platform === "tiktok")?.days ?? []
    : [];
  const reach = {} as AnalyticsDataset["reach"];
  const extras = {} as AnalyticsDataset["extras"];
  for (const platform of PLATFORM_IDS) {
    reach[platform] = (from, to) =>
      reachMap.get(windowKey(platform, from, to)) ?? null;
    extras[platform] = (from, to) => {
      const found = extrasMap.get(windowKey(platform, from, to));
      if (found) return { ...found };
      if (platform !== "tiktok" || manualTikTok.length === 0) return {};
      const days = manualTikTok.filter((row) => row.day >= from && row.day <= to);
      if (days.length === 0) return {};
      const sum = (pick: (row: DailyMetricRow) => number | null | undefined): number | null => {
        const values = days.map(pick).filter((value): value is number =>
          typeof value === "number" && Number.isFinite(value));
        return values.length ? values.reduce((total, value) => total + value, 0) : null;
      };
      const views = sum((row) => row.views);
      const likes = sum((row) => row.extras.likes);
      const comments = sum((row) => row.extras.comments);
      const shares = sum((row) => row.extras.shares);
      const engagementRate = views !== null && views > 0 && likes !== null && comments !== null && shares !== null &&
        days.every((row) => [row.views, row.extras.likes, row.extras.comments, row.extras.shares].every(Number.isFinite))
        ? ((likes + comments + shares) / views) * 100 : null;
      return { views, profileVisits: sum((row) => row.extras.profileVisits), likes, comments, shares, engagementRate };
    };
  }

  const demographics = {} as Record<PlatformId, PlatformDemographics>;
  const status = {} as Record<PlatformId, PlatformStatus>;
  let updatedAt: IsoDateTime | null = null;
  for (const platform of PLATFORM_IDS) {
    demographics[platform] = input.demographics?.[platform] ?? emptyDemographics(platform);
    const platformStatus = input.statuses?.[platform] ?? defaultPlatformStatus(platform);
    status[platform] = platformStatus;
    if (platformStatus.lastUpdated !== null) {
      if (
        updatedAt === null ||
        Date.parse(platformStatus.lastUpdated) > Date.parse(updatedAt)
      ) {
        updatedAt = platformStatus.lastUpdated;
      }
    }
  }

  return {
    isDemo: false,
    today: input.today,
    series,
    posts: postsInWindow(input.posts, input.window.from, input.window.to),
    demographics,
    reach,
    extras,
    status,
    updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Store contract
// ---------------------------------------------------------------------------

export interface AnalyticsStore {
  /** Idempotent ON CONFLICT DO UPDATE, batched in chunks of 500. */
  upsertDaily(rows: DailyMetricRow[]): Promise<void>;
  upsertPeriodReach(rows: PeriodReachRow[]): Promise<void>;
  upsertPeriodExtras(rows: PeriodExtrasRow[]): Promise<void>;
  /** Idempotent ON CONFLICT update of post metrics; never duplicates. */
  upsertPosts(posts: StoredPostRow[]): Promise<void>;
  /** Replace-all per platform+kind: delete that group, then insert. */
  upsertDemographics(rows: DemographicRow[]): Promise<void>;
  setPlatformStatus(status: StoredStatusRow): Promise<void>;
  /** All platforms' daily rows in the inclusive date range. */
  getDatasetForDays(from: IsoDate, to: IsoDate): Promise<PlatformDailyData[]>;
  /** Exact-window unique reach; null when no row or stored as null. */
  getPeriodReach(platform: PlatformId, from: IsoDate, to: IsoDate): Promise<number | null>;
  /** Exact-window period extras; {} when absent. */
  getPeriodExtras(
    platform: PlatformId,
    from: IsoDate,
    to: IsoDate,
  ): Promise<Record<string, number | null>>;
  /** All platforms' reach and extras for the exact date pair. */
  getPeriodMetrics(from: IsoDate, to: IsoDate): Promise<{
    reach: PeriodReachRow[];
    extras: PeriodExtrasRow[];
  }>;
  /** Posts with published_at inside the inclusive window. */
  getPosts(from: IsoDate, to: IsoDate): Promise<StoredPostRow[]>;
  getDemographics(): Promise<Record<PlatformId, PlatformDemographics>>;
  getPlatformStatuses(): Promise<Record<PlatformId, PlatformStatus>>;
}

// ---------------------------------------------------------------------------
// Supabase request helpers
// ---------------------------------------------------------------------------

function wrapError(context: string, cause: unknown): Error {
  const message = cause instanceof Error ? cause.message : String(cause);
  console.error(`[analytics/store] ${context}: ${message}`);
  return new Error(`${context}: ${message}`);
}

async function write(
  query: PromiseLike<StoreResult<unknown>>,
  context: string,
): Promise<void> {
  const { error } = await query;
  if (error) throw new Error(error.message);
}

async function readMany(
  query: StoreQuery,
  context: string,
): Promise<Record<string, unknown>[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data)) throw new Error(`${context}: expected an array of rows`);
  return data.map((value, index) => asRow(value, `${context}[${index}]`));
}

async function readMaybeSingle(
  query: PromiseLike<StoreResult<unknown>>,
  context: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  if (data === null || data === undefined) return null;
  if (Array.isArray(data)) {
    return data.length ? asRow(data[0], context) : null;
  }
  return asRow(data, context);
}

async function upsertBatches(
  client: StoreClient,
  table: string,
  onConflict: string,
  rows: Record<string, unknown>[],
): Promise<void> {
  for (const chunk of chunkRows(rows)) {
    await write(
      client.from(table).upsert(chunk, { onConflict }),
      `${table} upsert`,
    );
  }
}

// ---------------------------------------------------------------------------
// Store factory (client injected for tests)
// ---------------------------------------------------------------------------

/**
 * Builds an `AnalyticsStore` over an injected Supabase-like client. Validation
 * happens before any network call; failures are logged and thrown with context
 * so collectors can decide their own retry policy.
 */
export function createAnalyticsStore(client: StoreClient): AnalyticsStore {
  return {
    async upsertDaily(rows) {
      try {
        const timestamp = new Date().toISOString();
        const payload = rows.map((row) => ({
          ...dailyRowToDb(row),
          updated_at: timestamp,
        }));
        await upsertBatches(
          client,
          ANALYTICS_TABLES.daily,
          UPSERT_CONFLICT_KEYS.daily,
          payload,
        );
      } catch (error) {
        throw wrapError("upsertDaily", error);
      }
    },

    async upsertPeriodReach(rows) {
      try {
        const timestamp = new Date().toISOString();
        const payload = rows.map((row) => ({
          ...periodReachRowToDb(row),
          updated_at: timestamp,
        }));
        await upsertBatches(
          client,
          ANALYTICS_TABLES.periodReach,
          UPSERT_CONFLICT_KEYS.periodReach,
          payload,
        );
      } catch (error) {
        throw wrapError("upsertPeriodReach", error);
      }
    },

    async upsertPeriodExtras(rows) {
      try {
        const timestamp = new Date().toISOString();
        const payload = rows.map((row) => ({
          ...periodExtrasRowToDb(row),
          updated_at: timestamp,
        }));
        await upsertBatches(
          client,
          ANALYTICS_TABLES.periodExtras,
          UPSERT_CONFLICT_KEYS.periodExtras,
          payload,
        );
      } catch (error) {
        throw wrapError("upsertPeriodExtras", error);
      }
    },

    async upsertPosts(posts) {
      try {
        const timestamp = new Date().toISOString();
        const payload = posts.map((post) => ({
          ...postRowToDb(post),
          updated_at: timestamp,
        }));
        await upsertBatches(
          client,
          ANALYTICS_TABLES.posts,
          UPSERT_CONFLICT_KEYS.posts,
          payload,
        );
      } catch (error) {
        throw wrapError("upsertPosts", error);
      }
    },

    async upsertDemographics(rows) {
      try {
        const timestamp = new Date().toISOString();
        const payload: Record<string, unknown>[] = rows.map((row) => ({
          ...demographicRowToDb(row),
          updated_at: timestamp,
        }));
        const groups = new Map<
          string,
          { platform: PlatformId; kind: DemographicKind; rows: Record<string, unknown>[] }
        >();
        for (const dbRow of payload) {
          const platform = dbRow.platform as PlatformId;
          const kind = dbRow.kind as DemographicKind;
          const key = `${platform}|${kind}`;
          let group = groups.get(key);
          if (!group) {
            group = { platform, kind, rows: [] };
            groups.set(key, group);
          }
          group.rows.push(dbRow);
        }
        for (const group of groups.values()) {
          const removal = client
            .from(ANALYTICS_TABLES.demographics)
            .delete()
            .eq("platform", group.platform)
            .eq("kind", group.kind);
          await write(removal, "analytics_demographics delete");
          for (const chunk of chunkRows(group.rows)) {
            await write(
              client.from(ANALYTICS_TABLES.demographics).insert(chunk),
              "analytics_demographics insert",
            );
          }
        }
      } catch (error) {
        throw wrapError("upsertDemographics", error);
      }
    },

    async setPlatformStatus(status) {
      try {
        const payload = statusRowToDb(status);
        await write(
          client
            .from(ANALYTICS_TABLES.platformStatus)
            .upsert([payload], { onConflict: UPSERT_CONFLICT_KEYS.platformStatus }),
          "analytics_platform_status upsert",
        );
      } catch (error) {
        throw wrapError("setPlatformStatus", error);
      }
    },

    async getDatasetForDays(from, to) {
      try {
        assertDateWindow(from, to, "getDatasetForDays");
        const results = await Promise.all(
          PLATFORM_IDS.map(async (platform) => {
            const query = client
              .from(ANALYTICS_TABLES.daily)
              .select("platform,day,followers,views,reach,posts,extras")
              .eq("platform", platform)
              .gte("day", from)
              .lte("day", to)
              .order("day", { ascending: true });
            const raw = await readMany(query, `getDatasetForDays(${platform})`);
            const days = raw
              .map((row, index) =>
                parseDailyDbRow(row, `getDatasetForDays(${platform})[${index}]`),
              )
              .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
            return { platform, days } satisfies PlatformDailyData;
          }),
        );
        return results;
      } catch (error) {
        throw wrapError(`getDatasetForDays(${from},${to})`, error);
      }
    },

    async getPeriodReach(platform, from, to) {
      try {
        const platformId = assertPlatformId(platform, "getPeriodReach");
        assertDateWindow(from, to, "getPeriodReach");
        const query = client
          .from(ANALYTICS_TABLES.periodReach)
          .select("reach")
          .eq("platform", platformId)
          .eq("from_date", from)
          .eq("to_date", to)
          .maybeSingle();
        const row = await readMaybeSingle(query, "getPeriodReach");
        if (row === null) return null;
        return readNullableNumber(row, "reach", "getPeriodReach");
      } catch (error) {
        throw wrapError(`getPeriodReach(${platform},${from},${to})`, error);
      }
    },

    async getPeriodExtras(platform, from, to) {
      try {
        const platformId = assertPlatformId(platform, "getPeriodExtras");
        assertDateWindow(from, to, "getPeriodExtras");
        const query = client
          .from(ANALYTICS_TABLES.periodExtras)
          .select("extras")
          .eq("platform", platformId)
          .eq("from_date", from)
          .eq("to_date", to)
          .maybeSingle();
        const row = await readMaybeSingle(query, "getPeriodExtras");
        if (row === null) return {};
        return parseExtrasValue(row.extras, "getPeriodExtras");
      } catch (error) {
        throw wrapError(`getPeriodExtras(${platform},${from},${to})`, error);
      }
    },

    async getPeriodMetrics(from, to) {
      try {
        assertDateWindow(from, to, "getPeriodMetrics");
        const [reachRows, extrasRows] = await Promise.all([
          readMany(
            client.from(ANALYTICS_TABLES.periodReach).select("platform,reach")
              .eq("from_date", from).eq("to_date", to),
            "getPeriodMetrics.reach",
          ),
          readMany(
            client.from(ANALYTICS_TABLES.periodExtras).select("platform,extras")
              .eq("from_date", from).eq("to_date", to),
            "getPeriodMetrics.extras",
          ),
        ]);
        return {
          reach: reachRows.map((row) => ({
            platform: assertPlatformId(readString(row, "platform", "getPeriodMetrics.reach")),
            fromDate: from,
            toDate: to,
            reach: readNullableNumber(row, "reach", "getPeriodMetrics.reach"),
          })),
          extras: extrasRows.map((row) => ({
            platform: assertPlatformId(readString(row, "platform", "getPeriodMetrics.extras")),
            fromDate: from,
            toDate: to,
            extras: parseExtrasValue(row.extras, "getPeriodMetrics.extras"),
          })),
        };
      } catch (error) {
        throw wrapError(`getPeriodMetrics(${from},${to})`, error);
      }
    },

    async getPosts(from, to) {
      try {
        assertDateWindow(from, to, "getPosts");
        const query = client
          .from(ANALYTICS_TABLES.posts)
          .select(
            "platform,post_id,type,title,published_at,thumbnail_url,url,views,likes,comments,shares,engagement_rate",
          )
          .gte("published_at", from)
          .lte("published_at", to)
          .order("published_at", { ascending: false });
        const raw = await readMany(query, "getPosts");
        return raw.map((row, index) => parsePostDbRow(row, `getPosts[${index}]`));
      } catch (error) {
        throw wrapError(`getPosts(${from},${to})`, error);
      }
    },

    async getDemographics() {
      try {
        const query = client
          .from(ANALYTICS_TABLES.demographics)
          .select("platform,kind,label,share")
          .order("platform", { ascending: true })
          .order("kind", { ascending: true })
          .order("label", { ascending: true });
        const raw = await readMany(query, "getDemographics");
        const rows = raw.map((row, index) =>
          parseDemographicDbRow(row, `getDemographics[${index}]`),
        );
        return buildDemographicsFromRows(rows);
      } catch (error) {
        throw wrapError("getDemographics", error);
      }
    },

    async getPlatformStatuses() {
      try {
        const query = client
          .from(ANALYTICS_TABLES.platformStatus)
          .select("platform,state,source,last_updated,message")
          .order("platform", { ascending: true });
        const raw = await readMany(query, "getPlatformStatuses");
        const statuses = {} as Record<PlatformId, PlatformStatus>;
        for (const platform of PLATFORM_IDS) {
          statuses[platform] = defaultPlatformStatus(platform);
        }
        raw.forEach((row, index) => {
          const parsed = parseStatusDbRow(row, `getPlatformStatuses[${index}]`);
          statuses[parsed.platform] = toPlatformStatus(parsed);
        });
        return statuses;
      } catch (error) {
        throw wrapError("getPlatformStatuses", error);
      }
    },
  };
}

/**
 * Returns a Supabase-backed store only when the server environment is
 * configured. Client creation is lazy: importing this module never creates a
 * client or touches the network.
 */
export function getStore(env: AnalyticsStoreEnv): AnalyticsStore | null {
  if (!isSupabaseConfigured(env)) return null;
  const url = readEnvString(env, "SUPABASE_URL");
  const key = readEnvString(env, "SUPABASE_SERVICE_ROLE_KEY");
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return createAnalyticsStore(client as unknown as StoreClient);
}
