/**
 * Pure presentation helpers for the private analytics UI.
 * Server-safe (no DOM access): used by Astro components and by the client
 * script for copy/labels that must stay identical on both sides.
 */
import {
  formatDateTime,
  formatDateLong,
  formatInteger,
  formatMetric,
  formatShare,
  formatVariation,
} from "./format";
import { periodHref, periodQuery, type Period } from "./period";
import type {
  DashboardView,
  IntegrationState,
  PlatformDemographics,
  PlatformDetailView,
  PlatformId,
  PlatformStatus,
  PostRecord,
  PostType,
} from "./types";

/** Serializes the view period back into a query string (no leading `?`). */
export function viewPeriodQuery(period: DashboardView["period"]): string {
  return periodQuery(period as Period);
}

/** Link to `basePath` preserving the view period (e.g. a platform detail). */
export function viewPeriodHref(
  period: DashboardView["period"],
  basePath: string,
): string {
  return periodHref(period as Period, basePath);
}

export const STATUS_LABELS: Record<IntegrationState, string> = {
  ok: "Conectado",
  stale: "Datos desactualizados",
  error: "Error de conexión",
  "not-connected": "Sin conectar",
};

export function statusLabel(state: IntegrationState): string {
  return STATUS_LABELS[state] ?? state;
}

/** Audience panel states, distinct from the integration status dot. */
export type AudienceState = "not-connected" | "partial" | "demo" | "ok";

export const AUDIENCE_STATE_LABELS: Record<AudienceState, string> = {
  "not-connected": "Sin conectar",
  partial: "Datos parciales",
  demo: "Datos de ejemplo",
  ok: "Conectado",
};

/**
 * Classifies the audience/demographics state of one platform so the UI can
 * distinguish «Sin conectar», «Datos parciales» and «Datos de ejemplo».
 *
 * - demo: the dataset is fictional (unless the platform is not connected).
 * - not-connected: the integration has no data source.
 * - partial: connected but missing demographics, some dimension (gender, age,
 *   countries or cities) or with a non-ok integration state.
 * - ok: connected, fresh and every demographic dimension has data.
 */
export function classifyAudienceState(
  status: PlatformStatus,
  demographics: PlatformDemographics,
  isDemo: boolean,
): AudienceState {
  if (isDemo) {
    return status.state === "not-connected" ? "not-connected" : "demo";
  }
  if (
    status.state === "not-connected" ||
    (status.source === "none" && !demographics.available)
  ) {
    return "not-connected";
  }
  if (
    status.state !== "ok" ||
    !demographics.available ||
    demographics.gender.length === 0 ||
    demographics.age.length === 0 ||
    demographics.countries.length === 0 ||
    demographics.cities.length === 0
  ) {
    return "partial";
  }
  return "ok";
}

/** Convenience wrapper over a full dashboard view. */
export function audienceStateFor(
  view: Pick<DashboardView, "isDemo" | "status" | "demographics">,
  platform: PlatformId,
): AudienceState {
  return classifyAudienceState(
    view.status[platform],
    view.demographics[platform],
    view.isDemo,
  );
}

/** Tooltip for the platform status dot: state plus last successful refresh. */
export function statusTooltip(status: PlatformStatus): string {
  const base = `${statusLabel(status.state)} · ${formatDateTime(status.lastUpdated)}`;
  return status.message ? `${base} · ${status.message}` : base;
}

export const POST_TYPE_LABELS: Record<PostType, string> = {
  reel: "Reel",
  short: "Short",
  video: "Vídeo",
  story: "Historia",
  episode: "Episodio",
  post: "Publicación",
};

export function postTypeLabel(type: PostType): string {
  return POST_TYPE_LABELS[type] ?? type;
}

const POST_TYPE_INITIALS: Record<PostType, string> = {
  reel: "R",
  short: "S",
  video: "V",
  story: "H",
  episode: "E",
  post: "P",
};

export function postTypeInitial(type: PostType): string {
  return POST_TYPE_INITIALS[type] ?? "·";
}

/** Icon id (see `Icon.astro`) used by the generated post previews. */
export function postTypeIcon(type: PostType): string {
  switch (type) {
    case "reel":
      return "play";
    case "short":
    case "video":
      return "film";
    case "episode":
      return "music";
    case "story":
    case "post":
    default:
      return "image";
  }
}

