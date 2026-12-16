import { buildDemoDataset, buildEmptyDataset } from "./demo";
import { formatPeriodLabel, todayInMadrid } from "./format";
import { buildDashboardView, DASHBOARD_NOTES, postsForPeriod } from "./metrics";
import { addDays, alignPresetToCoverage, buildCustomPeriod, MAX_CUSTOM_DAYS, previousWindow, resolvePeriod, type DateWindow, type Period } from "./period";
import {
  assembleStoredDataset,
  getStore,
  isSupabaseConfigured,
  postsInWindow,
  type AnalyticsStore,
  type AnalyticsStoreEnv,
} from "./store";
import {
  resolvePlatformFilter,
  type AnalyticsDataset,
  type AnalyticsPageView,
  type DashboardView,
  type IsoDate,
  type PlatformId,
  type PostRecord,
} from "./types";
import { serverEnv } from "./env";

/** Days of raw history retained by dashboard reads. */
export const STORE_HISTORY_DAYS = 400;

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

type DateRange = Pick<DateWindow, "from" | "to">;

function historyRange(today: IsoDate): DateRange {
  return { from: addDays(today, -(STORE_HISTORY_DAYS - 1)), to: today };
}

function postRange(today: IsoDate, window?: DateRange): DateRange | null {
  const history = historyRange(today);
  if (!window) return history;
  const from = window.from > history.from ? window.from : history.from;
  const to = window.to < history.to ? window.to : history.to;
  return from <= to ? { from, to } : null;
}

type SummaryStore = Pick<AnalyticsStore,
  "getDatasetForDays" | "getPosts" | "getDemographics" |
  "getPlatformStatuses" | "getPeriodMetrics"
>;

export async function loadStoredDataset(
  today: IsoDate,
  store: SummaryStore,
  windows: readonly DateWindow[],
  postsWindow?: DateRange,
): Promise<AnalyticsDataset> {
  const history = historyRange(today);
  const postDates = postRange(today, postsWindow);

  // The sources provide deduplicated reach and extras only for exact date pairs.
  // Read them concurrently with daily history and share each pair across platforms.
  const uniqueWindows = new Map(
    windows.map((window) => [`${window.from}|${window.to}`, window]),
  );
  const [daily, posts, demographics, statuses, periods] = await Promise.all([
    store.getDatasetForDays(history.from, history.to),
    postDates ? store.getPosts(postDates.from, postDates.to) : Promise.resolve([]),
    store.getDemographics(),
    store.getPlatformStatuses(),
    Promise.all([...uniqueWindows.values()].map(({ from, to }) => store.getPeriodMetrics(from, to))),
  ]);

  return assembleStoredDataset({
    today,
    window: history,
    daily,
    posts,
    demographics,
    statuses,
    periodReach: periods.flatMap((period) => period.reach),
    periodExtras: periods.flatMap((period) => period.extras),
  });
}

export async function loadStoredContentPosts(
  today: IsoDate,
  period: DateWindow,
  store: Pick<AnalyticsStore, "getPosts">,
): Promise<PostRecord[]> {
  const dates = postRange(today, period);
  if (dates === null) return [];
  const posts = await store.getPosts(dates.from, dates.to);
  return postsForPeriod(postsInWindow(posts, dates.from, dates.to), period);
}

type AudienceData = Pick<AnalyticsDataset, "demographics" | "status">;

export async function loadStoredAudience(
  store: Pick<AnalyticsStore, "getDemographics" | "getPlatformStatuses">,
): Promise<AudienceData> {
  const [demographics, status] = await Promise.all([
    store.getDemographics(),
    store.getPlatformStatuses(),
  ]);
  return { demographics, status };
}

export async function loadDataset(
  today: IsoDate,
  windows: readonly DateWindow[] = [],
  postsWindow?: DateRange,
): Promise<AnalyticsDataset> {
  const env = envFromRuntime();
  if (isDemoMode(env)) return buildDemoDataset(today);
  const store = getStore(env);
  if (!store) return buildEmptyDataset(today);
  return loadStoredDataset(today, store, windows, postsWindow);
}

function pageView(searchParams: URLSearchParams, env: AnalyticsStoreEnv): AnalyticsPageView {
  const today = todayInMadrid();
  const period = resolvePeriod(searchParams, today);
  return {
    today,
    period,
    periodLabel: formatPeriodLabel(period.from, period.to),
    platformFilter: resolvePlatformFilter(searchParams),
    isDemo: isDemoMode(env),
  };
}

/** Placeholder routes use only date/filter metadata and never create a store. */
export function getAnalyticsPageView(searchParams: URLSearchParams): AnalyticsPageView {
  return pageView(searchParams, envFromRuntime());
}

export async function getAudienceView(
  searchParams: URLSearchParams,
): Promise<AnalyticsPageView & AudienceData & Pick<DashboardView, "notes">> {
  const env = envFromRuntime();
  const view = pageView(searchParams, env);
  const store = view.isDemo ? null : getStore(env);
  const { demographics, status } = store
    ? await loadStoredAudience(store)
    : view.isDemo ? buildDemoDataset(view.today) : buildEmptyDataset(view.today);
  return { ...view, demographics, status, notes: [...DASHBOARD_NOTES] };
}

export async function getContentView(
  searchParams: URLSearchParams,
): Promise<AnalyticsPageView & Pick<DashboardView, "posts">> {
  const env = envFromRuntime();
  const view = pageView(searchParams, env);
  const store = view.isDemo ? null : getStore(env);
  const posts = store
    ? await loadStoredContentPosts(view.today, view.period, store)
    : view.isDemo ? postsForPeriod(buildDemoDataset(view.today).posts, view.period) : [];
  return { ...view, posts };
}

/** Full view model for the requested period (server-side aggregation). */
export async function getDashboardView(
  searchParams: URLSearchParams,
): Promise<DashboardView & { manualTikTokHistory: Period | null }> {
  const today = todayInMadrid();
  const requested = resolvePeriod(searchParams, today);
  const platformFilter = resolvePlatformFilter(searchParams);
  const mayAlign = platformFilter === "tiktok" && requested.preset !== "custom";
  // TikTok presets may move a few days backwards; include their stored posts before filtering the effective target window.
  const dataset = await loadDataset(today, [requested, previousWindow(requested)], mayAlign ? undefined : requested);
  const visibleCsv = platformFilter === "tiktok" && dataset.status.tiktok.source === "manual";
  const days = visibleCsv ? dataset.series.tiktok.days.filter((p) => p.followers !== null && p.date <= today) : [];
  const lastDay = days.at(-1)?.date;
  const period = visibleCsv ? alignPresetToCoverage(requested, lastDay) : requested;
  const limit = lastDay ? addDays(lastDay, -(MAX_CUSTOM_DAYS - 1)) : null;
  const firstDay = days[0]?.date;
  const manualTikTokHistory = limit && firstDay && lastDay ?
    buildCustomPeriod(firstDay > limit ? firstDay : limit, lastDay) : null;
  return { ...buildDashboardView(dataset, period, platformFilter), manualTikTokHistory };
}

export async function getPlatformView(
  platform: PlatformId,
  searchParams: URLSearchParams,
): Promise<DashboardView> {
  return getDashboardView(searchParams);
}
