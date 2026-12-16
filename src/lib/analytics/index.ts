import { buildDemoDataset, buildEmptyDataset } from "./demo";
import { todayInMadrid } from "./format";
import { buildDashboardView } from "./metrics";
import {
  addDays,
  previousWindow,
  resolvePeriod,
  type DateWindow,
} from "./period";
import {
  assembleStoredDataset,
  getStore,
  isSupabaseConfigured,
  type AnalyticsStore,
  type AnalyticsStoreEnv,
  type PeriodExtrasRow,
  type PeriodReachRow,
} from "./store";
import {
  PLATFORM_IDS,
  resolvePlatformFilter,
  type AnalyticsDataset,
  type DashboardView,
  type IsoDate,
  type PlatformId,
} from "./types";

/** Days of daily history fetched from the store (90d preset + comparison + sparklines). */
export const STORE_HISTORY_DAYS = 400;

import { serverEnv } from "./env";

function envFromRuntime(): AnalyticsStoreEnv {
  return serverEnv() as unknown as AnalyticsStoreEnv;
}

/**
 * Demo mode is only allowed outside production. In production the dashboard
 * never renders fictional figures: until the integrations are connected it
 * shows an explicit "sin datos" state. In development, configuring Supabase
 * switches the dashboard to stored data unless ANALYTICS_DEMO_MODE=true.
 */
export function isDemoMode(env: AnalyticsStoreEnv = envFromRuntime()): boolean {
  const runtime = serverEnv();
  if (runtime.VERCEL_ENV === "production") return false;
  if (runtime.ANALYTICS_DEMO_MODE === "true") return true;
  if (isSupabaseConfigured(env)) return false;
  return runtime.DEV === true;
}

async function loadStoredDataset(
  today: IsoDate,
  store: AnalyticsStore,
  windows: readonly DateWindow[],
): Promise<AnalyticsDataset> {
  const from = addDays(today, -(STORE_HISTORY_DAYS - 1));

  const [daily, posts, demographics, statuses] = await Promise.all([
    store.getDatasetForDays(from, today),
    store.getPosts(from, today),
    store.getDemographics(),
    store.getPlatformStatuses(),
  ]);

  // Reach and period extras are only valid for the exact window the source
  // computed; prefetch the windows the view will ask for.
  const uniqueWindows = new Map<string, DateWindow>();
  for (const window of windows) {
    uniqueWindows.set(`${window.from}|${window.to}`, window);
  }
  const periods = [...uniqueWindows.values()];

  const [periodReach, periodExtras] = await Promise.all([
    Promise.all(
      periods.flatMap((window) =>
        PLATFORM_IDS.map(async (platform): Promise<PeriodReachRow> => ({
          platform,
          fromDate: window.from,
          toDate: window.to,
          reach: await store.getPeriodReach(platform, window.from, window.to),
        })),
      ),
    ),
    Promise.all(
      periods.flatMap((window) =>
        PLATFORM_IDS.map(async (platform): Promise<PeriodExtrasRow> => ({
          platform,
          fromDate: window.from,
          toDate: window.to,
          extras: await store.getPeriodExtras(platform, window.from, window.to),
        })),
      ),
    ),
  ]);

  return assembleStoredDataset({
    today,
    window: { from, to: today },
    daily,
    posts,
    demographics,
    statuses,
    periodReach,
    periodExtras,
  });
}

/**
 * Loads the dataset for a given day.
 *
 * Priority: demo dataset (outside production), then persisted Supabase data
 * when configured, then the empty "sin datos" dataset.
 */
export async function loadDataset(
  today: IsoDate,
  windows: readonly DateWindow[] = [],
): Promise<AnalyticsDataset> {
  const env = envFromRuntime();
  if (isDemoMode(env)) return buildDemoDataset(today);
  if (!isSupabaseConfigured(env)) return buildEmptyDataset(today);
  const store = getStore(env);
  if (!store) return buildEmptyDataset(today);
  return loadStoredDataset(today, store, windows);
}

/** Full view model for the requested period (server-side aggregation). */
export async function getDashboardView(
  searchParams: URLSearchParams,
): Promise<DashboardView> {
  const today = todayInMadrid();
  const period = resolvePeriod(searchParams, today);
  const platformFilter = resolvePlatformFilter(searchParams);
  const dataset = await loadDataset(today, [period, previousWindow(period)]);
  return buildDashboardView(dataset, period, platformFilter);
}

export async function getPlatformView(
  platform: PlatformId,
  searchParams: URLSearchParams,
): Promise<DashboardView> {
  return getDashboardView(searchParams);
}
