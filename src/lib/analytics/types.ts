/**
 * Domain types for the private KNCELADOS analytics dashboard.
 * Everything here is read-only data: the agency never mutates anything.
 */

export type PlatformId =
  | "instagram"
  | "tiktok"
  | "youtube"
  | "facebook"
  | "spotify";

export interface PlatformDefinition {
  id: PlatformId;
  name: string;
  /** What the follower count is called on this platform. */
  followerNoun: "Seguidores" | "Suscriptores";
  /** Whether the platform counts video views (false for Spotify audio plays). */
  videoViews: boolean;
}

export const PLATFORMS: readonly PlatformDefinition[] = [
  { id: "instagram", name: "Instagram", followerNoun: "Seguidores", videoViews: true },
  { id: "tiktok", name: "TikTok", followerNoun: "Seguidores", videoViews: true },
  { id: "youtube", name: "YouTube", followerNoun: "Suscriptores", videoViews: true },
  { id: "facebook", name: "Facebook", followerNoun: "Seguidores", videoViews: true },
  { id: "spotify", name: "Spotify", followerNoun: "Seguidores", videoViews: false },
] as const;

export const PLATFORM_IDS = PLATFORMS.map((p) => p.id);

export function getPlatform(id: PlatformId): PlatformDefinition {
  const found = PLATFORMS.find((p) => p.id === id);
  if (!found) throw new Error(`Unknown platform: ${id}`);
  return found;
}

export function isPlatformId(value: string): value is PlatformId {
  return PLATFORMS.some((p) => p.id === value);
}

/** Shared platform filter: `all` or one concrete platform. */
export type PlatformFilter = PlatformId | "all";

/**
 * Resolves the shared `platform` query filter. Unknown or empty values fall
 * back to `all` (never silently drop the filter or throw).
 */
export function resolvePlatformFilter(
  params: URLSearchParams,
): PlatformFilter {
  const value = params.get("platform");
  return value !== null && isPlatformId(value) ? value : "all";
}

/** ISO calendar date in Europe/Madrid, `YYYY-MM-DD`. */
export type IsoDate = string;
/** ISO instant, `YYYY-MM-DDTHH:mm:ssZ` or similar. */
export type IsoDateTime = string;

/** One day of a platform series. `null` means the source did not provide it. */
export interface DailyPoint {
  date: IsoDate;
  /** Cumulative follower/subscriber count at the end of the day. */
  followers: number | null;
  /** Video views that day (Spotify: audio plays). */
  views: number | null;
  /** Contents published that day. */
  posts: number;
}

export interface PlatformSeries {
  platform: PlatformId;
  days: DailyPoint[];
}

export type PostType =
  | "reel"
  | "short"
  | "video"
  | "story"
  | "episode"
  | "post";

export interface PostRecord {
  id: string;
  platform: PlatformId;
  type: PostType;
  title: string;
  date: IsoDate;
  thumbnail: string | null;
  url: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  /** Engagement rate as a percentage (0..100), null when the platform does not expose it. */
  engagementRate: number | null;
}

export interface DemographicShare {
  label: string;
  /** 0..1 share of the audience. */
  share: number;
}

export interface PlatformDemographics {
  platform: PlatformId;
  available: boolean;
  /** Why demographics are missing when `available` is false. */
  reason?: string;
  gender: DemographicShare[];
  age: DemographicShare[];
  countries: DemographicShare[];
  cities: DemographicShare[];
  spainShare: number | null;
  /** Human readable source, e.g. "Instagram Graph API". */
  source: string;
  /**
   * Honest metadata: only populated when the source actually exposes it.
   * `null` means the source gave no date/window/population information.
   */
  updatedAt?: IsoDateTime | null;
  window?: { from: IsoDate; to: IsoDate } | null;
  population?: "followers" | "viewers" | "listeners" | null;
  populationLabel?: string | null;
}

export type IntegrationState = "ok" | "stale" | "error" | "not-connected";

export interface PlatformStatus {
  platform: PlatformId;
  state: IntegrationState;
  lastUpdated: IsoDateTime | null;
  /** "api" for automated sources, "manual" for CSV imports. */
  source: "api" | "manual" | "none";
  message?: string;
}

/**
 * Everything the dashboard needs to render, for every platform.
 * `reach` is a function because unique reach cannot be derived by summing days:
 * only the source (or the demo generator) can answer it for a date window.
 */
