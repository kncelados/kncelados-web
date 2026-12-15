/**
 * Pure presentation helpers for the private analytics UI.
 * Server-safe (no DOM access): used by Astro components and by the client
 * script for copy/labels that must stay identical on both sides.
 */
import {
  formatDateTime,
  formatDateLong,
  formatInteger,
  formatShare,
} from "./format";
import { periodHref, periodQuery, type Period } from "./period";
import type {
  DashboardView,
  IntegrationState,
  PlatformDetailView,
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
  return { linePath, areaPath };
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