/**
 * Serializes data for a `<script type="application/json">` block, escaping the
 * characters that could close the element early.
 */
export function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export interface SparklineGeometry {
  linePath: string;
  areaPath: string;
  /** Coordinates of every drawn point (same order as the finite values). */
  points: { x: number; y: number }[];
}

/**
 * Inline SVG geometry for the summary sparklines (viewBox 0 0 150 44).
 * Returns null when there are fewer than two points to draw.
 */
export function buildSparklineGeometry(
  values: readonly number[],
  width = 150,
  height = 44,
  padding = 4,
): SparklineGeometry | null {
  const points = values.filter((value) => Number.isFinite(value));
  if (points.length < 2) return null;

  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min;
  const innerHeight = height - padding * 2;
  const step = width / (points.length - 1);

  const coords = points.map((value, index) => ({
    x: index * step,
    y:
      range === 0
        ? height / 2
        : padding + (1 - (value - min) / range) * innerHeight,
  }));

  const round = (n: number): string => Number(n.toFixed(2)).toString();
  const first = coords[0];

  let linePath = `M ${round(first.x)} ${round(first.y)}`;
  for (let i = 1; i < coords.length - 1; i += 1) {
    const current = coords[i];
    const next = coords[i + 1];
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    linePath += ` Q ${round(current.x)} ${round(current.y)} ${round(midX)} ${round(midY)}`;
  }
  const last = coords[coords.length - 1];
  linePath += ` L ${round(last.x)} ${round(last.y)}`;

  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;
  return {
    linePath,
    areaPath,
    points: coords.map(({ x, y }) => ({ x, y })),
  };
}

/** Equalizer bars geometry: one bar per finite value, scaled to the max. */
export function buildSparklineBars(
  values: readonly number[],
  width = 150,
  height = 44,
  gap = 2,
): { x: number; y: number; width: number; height: number }[] {
  const finite = values.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return [];
  const max = Math.max(...finite.map((value) => Math.abs(value)), 0);
  const slot = width / finite.length;
  const barWidth = Math.max(1, slot - gap);
  const minHeight = 2;
  return finite.map((value, index) => {
    const ratio = max > 0 ? Math.abs(value) / max : 0;
    const barHeight = Math.max(minHeight, ratio * (height - 2));
    return {
      x: index * slot + gap / 2,
      y: height - barHeight,
      width: barWidth,
      height: barHeight,
    };
  });
}

export type VariationTone = "up" | "down" | "flat" | "none";

export function variationTone(pct: number | null): VariationTone {
  if (pct === null || !Number.isFinite(pct)) return "none";
  if (pct > 0) return "up";
  if (pct < 0) return "down";
  return "flat";
}

export function hasAnyValue(values: readonly (number | null)[]): boolean {
  return values.some(
    (value) => value !== null && Number.isFinite(value),
  );
}

/** True when the platform has neither headline KPIs nor daily series values. */
export function isPlatformEmpty(detail: PlatformDetailView): boolean {
  const headlineEmpty = detail.headline.every((entry) => entry.value === null);
  const dailyEmpty = detail.daily.every(
    (point) => point.followers === null && point.views === null,
  );
  return headlineEmpty && dailyEmpty;
}

/**
 * Meta line of a publication row: date, type, views, likes, comments, shares
 * and engagement. Sub-metrics that are `null` are simply omitted.
 */
export function postMetaParts(post: PostRecord): string[] {
  const parts: string[] = [formatDateLong(post.date), postTypeLabel(post.type)];
  if (post.views !== null) {
    parts.push(`${formatInteger(post.views)} visualizaciones`);
  }
  if (post.likes !== null) parts.push(`${formatInteger(post.likes)} me gusta`);
  if (post.comments !== null) {
    parts.push(`${formatInteger(post.comments)} comentarios`);
  }
  if (post.shares !== null) {
    parts.push(`${formatInteger(post.shares)} compartidos`);
  }
  if (post.engagementRate !== null) {
    // The dataset stores the engagement rate as a percentage (0..100).
    parts.push(`Engagement ${formatShare(post.engagementRate / 100)}`);
  }
  return parts;
}

