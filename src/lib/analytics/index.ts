import { buildDemoDataset, buildEmptyDataset } from "./demo";
import { todayInMadrid } from "./format";
import { buildDashboardView } from "./metrics";
import { resolvePeriod } from "./period";
import type {
  AnalyticsDataset,
  DashboardView,
  IsoDate,
  PlatformId,
} from "./types";

/**
 * Demo mode is only allowed outside production. In production the dashboard
 * never renders fictional figures: until the integrations are connected it
 * shows an explicit "sin datos" state.
 */
export function isDemoMode(): boolean {
  if (import.meta.env.VERCEL_ENV === "production") return false;
  if (import.meta.env.ANALYTICS_DEMO_MODE === "true") return true;
  return import.meta.env.DEV === true;
}

/**
 * Loads the dataset for a given day.
 *
 * Phase 2/3: demo dataset or empty dataset.
 * Phase 4 plugs the persisted daily metrics (Supabase) in here, keeping the
 * same `AnalyticsDataset` contract so the whole UI stays unchanged.
 */
export function loadDataset(today: IsoDate): AnalyticsDataset {
  if (isDemoMode()) return buildDemoDataset(today);
  return buildEmptyDataset(today);
}

/** Full view model for the requested period (server-side aggregation). */
export function getDashboardView(searchParams: URLSearchParams): DashboardView {
  const today = todayInMadrid();
  const period = resolvePeriod(searchParams, today);
  const dataset = loadDataset(today);
  return buildDashboardView(dataset, period);
}

export function getPlatformView(
  platform: PlatformId,
  searchParams: URLSearchParams,
): DashboardView {
  return getDashboardView(searchParams);
}
