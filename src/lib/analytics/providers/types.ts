/**
 * Shared contracts for the daily analytics collectors (Fase 4, T14/T15).
 *
 * Providers are pure API clients: they receive date windows, an injectable
 * `fetch` implementation and write-ready rows. The persistence layer
 * (`AnalyticsStore`) is only used by `collect.ts`, which keeps providers easy to
 * test without a network or database.
 */

import type {
  DailyMetricRow,
  DemographicRow,
  PeriodExtrasRow,
  PeriodReachRow,
  StoredPostRow,
} from "../store";
import type { IsoDate } from "../types";
import { addDays } from "../period";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** One of the three preset windows stored as period reach/extras. */
export interface CollectWindow {
  preset: "7d" | "30d" | "90d";
  from: IsoDate;
  to: IsoDate;
  days: number;
}

export interface PlatformCollectContext {
  /** Today in Europe/Madrid, `YYYY-MM-DD`. */
  today: IsoDate;
  /**
   * First day to (re)fetch: `today - 89` on a first collection (90-day
   * backfill), else `max(last stored day - 2, today - 3d)`.
   */
  since: IsoDate;
  /** Preset windows ending today: 7, 30 and 90 days. */
  windows: readonly CollectWindow[];
  /**
   * Last stored follower total strictly before the refetched window, when
   * available. Used by Facebook only to accumulate delta-style follower series.
   */
  followersBaseline: { day: IsoDate; followers: number } | null;
  fetchImpl: FetchLike;
  sleep: (ms: number) => Promise<void>;
  timeoutMs: number;
  /** Non-secret diagnostics sink (defaults to console.warn in collect.ts). */
  log: (message: string) => void;
}

export interface PlatformCollection {
  daily: DailyMetricRow[];
  periodReach: PeriodReachRow[];
  periodExtras: PeriodExtrasRow[];
  posts: StoredPostRow[];
  demographics: DemographicRow[];
  /** Human-readable assumptions or unavailable metrics for the status row. */
  notes: string[];
}

/** Environment variables read by the collectors (all optional). */
export interface CollectEnv {
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  META_PAGE_ACCESS_TOKEN?: string;
  IG_USER_ID?: string;
  FB_PAGE_ID?: string;
  GOOGLE_REFRESH_TOKEN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  YT_CHANNEL_ID?: string;
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
  TIKTOK_REFRESH_TOKEN?: string;
  CRON_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  [key: string]: unknown;
}

export function readEnvString(
  env: Record<string, unknown> | undefined | null,
  key: string,
): string {
  if (!env) return "";
  const value = env[key];
  return typeof value === "string" ? value.trim() : "";
}

export function emptyCollection(): PlatformCollection {
  return {
    daily: [],
    periodReach: [],
    periodExtras: [],
    posts: [],
    demographics: [],
    notes: [],
  };
}

/** Preset windows 7d/30d/90d ending today (inclusive), matching period.ts. */
export function buildCollectWindows(today: IsoDate): CollectWindow[] {
  const presets: Array<["7d" | "30d" | "90d", number]> = [
    ["7d", 7],
    ["30d", 30],
    ["90d", 90],
  ];
  return presets.map(([preset, days]) => ({
    preset,
    days,
    from: addDays(today, -(days - 1)),
    to: today,
  }));
}