export interface PostMetricPart {
  id: "views" | "likes" | "comments" | "shares" | "engagement";
  label: string;
  value: string;
}

/**
 * Structured quick metrics of a publication (only the ones that exist).
 * Wording and formatting match `postMetaParts` exactly.
 */
export function postMetricParts(post: PostRecord): PostMetricPart[] {
  const parts: PostMetricPart[] = [];
  if (post.views !== null) {
    parts.push({
      id: "views",
      label: "visualizaciones",
      value: formatInteger(post.views),
    });
  }
  if (post.likes !== null) {
    parts.push({
      id: "likes",
      label: "me gusta",
      value: formatInteger(post.likes),
    });
  }
  if (post.comments !== null) {
    parts.push({
      id: "comments",
      label: "comentarios",
      value: formatInteger(post.comments),
    });
  }
  if (post.shares !== null) {
    parts.push({
      id: "shares",
      label: "compartidos",
      value: formatInteger(post.shares),
    });
  }
  if (post.engagementRate !== null) {
    // The dataset stores the engagement rate as a percentage (0..100).
    parts.push({
      id: "engagement",
      label: "Engagement",
      value: formatShare(post.engagementRate / 100),
    });
  }
  return parts;
}

/* --------------------------------------------------------------------------
   Platform row derivations (presentation only, no new data)
   -------------------------------------------------------------------------- */

/**
 * Post type with the most accumulated views for one platform in the period,
 * labelled with `POST_TYPE_LABELS`. Returns null when there is no data.
 */
export function bestPostFormat(
  posts: readonly PostRecord[],
  platform: PlatformId,
): string | null {
  const totals = new Map<PostType, number>();
  for (const post of posts) {
    if (post.platform !== platform) continue;
    if (post.views === null || !Number.isFinite(post.views)) continue;
    totals.set(post.type, (totals.get(post.type) ?? 0) + post.views);
  }
  let bestType: PostType | null = null;
  let bestViews = -Infinity;
  for (const [type, views] of totals) {
    if (views > bestViews) {
      bestType = type;
      bestViews = views;
    }
  }
  return bestType ? postTypeLabel(bestType) : null;
}

/** Short weekday labels, Monday first (calendar week). */
export const WEEKDAY_LABELS = ["L", "M", "X", "J", "V", "S", "D"] as const;

/** Full weekday names, Monday first (for tooltips / accessible labels). */
export const WEEKDAY_NAMES = [
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
  "Domingo",
] as const;

/** ISO calendar weekday (`Monday = 0 .. Sunday = 6`). */
function isoWeekday(isoDate: string): number {
  const day = new Date(`${isoDate}T00:00:00.000Z`).getUTCDay();
  return (day + 6) % 7;
}

/** Posts per weekday of the week, Monday first. */
export function postWeekdayCounts(
  posts: readonly { date: string }[],
): number[] {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const post of posts) {
    const index = isoWeekday(post.date);
    if (index >= 0 && index < counts.length) counts[index] += 1;
  }
  return counts;
}

/** Number of distinct days with at least one publication. */
export function activeDayCount(posts: readonly { date: string }[]): number {
  return new Set(posts.map((post) => post.date)).size;
}

/* --------------------------------------------------------------------------
   Sidebar navigation (private shell)
   -------------------------------------------------------------------------- */

export type AnalyticsSection =
  | "analitica"
  | "contenido"
  | "audiencia"
  | "monetizacion"
  | "campanas"
  | "ajustes";

export type AnalyticsNavIcon =
  | "chart-bar"
  | "film"
  | "users"
  | "coins"
  | "megaphone"
  | "sliders";

export interface AnalyticsNavItem {
  id: AnalyticsSection;
  label: string;
  href: string;
  icon: AnalyticsNavIcon;
}

export const ANALYTICS_NAV: readonly AnalyticsNavItem[] = [
  { id: "analitica", label: "Analítica", href: "/analytics", icon: "chart-bar" },
  { id: "contenido", label: "Contenido", href: "/analytics/contenido", icon: "film" },
  { id: "audiencia", label: "Audiencia", href: "/analytics/audiencia", icon: "users" },
  {
    id: "monetizacion",
    label: "Monetización",
    href: "/analytics/monetizacion",
    icon: "coins",
  },
  { id: "campanas", label: "Campañas", href: "/analytics/campanas", icon: "megaphone" },
  { id: "ajustes", label: "Ajustes", href: "/analytics/ajustes", icon: "sliders" },
] as const;

