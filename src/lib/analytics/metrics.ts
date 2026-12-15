import {
  findMetricSpec,
  PLATFORM_METRICS,
  REACH_UNAVAILABLE,
} from "./availability";
import { formatPeriodLabel } from "./format";
import {
  addDays,
  eachDay,
  previousWindow,
  type DateWindow,
  type Period,
} from "./period";
import {
  getPlatform,
  PLATFORMS,
  type AnalyticsDataset,
  type ChartSeries,
  type DailyPoint,
  type DashboardCharts,
  type DashboardView,
  type IsoDate,
  type MetricEntry,
  type MetricGroup,
  type MetricValue,
  type PlatformDetailView,
  type PlatformId,
  type PlatformRowView,
  type SummaryCardView,
  type Sparkline,
} from "./types";

/** Percentage change, or null when there is no comparable base. */
export function pctChange(
  current: number | null,
  previous: number | null,
): number | null {
  if (current === null || previous === null) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export interface WindowAggregate {
  days: DailyPoint[];
  followersEnd: number | null;
  followersStart: number | null;
  newFollowers: number | null;
  growthPct: number | null;
  views: number | null;
  viewsCoverageDays: number;
  partialViews: boolean;
  posts: number | null;
}

/** Aggregates one platform series over a date window. */
export function aggregateWindow(
  series: DailyPoint[],
  window: DateWindow,
): WindowAggregate {
  const byDate = new Map(series.map((point) => [point.date, point]));
  const days: DailyPoint[] = [];
  for (const date of eachDay(window.from, window.to)) {
    const point = byDate.get(date);
    if (point) days.push(point);
  }

  const followersEnd = byDate.get(window.to)?.followers ?? null;
  const followersStart = byDate.get(addDays(window.from, -1))?.followers ?? null;
  const newFollowers =
    followersEnd !== null && followersStart !== null
      ? followersEnd - followersStart
      : null;
  const growthPct =
    followersEnd !== null && followersStart !== null
      ? pctChange(followersEnd, followersStart)
      : null;

  const viewPoints = days.filter((p) => p.views !== null);
  const views = viewPoints.length
    ? viewPoints.reduce((sum, p) => sum + (p.views ?? 0), 0)
    : null;
  const partialViews = viewPoints.length > 0 && viewPoints.length < window.days;
  const posts = days.length ? days.reduce((sum, p) => sum + p.posts, 0) : null;

  return {
    days,
    followersEnd,
    followersStart,
    newFollowers,
    growthPct,
    views,
    viewsCoverageDays: viewPoints.length,
    partialViews,
    posts,
  };
}

function sumKnown(values: (number | null)[]): number | null {
  const known = values.filter(
    (value): value is number => value !== null && Number.isFinite(value),
  );
  if (!known.length) return null;
  return known.reduce((sum, value) => sum + value, 0);
}

const VIDEO_PLATFORMS = PLATFORMS.filter((p) => p.videoViews);

const CARD_COLORS = {
  followers: "#8985FF",
  newFollowers: "#43E89B",
  views: "#38BDF8",
  posts: "#FFB547",
} as const;

function sparkline(values: number[], color: string): Sparkline {
  return { values, color };
}

function cumulative(values: number[]): number[] {
  let running = 0;
  return values.map((value) => (running += value));
}

function emptyMetric(note: string, unavailableReason?: string): MetricValue {
  return {
    value: null,
    variationPct: null,
    previousValue: null,
    note,
    unavailableReason,
  };
}

/**
 * Period views of one platform: the sum of the daily series when the API
 * provides one (`agg.views`), else the exact-window total stored in period
 * extras (Instagram only exposes `views` as a `metric_type=total_value` window
 * total, never a daily series).
 */
function periodViews(
  agg: WindowAggregate,
  extras: Record<string, number | null>,
): number | null {
  return agg.views ?? extras.views ?? null;
}

const VIEWS_EXTRAS_NOTE =
  "En Instagram la cifra es el total exacto del periodo informado por la API (total_value), no la suma de una serie diaria.";

function buildSummary(
  dataset: AnalyticsDataset,
  period: Period,
  prevWindow: DateWindow,
  aggs: Record<PlatformId, WindowAggregate>,
  prevAggs: Record<PlatformId, WindowAggregate>,
): SummaryCardView[] {
  const days = eachDay(period.from, period.to);
  const platforms = PLATFORMS.map((p) => p.id);
  const periodExtras = Object.fromEntries(
    PLATFORMS.map((p) => [p.id, dataset.extras[p.id](period.from, period.to)]),
  ) as Record<PlatformId, Record<string, number | null>>;
  const prevExtras = Object.fromEntries(
    PLATFORMS.map((p) => [
      p.id,
      dataset.extras[p.id](prevWindow.from, prevWindow.to),
    ]),
  ) as Record<PlatformId, Record<string, number | null>>;

  // --- Followers total ---
  const totalFollowers = sumKnown(platforms.map((id) => aggs[id].followersEnd));
  const prevTotalFollowers = sumKnown(
    platforms.map((id) => prevAggs[id].followersEnd),
  );

  const dailyTotals = days.map((date) =>
    sumKnown(
      platforms.map(
        (id) => aggs[id].days.find((point) => point.date === date)?.followers ?? null,
      ),
    ),
  );

  const followersCard: SummaryCardView = {
    id: "followers",
    label: "Seguidores totales",
    format: "integer",
    accent: CARD_COLORS.followers,
    value: {
      value: totalFollowers,
      variationPct: pctChange(totalFollowers, prevTotalFollowers),
      previousValue: prevTotalFollowers,
      note: "Suma de seguidores y suscriptores de las plataformas disponibles. Puede haber usuarios repetidos entre plataformas.",
    },
    sparkline: sparkline(
      dailyTotals.filter((value): value is number => value !== null),
      CARD_COLORS.followers,
    ),
  };

  // --- New followers (net growth during the period) ---
  const newFollowers = sumKnown(platforms.map((id) => aggs[id].newFollowers));
  const prevNewFollowers = sumKnown(
    platforms.map((id) => prevAggs[id].newFollowers),
  );

  const baseFollowers = sumKnown(platforms.map((id) => aggs[id].followersStart));
  const cumulativeGrowth = dailyTotals
    .filter((value): value is number => value !== null)
    .map((value) => (baseFollowers === null ? 0 : value - baseFollowers));

  const newFollowersCard: SummaryCardView = {
    id: "newFollowers",
    label: "Nuevos seguidores",
    format: "integer",
    accent: CARD_COLORS.newFollowers,
    value: {
      value: newFollowers,
      variationPct: pctChange(newFollowers, prevNewFollowers),
      previousValue: prevNewFollowers,
      note: "Crecimiento neto (altas menos bajas) durante el periodo seleccionado, comparado con el periodo anterior de igual duración.",
    },
    sparkline: sparkline(cumulativeGrowth, CARD_COLORS.newFollowers),
  };

  // --- Video views (audio plays from Spotify shown separately) ---
  const videoViews = sumKnown(
    VIDEO_PLATFORMS.map((p) => periodViews(aggs[p.id], periodExtras[p.id])),
  );
  const prevVideoViews = sumKnown(
    VIDEO_PLATFORMS.map((p) => periodViews(prevAggs[p.id], prevExtras[p.id])),
  );
  const dailyVideoViews = days.map((date) =>
    sumKnown(
      VIDEO_PLATFORMS.map(
        (p) =>
          aggs[p.id].days.find((point) => point.date === date)?.views ?? null,
      ),
    ),
  );
  const spotifyPlays = aggs.spotify.views;

  const viewsCard: SummaryCardView = {
    id: "views",
    label: "Visualizaciones de vídeo",
    format: "compact",
    accent: CARD_COLORS.views,
    value: {
      value: videoViews,
      variationPct: pctChange(videoViews, prevVideoViews),
      previousValue: prevVideoViews,
      note: `Visualizaciones de vídeo de Instagram, TikTok, YouTube y Facebook durante el periodo. ${VIEWS_EXTRAS_NOTE} No incluye las escuchas de audio de Spotify, que se muestran aparte.`,
    },
    sparkline: sparkline(
      cumulative(
        dailyVideoViews.filter((value): value is number => value !== null),
      ),
      CARD_COLORS.views,
    ),
    secondary: {
      label: "Escuchas de audio (Spotify)",
      value: spotifyPlays,
      note: "Reproducciones de audio de Spotify en el periodo. Se contabilizan aparte porque no son visualizaciones de vídeo.",
    },
  };

  // --- Published contents ---
  const posts = sumKnown(platforms.map((id) => aggs[id].posts));
  const prevPosts = sumKnown(platforms.map((id) => prevAggs[id].posts));
  const dailyPosts = days.map((date) =>
    platforms.reduce(
      (sum, id) =>
        sum + (aggs[id].days.find((point) => point.date === date)?.posts ?? 0),
      0,
    ),
  );

  const postsCard: SummaryCardView = {
    id: "posts",
    label: "Publicaciones",
    format: "integer",
    accent: CARD_COLORS.posts,
    value: {
      value: posts,
      variationPct: pctChange(posts, prevPosts),
      previousValue: prevPosts,
      note: "Contenidos publicados durante el periodo en todas las plataformas.",
    },
    sparkline: sparkline(cumulative(dailyPosts), CARD_COLORS.posts),
  };

  return [followersCard, newFollowersCard, viewsCard, postsCard];
}

function buildRows(
  dataset: AnalyticsDataset,
  period: DateWindow,
  prevWindow: DateWindow,
  aggs: Record<PlatformId, WindowAggregate>,
  prevAggs: Record<PlatformId, WindowAggregate>,
): PlatformRowView[] {
  return PLATFORMS.map((platform) => {
    const agg = aggs[platform.id];
    const prevAgg = prevAggs[platform.id];
    const reach = dataset.reach[platform.id](period.from, period.to);
    const prevReach = dataset.reach[platform.id](prevWindow.from, prevWindow.to);
    const reachReason = REACH_UNAVAILABLE[platform.id];

    const reachNote =
      findMetricSpec(platform.id, "reach")?.note ??
      "Cuentas únicas alcanzadas en el periodo. No es la suma del alcance diario.";

    const reachMetric: MetricValue = reachReason
      ? emptyMetric(reachNote, reachReason)
      : {
          value: reach,
          variationPct: pctChange(reach, prevReach),
          previousValue: prevReach,
          note: reachNote,
          unavailableReason:
            reach === null
              ? "La plataforma no ha devuelto alcance para este periodo."
              : undefined,
        };

    const extras = dataset.extras[platform.id](period.from, period.to);
    const prevExtras = dataset.extras[platform.id](
      prevWindow.from,
      prevWindow.to,
    );
    const views = periodViews(agg, extras);
    const prevViews = periodViews(prevAgg, prevExtras);

    const viewsNote = platform.videoViews
      ? `Visualizaciones de vídeo del periodo. ${VIEWS_EXTRAS_NOTE}`
      : "Reproducciones de audio (escuchas) del periodo; no son visualizaciones de vídeo.";

    const viewsMetric: MetricValue = {
      value: views,
      variationPct: pctChange(views, prevViews),
      previousValue: prevViews,
      note: viewsNote,
      partial: agg.views !== null ? agg.partialViews || undefined : undefined,
      unavailableReason:
        views === null
          ? "Sin datos de reproducciones para este periodo."
          : undefined,
    };

    return {
      platform: platform.id,
      name: platform.name,
      followerNoun: platform.followerNoun,
      followers: {
        value: agg.followersEnd,
        variationPct: agg.growthPct,
        previousValue: prevAgg.followersEnd,
        note: `${platform.followerNoun} al cierre del periodo.`,
        unavailableReason:
          agg.followersEnd === null
            ? "Sin datos de seguidores para este periodo."
            : undefined,
      },
      growthPct: agg.growthPct,
      growthNote:
        "Variación porcentual de seguidores del periodo frente al cierre del periodo anterior.",
      views: viewsMetric,
      reach: reachMetric,
      posts: {
        value: agg.posts,
        variationPct: pctChange(agg.posts, prevAgg.posts),
        previousValue: prevAgg.posts,
        note: "Contenidos publicados en la plataforma durante el periodo.",
        unavailableReason:
          agg.posts === null
            ? "Sin datos de publicaciones para este periodo."
            : undefined,
      },
    };
  });
}

function resolveDerived(
  source: string,
  agg: WindowAggregate,
  dataset: AnalyticsDataset,
  platform: PlatformId,
  window: DateWindow,
): number | null {
  switch (source) {
    case "followers":
      return agg.followersEnd;
    case "newFollowers":
      return agg.newFollowers;
    case "growthPct":
      return agg.growthPct;
    case "views":
      return periodViews(agg, dataset.extras[platform](window.from, window.to));
    case "reach":
      return dataset.reach[platform](window.from, window.to);
    case "posts":
      return agg.posts;
    default:
      return null;
  }
}

function buildDetail(
  dataset: AnalyticsDataset,
  platform: PlatformId,
  period: DateWindow,
  prevWindow: DateWindow,
  agg: WindowAggregate,
  prevAgg: WindowAggregate,
): PlatformDetailView {
  const definition = getPlatform(platform);
  const specs = PLATFORM_METRICS[platform];
  const extras = dataset.extras[platform](period.from, period.to);
  const prevExtras = dataset.extras[platform](
    prevWindow.from,
    prevWindow.to,
  );

  const entries: MetricEntry[] = specs.map((spec) => {
    let value: number | null;
    let previous: number | null;
    if (spec.derived) {
      value = resolveDerived(spec.derived, agg, dataset, platform, period);
      previous = resolveDerived(
        spec.derived,
        prevAgg,
        dataset,
        platform,
        prevWindow,
      );
    } else {
      value = extras[spec.id] ?? null;
      previous = prevExtras[spec.id] ?? null;
    }

    if (value === null) {
      return {
        id: spec.id,
        label: spec.label,
        format: spec.format,
        value: null,
        variationPct: null,
        previousValue: previous,
        note: spec.note,
        unavailableReason: spec.unavailableReason ?? spec.note,
      };
    }

    const variationPct =
      spec.derived === "growthPct" || spec.derived === "newFollowers"
        ? spec.derived === "newFollowers"
          ? pctChange(value, previous)
          : null
        : pctChange(value, previous);

    return {
      id: spec.id,
      label: spec.label,
      format: spec.format,
      value,
      variationPct,
      previousValue: previous,
      note: spec.note,
      partial:
        spec.state === "partial" ||
        (spec.derived === "views" && agg.partialViews)
          ? true
          : undefined,
    };
  });

  const headline = entries.filter((entry) => {
    const spec = specs.find((s) => s.id === entry.id);
    return !spec?.group;
  });

  const groupTitles: string[] = [];
  for (const spec of specs) {
    if (spec.group && !groupTitles.includes(spec.group)) {
      groupTitles.push(spec.group);
    }
  }

  const groups: MetricGroup[] = groupTitles.map((title) => ({
    title,
    metrics: entries.filter((entry) => {
      const spec = specs.find((s) => s.id === entry.id);
      return spec?.group === title;
    }),
  }));

  const days = eachDay(period.from, period.to);
  const byDate = new Map(agg.days.map((point) => [point.date, point]));

  return {
    platform,
    name: definition.name,
    followerNoun: definition.followerNoun,
    headline,
    groups,
    daily: days.map((date) => ({
      date,
      followers: byDate.get(date)?.followers ?? null,
      views: byDate.get(date)?.views ?? null,
    })),
    status: dataset.status[platform],
  };
}

function buildCharts(
  aggs: Record<PlatformId, WindowAggregate>,
  period: DateWindow,
): DashboardCharts {
  const labels = eachDay(period.from, period.to);
  const daysByPlatform = new Map<PlatformId, Map<IsoDate, DailyPoint>>();
  for (const platform of PLATFORMS) {
    daysByPlatform.set(
      platform.id,
      new Map(aggs[platform.id].days.map((point) => [point.date, point])),
    );
  }

  const followersDatasets: ChartSeries["datasets"] = [
    {
      id: "all",
      label: "Todas las plataformas",
      data: labels.map((date) =>
        sumKnown(
          PLATFORMS.map(
            (p) => daysByPlatform.get(p.id)?.get(date)?.followers ?? null,
          ),
        ),
      ),
    },
    ...PLATFORMS.map((p) => ({
      id: p.id,
      label: p.name,
      data: labels.map(
        (date) => daysByPlatform.get(p.id)?.get(date)?.followers ?? null,
      ),
    })),
  ];

  const viewsDatasets: ChartSeries["datasets"] = [
    {
      id: "all",
      label: "Todas (vídeo)",
      data: labels.map((date) =>
        sumKnown(
          VIDEO_PLATFORMS.map(
            (p) => daysByPlatform.get(p.id)?.get(date)?.views ?? null,
          ),
        ),
      ),
    },
    ...PLATFORMS.map((p) => ({
      id: p.id,
      label: p.videoViews ? p.name : `${p.name} (escuchas)`,
      data: labels.map(
        (date) => daysByPlatform.get(p.id)?.get(date)?.views ?? null,
      ),
    })),
  ];

  return {
    followers: { labels, datasets: followersDatasets },
    views: { labels, datasets: viewsDatasets },
  };
}

/** Builds the full dashboard view model for a resolved period. */
export function buildDashboardView(
  dataset: AnalyticsDataset,
  period: Period,
): DashboardView {
  const prevWindow = previousWindow(period);

  const aggs = Object.fromEntries(
    PLATFORMS.map((p) => [
      p.id,
      aggregateWindow(dataset.series[p.id].days, period),
    ]),
  ) as Record<PlatformId, WindowAggregate>;

  const prevAggs = Object.fromEntries(
    PLATFORMS.map((p) => [
      p.id,
      aggregateWindow(dataset.series[p.id].days, prevWindow),
    ]),
  ) as Record<PlatformId, WindowAggregate>;

  const summary = buildSummary(dataset, period, prevWindow, aggs, prevAggs);
  const rows = buildRows(dataset, period, prevWindow, aggs, prevAggs);

  const details = Object.fromEntries(
    PLATFORMS.map((p) => [
      p.id,
      buildDetail(
        dataset,
        p.id,
        period,
        prevWindow,
        aggs[p.id],
        prevAggs[p.id],
      ),
    ]),
  ) as Record<PlatformId, PlatformDetailView>;

  const posts = dataset.posts
    .filter((post) => post.date >= period.from && post.date <= period.to)
    .sort((a, b) => (b.views ?? -1) - (a.views ?? -1));

  return {
    isDemo: dataset.isDemo,
    today: dataset.today,
    period: {
      from: period.from,
      to: period.to,
      days: period.days,
      preset: period.preset,
    },
    previousPeriod: {
      from: prevWindow.from,
      to: prevWindow.to,
      days: prevWindow.days,
    },
    periodLabel: formatPeriodLabel(period.from, period.to),
    updatedAt: dataset.updatedAt,
    summary,
    platforms: rows,
    details,
    posts,
    demographics: dataset.demographics,
    charts: buildCharts(aggs, period),
    status: dataset.status,
    notes: [
      "Los seguidores totales suman plataformas distintas: puede haber usuarios repetidos y no equivalen a personas únicas.",
      "El alcance se muestra como cuentas únicas del periodo cuando la plataforma lo facilita; nunca se suman alcances diarios.",
      "Las visualizaciones de vídeo no incluyen las escuchas de audio de Spotify, que se contabilizan aparte.",
      "Las variaciones solo se calculan cuando existe el periodo de comparación completo.",
      "Un guion largo (—) significa que la plataforma no facilita ese dato; nunca se sustituye por cero.",
    ],
  };
}

/** Platforms whose `views` are video views (Spotify counts audio plays). */
export const VIDEO_PLATFORM_IDS = VIDEO_PLATFORMS.map((p) => p.id);
