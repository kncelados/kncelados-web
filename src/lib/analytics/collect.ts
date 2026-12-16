/**
 * Daily collect orchestrator: runs each platform family (Meta, YouTube, TikTok),
 * keeps platforms isolated (one failure never aborts the others), re-fetches a
 * small trailing window because platform metrics have latency (24-48 h for Meta
 * and TikTok, 2-3 days for YouTube Analytics), and writes through the
 * `AnalyticsStore` contract (idempotent upserts).
 */

import { todayInMadrid } from "./format";
import { addDays } from "./period";
import {
  getStore,
  type AnalyticsStore,
  type PlatformDailyData,
} from "./store";
import {
  collectFacebook,
  collectInstagram,
  isFacebookConfigured,
  isInstagramConfigured,
} from "./providers/meta";
import { collectYoutube, isYoutubeConfigured } from "./providers/youtube";
import { collectTiktok, isTiktokConfigured } from "./providers/tiktok";
import {
  buildCollectWindows,
  readEnvString,
  type CollectEnv,
  type FetchLike,
  type PlatformCollectContext,
  type PlatformCollection,
} from "./providers/types";
import type { IntegrationState, IsoDate, PlatformId, PlatformStatus } from "./types";
import { DEFAULT_TIMEOUT_MS } from "./providers/http";

export type CollectPlatformId = "instagram" | "facebook" | "youtube" | "tiktok";

export type PlatformCollector = (
  env: CollectEnv,
  ctx: PlatformCollectContext,
) => Promise<PlatformCollection>;

export interface CollectOptions {
  /** Injectable clock (defaults to now). */
  now?: Date;
  /** Injectable store (defaults to `getStore(env)`). */
  store?: AnalyticsStore | null;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  log?: (message: string) => void;
  /** Test seam: override provider collectors per platform. */
  collectors?: Partial<Record<CollectPlatformId, PlatformCollector>>;
}

export interface PlatformReportEntry {
  state: IntegrationState;
  daysWritten: number;
  error?: string;
}

export interface CollectReport {
  platform: Record<CollectPlatformId, PlatformReportEntry>;
}

interface PlatformDefinition {
  platform: CollectPlatformId;
  family: "meta" | "youtube" | "tiktok";
  isConfigured: (env: CollectEnv) => boolean;
  collect: PlatformCollector;
}

const PLATFORM_DEFINITIONS: readonly PlatformDefinition[] = [
  {
    platform: "instagram",
    family: "meta",
    isConfigured: isInstagramConfigured,
    collect: collectInstagram,
  },
  {
    platform: "facebook",
    family: "meta",
    isConfigured: isFacebookConfigured,
    collect: collectFacebook,
  },
  {
    platform: "youtube",
    family: "youtube",
    isConfigured: isYoutubeConfigured,
    collect: collectYoutube,
  },
  {
    platform: "tiktok",
    family: "tiktok",
    isConfigured: isTiktokConfigured,
    collect: collectTiktok,
  },
];

const TRAILING_DAYS = 3;
const RECHECK_DAYS = 2;

/**
 * YouTube Analytics lags 2-3 days: a day is stored with `null` metrics before
 * its data is published, so its re-fetch window must reach further back than
 * the 2-3 days used for the 24-48 h latency of the Meta APIs.
 */
const PLATFORM_SINCE_OPTIONS: Partial<
  Record<CollectPlatformId, ComputeSinceOptions>
> = {
  youtube: { recheckDays: 5, trailingDays: 5 },
};

const RECENT_LOOKBACK_DAYS = 7;
/** First collection backfills up to the 90-day account-metric retention (IG). */
const FIRST_COLLECT_DAYS = 90;

const defaultFetch: FetchLike = (input, init) => fetch(input, init);

function maxIsoDate(left: IsoDate, right: IsoDate): IsoDate {
  return left >= right ? left : right;
}