export interface AnalyticsDataset {
  isDemo: boolean;
  /** Today in Europe/Madrid. */
  today: IsoDate;
  series: Record<PlatformId, PlatformSeries>;
  posts: PostRecord[];
  demographics: Record<PlatformId, PlatformDemographics>;
  reach: Record<PlatformId, (from: IsoDate, to: IsoDate) => number | null>;
  /**
   * Additional period metrics that are not in the daily series (likes, saves,
   * watch time, demographics...), keyed by metric id from `availability.ts`.
   * Values are period totals or averages for the requested window.
   */
  extras: Record<
    PlatformId,
    (from: IsoDate, to: IsoDate) => Record<string, number | null>
  >;
  status: Record<PlatformId, PlatformStatus>;
  /** Last successful global refresh, ISO instant. */
  updatedAt: IsoDateTime | null;
}

export type MetricFormat =
  | "integer"
  | "compact"
  | "percent"
  | "percentPoints"
  | "seconds"
  | "hours"
  | "decimal";

/** A displayed figure plus its comparison against the previous period. */
export interface MetricValue {
  value: number | null;
  /** Percentage variation vs the previous period; null when not comparable. */
  variationPct: number | null;
  /** Previous period value, when known. */
  previousValue: number | null;
  /** How the figure is computed, shown in a tooltip. */
  note: string;
  /** Set when the figure is absent for a documented reason. */
  unavailableReason?: string;
  /** True when the source only covers part of the requested window. */
  partial?: boolean;
  /**
   * Explanation shown when `variationPct` is null because the current and
   * previous period do not have the same platform coverage.
   */
  variationReason?: string;
}

export interface MetricEntry extends MetricValue {
  id: string;
  label: string;
  format: MetricFormat;
}

export interface PlatformRowView {
  platform: PlatformId;
  name: string;
  followerNoun: string;
  followers: MetricValue;
  /** Percentage growth of followers during the period. */
  growthPct: number | null;
  growthNote: string;
  views: MetricValue;
  reach: MetricValue;
  posts: MetricValue;
}

export interface MetricGroup {
  title: string;
  note?: string;
  metrics: MetricEntry[];
}

export interface PlatformDetailView {
  platform: PlatformId;
  name: string;
  followerNoun: string;
  headline: MetricEntry[];
  groups: MetricGroup[];
  /** Daily followers and views for the selected period (for the detail chart). */
  daily: { date: IsoDate; followers: number | null; views: number | null }[];
  status: PlatformStatus;
}

export interface Sparkline {
  /** Points of the cumulative evolution inside the selected period. */
  values: number[];
  color: string;
}

export type SummaryCardId =
  | "followers"
  | "newFollowers"
  | "views"
  | "podcastPlays"
  | "posts";

export interface SummaryCardView {
  id: SummaryCardId;
  label: string;
  value: MetricValue;
  format: MetricFormat;
  sparkline: Sparkline;
  accent: string;
  /** Primary cards lead the summary; secondary cards render smaller. */
  tier: "primary" | "secondary";
  /** Optional secondary line kept for backwards compatibility. */
  secondary?: { label: string; value: number | null; note: string };
}

export interface ChartDataset {
  id: PlatformId | "all";
  label: string;
  /** `null` is a gap (missing data), never zero. */
  data: (number | null)[];
  /**
   * Aggregate (`id: "all"`) only: platforms forming the comparable base.
   * The aggregate is emitted only when every base platform has a value that
   * day; otherwise the day is `null`.
   */
  basePlatforms?: PlatformId[];
  /** Aggregate only: per-day `true` when that day has a coverage gap. */
  incomplete?: boolean[];
}

export interface ChartSeries {
  labels: IsoDate[];
  /** One entry per platform plus a combined row (`id: "all"`) first. */
  datasets: ChartDataset[];
  /** Mirrors the aggregate dataset metadata (same as `datasets[0]`). */
  basePlatforms?: PlatformId[];
  /** Mirrors the aggregate per-day gap markers. */
  incomplete?: boolean[];
}

export interface DashboardCharts {
  followers: ChartSeries;
  views: ChartSeries;
}

export type AnalyticsPageView = Pick<DashboardView,
  "isDemo" | "today" | "period" | "periodLabel" | "platformFilter"
>;

export interface DashboardView {
  isDemo: boolean;
  today: IsoDate;
  /** Shared platform filter applied server-side (unknown -> `all`). */
  platformFilter: PlatformFilter;
  period: { from: IsoDate; to: IsoDate; days: number; preset: string };
  previousPeriod: { from: IsoDate; to: IsoDate; days: number };
  periodLabel: string;
  updatedAt: IsoDateTime | null;
  summary: SummaryCardView[];
  platforms: PlatformRowView[];
  details: Record<PlatformId, PlatformDetailView>;
  posts: PostRecord[];
  demographics: Record<PlatformId, PlatformDemographics>;
  charts: DashboardCharts;
  status: Record<PlatformId, PlatformStatus>;
  notes: string[];
}
