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
  isPlatformId,
  PLATFORMS,
  type AnalyticsDataset,
  type ChartDataset,
  type ChartSeries,
  type DailyPoint,
  type DashboardCharts,
  type DashboardView,
  type IsoDate,
  type MetricEntry,
  type MetricGroup,
  type MetricValue,
  type PlatformDetailView,
  type PlatformFilter,
  type PlatformId,
  type PostRecord,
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

export const COVERAGE_VARIATION_NOTE =
  "Sin comparativa: la cobertura de plataformas difiere entre el periodo actual y el anterior.";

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

const ALL_PLATFORM_IDS: readonly PlatformId[] = PLATFORMS.map((p) => p.id);

const CARD_COLORS = {
  followers: "#8985FF",
  newFollowers: "#43E89B",
  views: "#38BDF8",
  podcastPlays: "#1DB954",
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

function activePlatforms(platformFilter: PlatformFilter): PlatformId[] {
  if (platformFilter === "all") return [...ALL_PLATFORM_IDS];
  return [platformFilter];
}

function normaliseFilter(platformFilter: PlatformFilter): PlatformFilter {
  if (platformFilter === "all") return "all";
  return isPlatformId(String(platformFilter)) ? platformFilter : "all";
}

function sortedCoverage(
  platforms: readonly PlatformId[],
  hasValue: (platform: PlatformId) => boolean,
): PlatformId[] {
  return platforms.filter(hasValue).sort();
}

function sameCoverage(
  current: readonly PlatformId[],
  previous: readonly PlatformId[],
): boolean {
  return (
    current.length === previous.length &&
    current.every((id, index) => id === previous[index])
  );
}

function variationFor(
  current: number | null,
  previous: number | null,
  currentCoverage: readonly PlatformId[],
  previousCoverage: readonly PlatformId[],
): { variationPct: number | null; variationReason?: string } {
  if (!sameCoverage(currentCoverage, previousCoverage)) {
    return {
      variationPct: null,
      variationReason: COVERAGE_VARIATION_NOTE,
    };
  }
  return { variationPct: pctChange(current, previous) };
}

function noteWithReason(note: string, reason?: string): string {
  if (!reason) return note;
  return `${note} ${reason}`;
}

interface ComparableDaySeries {
  basePlatforms: PlatformId[];
  data: (number | null)[];
  incomplete: boolean[];
}

function hasAnyPoint(
  agg: WindowAggregate,
  metric: "followers" | "views",
): boolean {
  return agg.days.some((point) => {
    const value = point[metric];
    return value !== null && Number.isFinite(value);
  });
}

/**
 * Comparable-coverage aggregate series.
 *
 * Base-set rule: a candidate platform belongs to the comparable base when it
 * has at least one valid point of `metric` in the current period AND at least
 * one valid point in the previous comparison window (so both windows are
 * shareable). When no candidate has previous-window data at all, the rule
 * falls back to platforms with at least one point in the current period, so
 * the period chart can still be drawn honestly.
 *
 * For every day, the aggregate is emitted only when EVERY platform in the base
 * has a value that day; otherwise the day is `null` (a gap) and marked
 * `incomplete`, never coerced to zero.
 */
function comparableDaySeries(
  aggs: Record<PlatformId, WindowAggregate>,
  prevAggs: Record<PlatformId, WindowAggregate>,
  candidates: readonly PlatformId[],
  metric: "followers" | "views",
  labels: readonly IsoDate[],
): ComparableDaySeries {
  let base = candidates.filter(
    (id) => hasAnyPoint(aggs[id], metric) && hasAnyPoint(prevAggs[id], metric),
  );
  if (base.length === 0) {
    base = candidates.filter((id) => hasAnyPoint(aggs[id], metric));
  }

  const daysByPlatform = new Map<PlatformId, Map<IsoDate, DailyPoint>>();
  for (const id of base) {
    daysByPlatform.set(
      id,
      new Map(aggs[id].days.map((point) => [point.date, point])),
    );
  }

  const data = labels.map((date) => {
    if (base.length === 0) return null;
    let total = 0;
    for (const id of base) {
      const point = daysByPlatform.get(id)?.get(date);
      const value = point ? point[metric] : null;
      if (value === null || value === undefined || !Number.isFinite(value)) {
        return null;
      }
      total += value;
    }
    return total;
  });

  const incomplete = labels.map((_, index) =>
    base.length === 0 ? true : data[index] === null,
  );

  return { basePlatforms: base, data, incomplete };
}

function buildSummary(
  dataset: AnalyticsDataset,
  period: Period,
  prevWindow: DateWindow,
  aggs: Record<PlatformId, WindowAggregate>,
  prevAggs: Record<PlatformId, WindowAggregate>,
  platformFilter: PlatformFilter,
): SummaryCardView[] {
  const days = eachDay(period.from, period.to);
  const active = activePlatforms(platformFilter);
  const periodExtras = Object.fromEntries(
    PLATFORMS.map((p) => [p.id, dataset.extras[p.id](period.from, period.to)]),
  ) as Record<PlatformId, Record<string, number | null>>;
  const prevExtras = Object.fromEntries(
    PLATFORMS.map((p) => [
      p.id,
      dataset.extras[p.id](prevWindow.from, prevWindow.to),
    ]),
  ) as Record<PlatformId, Record<string, number | null>>;

  const followersComparable = comparableDaySeries(
    aggs,
    prevAggs,
    active,
    "followers",
    days,
  );

  // --- Comunidad (followers + subscribers of platforms with data) ---
  const totalFollowers = sumKnown(active.map((id) => aggs[id].followersEnd));
  const prevTotalFollowers = sumKnown(
    active.map((id) => prevAggs[id].followersEnd),
  );
  const followersVariation = variationFor(
    totalFollowers,
    prevTotalFollowers,
    sortedCoverage(active, (id) => aggs[id].followersEnd !== null),
    sortedCoverage(active, (id) => prevAggs[id].followersEnd !== null),
  );
  const followersBaseNote =
    "Suma de seguidores y suscriptores de las plataformas con datos. No equivale a personas únicas.";

  const followersCard: SummaryCardView = {
    id: "followers",
    label: "Comunidad",
    format: "integer",
    accent: CARD_COLORS.followers,
    tier: "primary",
    value: {
      value: totalFollowers,
      variationPct: followersVariation.variationPct,
      previousValue: prevTotalFollowers,
      note: noteWithReason(followersBaseNote, followersVariation.variationReason),
      variationReason: followersVariation.variationReason,
    },
    sparkline: sparkline(
      followersComparable.data.filter(
        (value): value is number => value !== null,
      ),
      CARD_COLORS.followers,
    ),
  };

  // --- Crecimiento neto (net new followers, same coverage rules) ---
  const newFollowers = sumKnown(active.map((id) => aggs[id].newFollowers));
  const prevNewFollowers = sumKnown(
    active.map((id) => prevAggs[id].newFollowers),
  );
  const newFollowersVariation = variationFor(
    newFollowers,
    prevNewFollowers,
    sortedCoverage(active, (id) => aggs[id].newFollowers !== null),
    sortedCoverage(active, (id) => prevAggs[id].newFollowers !== null),
  );
  const newFollowersBaseNote =
    "Crecimiento neto (altas menos bajas) durante el periodo seleccionado, comparado con el periodo anterior de igual duración.";

  const baseFollowersStart = sumKnown(
    followersComparable.basePlatforms.map((id) => aggs[id].followersStart),
  );
  const cumulativeGrowth =
    baseFollowersStart === null
      ? []
      : followersComparable.data
          .filter((value): value is number => value !== null)
          .map((value) => value - baseFollowersStart);

  const newFollowersCard: SummaryCardView = {
    id: "newFollowers",
    label: "Crecimiento neto",
    format: "integer",
    accent: CARD_COLORS.newFollowers,
    tier: "primary",
    value: {
      value: newFollowers,
      variationPct: newFollowersVariation.variationPct,
      previousValue: prevNewFollowers,
      note: noteWithReason(
        newFollowersBaseNote,
        newFollowersVariation.variationReason,
      ),
      variationReason: newFollowersVariation.variationReason,
    },
    sparkline: sparkline(cumulativeGrowth, CARD_COLORS.newFollowers),
  };

  // --- Vistas de vídeo (video platforms ONLY, never Spotify) ---
  const videoPlatforms = active.filter((id) => getPlatform(id).videoViews);
  const videoViews = sumKnown(
    videoPlatforms.map((id) => periodViews(aggs[id], periodExtras[id])),
  );
  const prevVideoViews = sumKnown(
    videoPlatforms.map((id) =>
      periodViews(prevAggs[id], prevExtras[id]),
    ),
  );
  const videoVariation = variationFor(
    videoViews,
    prevVideoViews,
    sortedCoverage(
      videoPlatforms,
      (id) => periodViews(aggs[id], periodExtras[id]) !== null,
    ),
    sortedCoverage(
      videoPlatforms,
      (id) => periodViews(prevAggs[id], prevExtras[id]) !== null,
    ),
  );
  const videoBaseNote = `Visualizaciones de vídeo de Instagram, TikTok, YouTube y Facebook durante el periodo. ${VIEWS_EXTRAS_NOTE} No incluye las escuchas de audio de Spotify, que se muestran aparte.`;
  const videoNote =
    videoPlatforms.length === 0
      ? noteWithReason(
          `${videoBaseNote} El filtro de plataforma actual no incluye plataformas de vídeo.`,
          videoVariation.variationReason,
        )
      : noteWithReason(videoBaseNote, videoVariation.variationReason);
  const videoComparable = comparableDaySeries(
    aggs,
    prevAggs,
    videoPlatforms,
    "views",
    days,
  );

  const viewsCard: SummaryCardView = {
    id: "views",
    label: "Vistas de vídeo",
    format: "compact",
    accent: CARD_COLORS.views,
    tier: "primary",
    value: {
      value: videoViews,
      variationPct: videoVariation.variationPct,
      previousValue: prevVideoViews,
      note: videoNote,
      variationReason: videoVariation.variationReason,
      unavailableReason:
        videoPlatforms.length === 0
          ? "El filtro de plataforma no incluye plataformas de vídeo (Spotify cuenta escuchas de audio aparte)."
          : undefined,
    },
    sparkline: sparkline(
      cumulative(
        videoComparable.data.filter(
          (value): value is number => value !== null,
        ),
      ),
      CARD_COLORS.views,
    ),
  };

  // --- Escuchas del podcast (Spotify plays, its own card) ---
  const spotifyActive = active.includes("spotify");
  const spotifyPlays = spotifyActive
    ? periodViews(aggs.spotify, periodExtras.spotify)
    : null;
  const prevSpotifyPlays = spotifyActive
    ? periodViews(prevAggs.spotify, prevExtras.spotify)
    : null;
  const spotifyVariation = variationFor(
    spotifyPlays,
    prevSpotifyPlays,
    spotifyActive && spotifyPlays !== null ? ["spotify"] : [],
    spotifyActive && prevSpotifyPlays !== null ? ["spotify"] : [],
  );
  const spotifyBaseNote =
    "Reproducciones de audio del podcast en Spotify durante el periodo. Se muestra en su propia tarjeta porque las escuchas no son visualizaciones de vídeo.";
  const spotifyNote = noteWithReason(
    spotifyActive
      ? spotifyBaseNote
      : `${spotifyBaseNote} El filtro de plataforma actual excluye Spotify.`,
    spotifyVariation.variationReason,
  );
  const spotifyComparable = comparableDaySeries(
    aggs,
    prevAggs,
    spotifyActive ? ["spotify"] : [],
    "views",
    days,
  );

  const podcastCard: SummaryCardView = {
    id: "podcastPlays",
    label: "Escuchas del podcast",
    format: "compact",
    accent: CARD_COLORS.podcastPlays,
    tier: "primary",
    value: {
      value: spotifyPlays,
      variationPct: spotifyVariation.variationPct,
      previousValue: prevSpotifyPlays,
      note: spotifyNote,
      variationReason: spotifyVariation.variationReason,
      unavailableReason: spotifyActive
        ? undefined
        : "Fuera del filtro de plataforma actual.",
    },
    sparkline: sparkline(
      cumulative(
        spotifyComparable.data.filter(
          (value): value is number => value !== null,
        ),
      ),
      CARD_COLORS.podcastPlays,
    ),
  };

  // --- Publicaciones (secondary level, value kept) ---
  const postsPlatforms = active.filter((id) => id !== "tiktok" || dataset.status.tiktok.source !== "manual");
  const posts = sumKnown(postsPlatforms.map((id) => aggs[id].posts));
  const prevPosts = sumKnown(postsPlatforms.map((id) => prevAggs[id].posts));
  const postsVariation = variationFor(
    posts,
    prevPosts,
    sortedCoverage(postsPlatforms, (id) => aggs[id].posts !== null),
    sortedCoverage(postsPlatforms, (id) => prevAggs[id].posts !== null),
  );
  const dailyPosts = days.map((date) =>
    postsPlatforms.reduce(
      (sum, id) =>
        sum + (aggs[id].days.find((point) => point.date === date)?.posts ?? 0),
      0,
    ),
  );
  const postsBaseNote =
    postsPlatforms.length !== active.length
      ? "El CSV de TikTok contiene una selección de vídeos; no se conoce su total de publicaciones. TikTok se excluye de este recuento."
      : platformFilter === "all"
        ? "Contenidos publicados durante el periodo en todas las plataformas."
        : "Contenidos publicados durante el periodo en la plataforma seleccionada.";

  const postsCard: SummaryCardView = {
    id: "posts",
    label: "Publicaciones",
    format: "integer",
    accent: CARD_COLORS.posts,
    tier: "secondary",
    value: {
      value: posts,
      variationPct: postsVariation.variationPct,
      previousValue: prevPosts,
      note: noteWithReason(postsBaseNote, postsVariation.variationReason),
      variationReason: postsVariation.variationReason,
    },
    sparkline: sparkline(cumulative(dailyPosts), CARD_COLORS.posts),
  };

  return [
    followersCard,
    newFollowersCard,
    viewsCard,
    podcastCard,
    postsCard,
  ];
}

function buildRows(
  dataset: AnalyticsDataset,
  period: DateWindow,
  prevWindow: DateWindow,
  aggs: Record<PlatformId, WindowAggregate>,
  prevAggs: Record<PlatformId, WindowAggregate>,
  platformFilter: PlatformFilter,
): PlatformRowView[] {
  const activeIds = new Set(activePlatforms(platformFilter));
  return PLATFORMS.filter((platform) => activeIds.has(platform.id)).map(
    (platform) => {
      const agg = aggs[platform.id];
      const prevAgg = prevAggs[platform.id];
      const manualTikTok = platform.id === "tiktok" && dataset.status.tiktok.source === "manual";
      const reach = dataset.reach[platform.id](period.from, period.to);
      const prevReach = dataset.reach[platform.id](
        prevWindow.from,
        prevWindow.to,
      );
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
        posts: manualTikTok ? emptyMetric(
          "La selección de vídeos del CSV no equivale al número de publicaciones.",
          "El CSV de TikTok no indica el total de publicaciones.",
        ) : {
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
    },
  );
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
  const isManualTikTok = platform === "tiktok" && dataset.status.tiktok.source === "manual";
  const csvNote: Record<string, string> = {
    followers: "Seguidores registrados en TikTok Studio; se muestra la última medición disponible del periodo.",
    growthPct: "Cambio en seguidores frente al cierre del periodo anterior, según el CSV de TikTok Studio.",
    views: "Suma de visualizaciones diarias registradas en el CSV de TikTok Studio.",
    profileVisits: "Visitas al perfil registradas por día en TikTok Studio.",
    likes: "Me gusta registrados por día en TikTok Studio.",
    comments: "Comentarios registrados por día en TikTok Studio.",
    shares: "Compartidos registrados por día en TikTok Studio.",
    engagementRate: "Me gusta, comentarios y compartidos divididos por las visualizaciones del mismo periodo en el CSV.",
  };
  const specs = PLATFORM_METRICS[platform].map((spec) => isManualTikTok ? {
    ...spec,
    note: csvNote[spec.id] ?? "La exportación manual de TikTok Studio no incluye esta métrica.",
    state: "manual" as const,
    unavailableReason: csvNote[spec.id] ? "El CSV no contiene datos suficientes para el periodo seleccionado." : "No incluida en la exportación manual.",
  } : spec);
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
  prevAggs: Record<PlatformId, WindowAggregate>,
  period: DateWindow,
  platformFilter: PlatformFilter,
): DashboardCharts {
  const labels = eachDay(period.from, period.to);
  const active = activePlatforms(platformFilter);
  const daysByPlatform = new Map<PlatformId, Map<IsoDate, DailyPoint>>();
  for (const platform of PLATFORMS) {
    daysByPlatform.set(
      platform.id,
      new Map(aggs[platform.id].days.map((point) => [point.date, point])),
    );
  }

  const followersComparable = comparableDaySeries(
    aggs,
    prevAggs,
    active,
    "followers",
    labels,
  );
  const videoPlatforms = active.filter((id) => getPlatform(id).videoViews);
  const viewsComparable = comparableDaySeries(
    aggs,
    prevAggs,
    videoPlatforms,
    "views",
    labels,
  );

  const activeLabel =
    active.length === 1
      ? getPlatform(active[0]).name
      : "Todas las plataformas";
  const activeViewsLabel =
    active.length === 1 ? getPlatform(active[0]).name : "Todas (vídeo)";

  const aggregateFollowers: ChartDataset = {
    id: "all",
    label: activeLabel,
    data: followersComparable.data,
    basePlatforms: followersComparable.basePlatforms,
    incomplete: followersComparable.incomplete,
  };
  const aggregateViews: ChartDataset = {
    id: "all",
    label: activeViewsLabel,
    data: viewsComparable.data,
    basePlatforms: viewsComparable.basePlatforms,
    incomplete: viewsComparable.incomplete,
  };

  const followersDatasets: ChartDataset[] = [
    aggregateFollowers,
    ...PLATFORMS.map((p) => ({
      id: p.id,
      label: p.name,
      data: labels.map(
        (date) => daysByPlatform.get(p.id)?.get(date)?.followers ?? null,
      ),
    })),
  ];

  const viewsDatasets: ChartDataset[] = [
    aggregateViews,
    ...PLATFORMS.map((p) => ({
      id: p.id,
      label: p.videoViews ? p.name : `${p.name} (escuchas)`,
      data: labels.map(
        (date) => daysByPlatform.get(p.id)?.get(date)?.views ?? null,
      ),
    })),
  ];

  return {
    followers: {
      labels,
      datasets: followersDatasets,
      basePlatforms: followersComparable.basePlatforms,
      incomplete: followersComparable.incomplete,
    },
    views: {
      labels,
      datasets: viewsDatasets,
      basePlatforms: viewsComparable.basePlatforms,
      incomplete: viewsComparable.incomplete,
    },
  };
}

export const DASHBOARD_NOTES = [
  "Los seguidores totales suman plataformas distintas: puede haber usuarios repetidos y no equivalen a personas únicas.",
  "El alcance se muestra como cuentas únicas del periodo cuando la plataforma lo facilita; nunca se suman alcances diarios.",
  "Las visualizaciones de vídeo no incluyen las escuchas de audio de Spotify, que se contabilizan aparte.",
  "La serie agregada solo suma plataformas con cobertura comparable; los días sin todos sus datos se muestran como hueco (nunca como cero).",
  "Las variaciones solo se calculan cuando existe el periodo de comparación completo y la misma cobertura de plataformas.",
  "Un guion largo (—) significa que la plataforma no facilita ese dato; nunca se sustituye por cero.",
] as const;

export function postsForPeriod(posts: readonly PostRecord[], period: DateWindow): PostRecord[] {
  return posts
    .filter((post) => post.date >= period.from && post.date <= period.to)
    .sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
}

/** Builds the full dashboard view model for a resolved period. */
export function buildDashboardView(
  dataset: AnalyticsDataset,
  period: Period,
  platformFilter: PlatformFilter = "all",
): DashboardView {
  const resolvedFilter = normaliseFilter(platformFilter);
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

  const summary = buildSummary(
    dataset,
    period,
    prevWindow,
    aggs,
    prevAggs,
    resolvedFilter,
  );
  const rows = buildRows(
    dataset,
    period,
    prevWindow,
    aggs,
    prevAggs,
    resolvedFilter,
  );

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

  const posts = postsForPeriod(dataset.posts, period);

  return {
    isDemo: dataset.isDemo,
    today: dataset.today,
    platformFilter: resolvedFilter,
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
    charts: buildCharts(aggs, prevAggs, period, resolvedFilter),
    status: dataset.status,
    notes: [...DASHBOARD_NOTES],
  };
}

/** Platforms whose `views` are video views (Spotify counts audio plays). */
export const VIDEO_PLATFORM_IDS = VIDEO_PLATFORMS.map((p) => p.id);