function findPlatformDays(
  dataset: readonly PlatformDailyData[],
  platform: PlatformId,
): PlatformDailyData["days"] {
  const entry = dataset.find((candidate) => candidate.platform === platform);
  if (!entry) return [];
  return [...entry.days].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

export interface ComputeSinceOptions {
  /** Days re-read before the last stored day (default 2). */
  recheckDays?: number;
  /** Floor: never look further back than `today - trailingDays` (default 3). */
  trailingDays?: number;
}

/**
 * Last stored day within the recent lookback -> `since = max(last - 2, today - 3d)`
 * (or the platform-specific window when `options` overrides it).
 * Without stored data the first collection runs a 90-day backfill
 * (`today - 89`) so the daily series and the 7/30/90-day windows can be built
 * from the account-metric retention still available in the API.
 */
export function computeSince(
  lastStoredDay: IsoDate | null,
  today: IsoDate,
  options: ComputeSinceOptions = {},
): IsoDate {
  if (lastStoredDay === null) return addDays(today, -(FIRST_COLLECT_DAYS - 1));
  const recheckDays = options.recheckDays ?? RECHECK_DAYS;
  const trailingDays = options.trailingDays ?? TRAILING_DAYS;
  const floor = addDays(today, -trailingDays);
  return maxIsoDate(addDays(lastStoredDay, -recheckDays), floor);
}

function findFollowersBaseline(
  rows: PlatformDailyData["days"],
  cutoff: IsoDate,
): { day: IsoDate; followers: number } | null {
  let found: { day: IsoDate; followers: number } | null = null;
  for (const row of rows) {
    if (row.day > cutoff) continue;
    if (row.followers === null) continue;
    if (found === null || row.day > found.day) {
      found = { day: row.day, followers: row.followers };
    }
  }
  return found;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs the daily collection for every configured platform family and persists
 * the result through `AnalyticsStore`.
 */
export async function runCollect(
  env: CollectEnv,
  options: CollectOptions = {},
): Promise<CollectReport> {
  const now = options.now ?? new Date();
  const today = todayInMadrid(now);
  const windows = buildCollectWindows(today);
  const store = options.store ?? getStore(env);
  if (!store) {
    throw new Error(
      "Supabase no está configurado (faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY).",
    );
  }

  const fetchImpl = options.fetchImpl ?? defaultFetch;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const log = options.log ?? ((message: string) => console.warn(message));
  const collectors = options.collectors ?? {};

  const recentFrom = addDays(today, -(RECENT_LOOKBACK_DAYS - 1));
  let dailyData: PlatformDailyData[] = [];
  let previousStatuses: Partial<Record<PlatformId, PlatformStatus>> = {};
  try {
    dailyData = await store.getDatasetForDays(recentFrom, today);
  } catch (error) {
    log(
      `[analytics/collect] no se pudieron leer los últimos días almacenados: ${errorMessage(error)}`,
    );
  }
  try {
    previousStatuses = await store.getPlatformStatuses();
  } catch (error) {
    log(
      `[analytics/collect] no se pudieron leer los estados previos: ${errorMessage(error)}`,
    );
  }

  const report = {} as Record<CollectPlatformId, PlatformReportEntry>;

  for (const definition of PLATFORM_DEFINITIONS) {
    const { platform } = definition;
    const collector = collectors[platform] ?? definition.collect;
    const source = "api" as const;

    const hasManualTikTok = platform === "tiktok" && previousStatuses.tiktok?.source === "manual";
    if (!definition.isConfigured(env)) {
      if (hasManualTikTok) {
        report[platform] = { state: previousStatuses.tiktok!.state, daysWritten: 0 };
        continue;
      }
      try {
        await store.setPlatformStatus({
          platform,
          state: "not-connected",
          source: "none",
          lastUpdated: null,
          message: "Integración no configurada (faltan variables de entorno).",
        });
      } catch (error) {
        log(
          `[analytics/collect] ${platform}: no se pudo guardar el estado not-connected: ${errorMessage(error)}`,
        );
      }
      report[platform] = { state: "not-connected", daysWritten: 0 };
      continue;
    }

    const rows = findPlatformDays(dailyData, platform);
    const lastStoredDay = rows.length > 0 ? rows[rows.length - 1].day : null;
    const since = computeSince(
      lastStoredDay,
      today,
      PLATFORM_SINCE_OPTIONS[platform],
    );
    const baseline = findFollowersBaseline(rows, addDays(since, -1));

    const ctx: PlatformCollectContext = {
      today,
      since,
      windows,
      followersBaseline: baseline,
      fetchImpl,
      sleep,
      timeoutMs,
      log,
    };

    let daysWritten = 0;
    let collection: PlatformCollection | null = null;
    try {
      collection = await collector(env, ctx);
      await store.upsertDaily(collection.daily);
      daysWritten = collection.daily.length;
      await store.upsertPeriodReach(collection.periodReach);
      await store.upsertPeriodExtras(collection.periodExtras);
      await store.upsertPosts(collection.posts);
      await store.upsertDemographics(collection.demographics);
      const message =
        collection.notes.length > 0 ? collection.notes.join(" ") : null;
      await store.setPlatformStatus({
        platform,
        state: "ok",
        source,
        lastUpdated: now.toISOString(),
        message,
      });
      report[platform] = { state: "ok", daysWritten };
    } catch (error) {
      const message = errorMessage(error);
      log(`[analytics/collect] ${platform}: ${message}`);
      try {
        if (!hasManualTikTok) await store.setPlatformStatus({
          platform,
          state: "error",
          source,
          lastUpdated: previousStatuses[platform]?.lastUpdated ?? null,
          message,
        });
      } catch (statusError) {
        log(
          `[analytics/collect] ${platform}: no se pudo guardar el estado de error: ${errorMessage(statusError)}`,
        );
      }
      report[platform] = {
        state: "error",
        daysWritten,
        error: message,
      };
    }
  }

  return { platform: report };
}

/** Reads the CRON_SECRET variable from an env bag (trimmed). */
export function readCronSecret(env: Record<string, unknown> | undefined): string {
  return readEnvString(env, "CRON_SECRET");
}