/* --------------------------------------------------------------------------
   Client-side report export (CSV, es-ES friendly)
   -------------------------------------------------------------------------- */

export interface ReportSummaryRow {
  label: string;
  value: string;
  variation: string;
  note: string;
}

export interface ReportPlatformRow {
  name: string;
  followers: string;
  growth: string;
  views: string;
  reach: string;
  posts: string;
  bestFormat: string;
}

export interface ReportCsvData {
  periodLabel: string;
  from: string;
  to: string;
  updatedLabel: string;
  isDemo: boolean;
  summary: ReportSummaryRow[];
  platforms: ReportPlatformRow[];
}

const DASH = "—";

/** Formats a null value as the project's em dash. */
function metricOrDash(value: number | null, format: string): string {
  return value === null ? DASH : formatMetric(format, value);
}

/**
 * Builds the report rows from the already computed dashboard view.
 * Every figure comes from `view.summary` / `view.platforms`; nothing is added.
 */
export function buildReportData(view: DashboardView): ReportCsvData {
  const summary: ReportSummaryRow[] = [];
  for (const card of view.summary) {
    summary.push({
      label: card.label,
      value: formatMetric(card.format, card.value.value),
      variation:
        card.value.variationPct === null
          ? "Sin comparativa"
          : formatVariation(card.value.variationPct),
      note: card.value.note,
    });
    if (card.secondary) {
      summary.push({
        label: card.secondary.label,
        value:
          card.secondary.value === null
            ? DASH
            : formatInteger(card.secondary.value),
        variation: "Sin comparativa",
        note: card.secondary.note,
      });
    }
  }

  const platforms: ReportPlatformRow[] = view.platforms.map((row) => ({
    name: row.name,
    followers: metricOrDash(row.followers.value, "integer"),
    growth: row.growthPct === null ? DASH : formatVariation(row.growthPct),
    views: metricOrDash(row.views.value, "integer"),
    reach: metricOrDash(row.reach.value, "integer"),
    posts: metricOrDash(row.posts.value, "integer"),
    bestFormat: bestPostFormat(view.posts, row.platform) ?? DASH,
  }));

  return {
    periodLabel: view.periodLabel,
    from: view.period.from,
    to: view.period.to,
    updatedLabel: formatDateTime(view.updatedAt),
    isDemo: view.isDemo,
    summary,
    platforms,
  };
}

/** Escapes one CSV field (always quoted, inner quotes doubled). */
export function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function csvLine(cells: readonly string[]): string {
  return cells.map(csvCell).join(";");
}

/**
 * CSV (semicolon separated, CRLF, every field quoted) of the report:
 * metadata, summary KPIs and the platform table. Semicolons keep the
 * es-ES decimal commas readable in spreadsheets.
 */
export function buildReportCsv(data: ReportCsvData): string {
  const lines: string[] = [
    csvLine(["Reporte", "Analítica KNCELADOS"]),
    csvLine(["Periodo", data.periodLabel]),
    csvLine(["Desde", data.from]),
    csvLine(["Hasta", data.to]),
    csvLine(["Actualizado", data.updatedLabel]),
    csvLine(["Datos de ejemplo", data.isDemo ? "Sí" : "No"]),
    "",
    csvLine(["Métrica", "Valor", "Variación", "Nota"]),
    ...data.summary.map((row) =>
      csvLine([row.label, row.value, row.variation, row.note]),
    ),
    "",
    csvLine([
      "Plataforma",
      "Seguidores",
      "Crecimiento",
      "Reproducciones",
      "Alcance",
      "Publicaciones",
      "Mejor formato",
    ]),
    ...data.platforms.map((row) =>
      csvLine([
        row.name,
        row.followers,
        row.growth,
        row.views,
        row.reach,
        row.posts,
        row.bestFormat,
      ]),
    ),
  ];
  return lines.join("\r\n");
}
