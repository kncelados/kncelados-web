import { aggregateWindow, pctChange } from "./metrics";
import { addDays, diffDays, eachDay } from "./period";
import {
  PLATFORM_IDS,
  type AnalyticsDataset,
  type DailyPoint,
  type DemographicShare,
  type IsoDate,
  type PlatformDemographics,
  type PlatformId,
  type PlatformSeries,
  type PlatformStatus,
  type PostRecord,
  type PostType,
} from "./types";

/**
 * Deterministic demo dataset.
 *
 * Every figure here is FICTIONAL and is only used when `ANALYTICS_DEMO_MODE` is
 * enabled outside production. It exists so the interface can be reviewed before
 * connecting real accounts. Values are seeded by platform + date, so they stay
 * stable between page loads and react realistically to the period selector.
 *
 * The dataset is never mixed with real data: `isDemo` travels with it and the
 * UI labels it as "Datos de ejemplo".
 */

const HISTORY_DAYS = 740;

interface DemoPlatformConfig {
  id: PlatformId;
  followersToday: number;
  dailyFollowers: number;
  dailyViews: number;
  postsPerDay: number;
  /** Multiplier applied to views on weekends. */
  weekendBoost: number;
  /** Relative daily views variation. */
  noise: number;
}

const CONFIG: Record<PlatformId, DemoPlatformConfig> = {
  instagram: {
    id: "instagram",
    followersToday: 459_000,
    dailyFollowers: 420,
    dailyViews: 275_000,
    postsPerDay: 1.07,
    weekendBoost: 1.14,
    noise: 0.09,
  },
  tiktok: {
    id: "tiktok",
    followersToday: 502_000,
    dailyFollowers: 310,
    dailyViews: 226_000,
    postsPerDay: 0.97,
    weekendBoost: 1.18,
    noise: 0.12,
  },
  youtube: {
    id: "youtube",
    followersToday: 152_000,
    dailyFollowers: 160,
    dailyViews: 45_000,
    postsPerDay: 0.8,
    weekendBoost: 1.09,
    noise: 0.1,
  },
  facebook: {
    id: "facebook",
    followersToday: 123_000,
    dailyFollowers: 37,
    dailyViews: 31_000,
    postsPerDay: 0.87,
    weekendBoost: 1.08,
    noise: 0.1,
  },
  spotify: {
    id: "spotify",
    followersToday: 35_000,
    dailyFollowers: 14,
    // Spotify counts audio plays, never video views.
    dailyViews: 2_750,
    postsPerDay: 0.133,
    weekendBoost: 1.05,
    noise: 0.07,
  },
};

/** Deterministic hash in [0, 1) from a string. */
function seeded(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
}

function dayOfWeek(iso: IsoDate): number {
  return new Date(`${iso}T00:00:00.000Z`).getUTCDay();
}

/** Anchored so that `today` equals the configured target exactly. */
function followersOn(config: DemoPlatformConfig, date: IsoDate, today: IsoDate): number {
  const offset = diffDays(date, today) - 1;
  const trend = config.dailyFollowers * offset;
  // The wobble fades to zero at `today` so the anchor stays exact.
  const fade = Math.min(1, Math.abs(offset) / 30);
  const wobble =
    (seeded(`followers:${config.id}:${date}`) - 0.5) *
    Math.max(2, config.dailyFollowers * 0.7) *
    fade;
  return Math.round(config.followersToday + trend + wobble);
}

function viewsOn(config: DemoPlatformConfig, date: IsoDate): number {
  const dow = dayOfWeek(date);
  const weekend = dow === 0 || dow === 6 ? config.weekendBoost : dow === 1 ? 0.94 : 1;
  // Slow seasonal wave of +/-5 % over a 90-day cycle.
  const ordinal = Math.floor(Date.parse(`${date}T00:00:00.000Z`) / 86_400_000);
  const seasonal = 1 + 0.05 * Math.sin((ordinal / 90) * Math.PI * 2);
  const noise =
    1 + (seeded(`views:${config.id}:${date}`) - 0.5) * 2 * config.noise;
  return Math.max(0, Math.round(config.dailyViews * weekend * seasonal * noise));
}

function postsOn(config: DemoPlatformConfig, date: IsoDate): number {
  const base = Math.floor(config.postsPerDay);
  const fraction = config.postsPerDay - base;
  const extra = seeded(`posts:${config.id}:${date}`) < fraction ? 1 : 0;
  return base + extra;
}

function buildSeries(config: DemoPlatformConfig, today: IsoDate): PlatformSeries {
  const from = addDays(today, -(HISTORY_DAYS - 1));
  const days: DailyPoint[] = eachDay(from, today).map((date) => ({
    date,
    followers: followersOn(config, date, today),
    views: viewsOn(config, date),
    posts: postsOn(config, date),
  }));
  return { platform: config.id, days };
}

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

const CLIP_TITLES = [
  "Clip: la peor cita de Dani",
  "Clip: Verdu contra el camarero",
  "Clip: el día que Ruth perdió el móvil",
  "Clip: respuestas del Knsultorio",
  "Clip: la anécdota de Ander en el aeropuerto",
  "Clip: el reto de los 30 segundos",
  "Clip: confesiones del grupo de WhatsApp",
  "Clip: cuando José dijo lo que nadie esperaba",
  "Clip: debate sobre tortillas",
  "Clip: el consejo que nadie pidió",
];

const EPISODE_TITLES = [
  "El episodio que nadie pidió",
  "Cuatro amigos y una resaca",
  "La peor idea del año",
  "Historias que no deberían contarse",
  "El Knsultorio se descontrola",
  "Verdades del grupo de WhatsApp",
  "Nadie sabe qué decir",
  "La sobremesa eterna",
];

const POST_TITLES = [
  "Cartel del episodio",
  "Encuesta para la comunidad",
  "Aviso de directo",
  "Recuerdo de grabación",
];

function postTypeFor(platform: PlatformId, index: number): PostType {
  switch (platform) {
    case "instagram":
      return index % 4 === 0 ? "post" : "reel";
    case "tiktok":
      return "short";
    case "youtube":
      return index % 3 === 0 ? "video" : "short";
    case "facebook":
      return index % 3 === 0 ? "post" : "reel";
    case "spotify":
      return "episode";
  }
}

function titleFor(type: PostType, index: number): string {
  switch (type) {
    case "reel":
    case "short":
      return CLIP_TITLES[index % CLIP_TITLES.length];
    case "video":
    case "episode":
      return `KNC 4x${40 + (index % 30)} — ${
        EPISODE_TITLES[index % EPISODE_TITLES.length]
      }`;
    case "post":
    default:
      return POST_TITLES[index % POST_TITLES.length];
  }
}

function buildPosts(today: IsoDate): PostRecord[] {
  const posts: PostRecord[] = [];
  const from = addDays(today, -150);
  let globalIndex = 0;

  for (const platform of PLATFORM_IDS) {
    const config = CONFIG[platform];
    let index = 0;
    for (const date of eachDay(from, today)) {
      if (seeded(`postlist:${platform}:${date}`) >= config.postsPerDay) continue;
      const type = postTypeFor(platform, index);
      const key = `${platform}:${date}:${index}`;
      const viewsFactor =
        type === "reel"
          ? 0.42
          : type === "short"
            ? 0.3
            : type === "video"
              ? 1.15
              : type === "episode"
                ? 0.45
                : 0.12;
      const views = Math.round(
        config.dailyViews *
          viewsFactor *
          (0.55 + seeded(`pv:${key}`) * 1.6),
      );

      const isSpotify = platform === "spotify";
      const likes = isSpotify
        ? null
        : Math.round(views * (0.028 + seeded(`pl:${key}`) * 0.04));
      const comments = isSpotify
        ? null
        : Math.round(views * (0.001 + seeded(`pc:${key}`) * 0.002));
      const shares = isSpotify
        ? null
        : Math.round(views * (0.0005 + seeded(`ps:${key}`) * 0.002));
      const engagementRate =
        isSpotify || likes === null || comments === null || shares === null
          ? null
          : ((likes + comments + shares) / Math.max(views, 1)) * 100;

      posts.push({
        id: `demo-${platform}-${globalIndex}`,
        platform,
        type,
        title: titleFor(type, index),
        date,
        thumbnail: null,
        url: null,
        views,
        likes,
        comments,
        shares,
        engagementRate,
      });
      index += 1;
      globalIndex += 1;
    }
  }

  return posts;
}

// ---------------------------------------------------------------------------
// Demographics
// ---------------------------------------------------------------------------

function shares(pairs: [string, number][]): DemographicShare[] {
  return pairs.map(([label, share]) => ({ label, share }));
}

function buildDemographics(): Record<PlatformId, PlatformDemographics> {
  const result: Record<PlatformId, PlatformDemographics> = {
    instagram: {
      platform: "instagram",
      available: true,
      source: "Instagram Graph API (follower_demographics)",
      gender: shares([
        ["Hombres", 0.56],
        ["Mujeres", 0.43],
        ["Otro / sin dato", 0.01],
      ]),
      age: shares([
        ["18-24", 0.14],
        ["25-34", 0.38],
        ["35-44", 0.26],
        ["45-54", 0.14],
        ["55+", 0.08],
      ]),
      countries: shares([
        ["España", 0.78],
        ["México", 0.05],
        ["Argentina", 0.04],
        ["Colombia", 0.03],
        ["Chile", 0.02],
        ["Resto", 0.08],
      ]),
      cities: shares([
        ["Madrid", 0.14],
        ["Barcelona", 0.09],
        ["Valencia", 0.05],
        ["Sevilla", 0.04],
        ["Zaragoza", 0.03],
        ["Resto", 0.65],
      ]),
      spainShare: 0.78,
    },
    tiktok: {
      platform: "tiktok",
      available: true,
      source: "TikTok Business Accounts API (audience_genders, audience_countries)",
      reason:
        "TikTok solo expone género y países de la audiencia; no franjas de edad ni ciudades.",
      gender: shares([
        ["Hombres", 0.52],
        ["Mujeres", 0.47],
        ["Otro / sin dato", 0.01],
      ]),
      age: [],
      countries: shares([
        ["España", 0.71],
        ["México", 0.07],
        ["Argentina", 0.05],
        ["Colombia", 0.04],
        ["Chile", 0.03],
        ["Resto", 0.1],
      ]),
      cities: [],
      spainShare: 0.71,
    },
    youtube: {
      platform: "youtube",
      available: true,
      source: "YouTube Analytics API (viewerPercentage)",
      gender: shares([
        ["Hombres", 0.61],
        ["Mujeres", 0.38],
        ["Otro / sin dato", 0.01],
      ]),
      age: shares([
        ["18-24", 0.12],
        ["25-34", 0.36],
        ["35-44", 0.27],
        ["45-54", 0.15],
        ["55+", 0.1],
      ]),
      countries: shares([
        ["España", 0.74],
        ["México", 0.06],
        ["Argentina", 0.04],
        ["Colombia", 0.03],
        ["Estados Unidos", 0.03],
        ["Resto", 0.1],
      ]),
      cities: shares([
        ["Madrid", 0.15],
        ["Barcelona", 0.08],
        ["Valencia", 0.05],
        ["Sevilla", 0.04],
        ["Bilbao", 0.03],
        ["Resto", 0.65],
      ]),
      spainShare: 0.74,
    },
    facebook: {
      platform: "facebook",
      available: false,
      reason:
        "Las métricas demográficas de Facebook están obsoletas en la API; solo pueden exportarse manualmente desde Page Insights.",
      source: "Facebook Page Insights",
      gender: [],
      age: [],
      countries: [],
      cities: [],
      spainShare: null,
    },
    spotify: {
      platform: "spotify",
      available: true,
      source: "Spotify for Creators (importación CSV)",
      reason:
        "Las cifras demográficas de Spotify solo están disponibles en su panel; se importan manualmente.",
      gender: shares([
        ["Hombres", 0.58],
        ["Mujeres", 0.41],
        ["Otro / sin dato", 0.01],
      ]),
      age: shares([
        ["18-24", 0.15],
        ["25-34", 0.39],
        ["35-44", 0.25],
        ["45-54", 0.14],
        ["55+", 0.07],
      ]),
      countries: shares([
        ["España", 0.81],
        ["México", 0.05],
        ["Argentina", 0.04],
        ["Colombia", 0.03],
        ["Estados Unidos", 0.02],
        ["Resto", 0.05],
      ]),
      cities: shares([
        ["Madrid", 0.16],
        ["Barcelona", 0.1],
        ["Valencia", 0.06],
        ["Sevilla", 0.04],
        ["Málaga", 0.03],
        ["Resto", 0.61],
      ]),
      spainShare: 0.81,
    },
  };
  // The demo source has no date, window or population metadata: keep them
  // null instead of inventing values.
  for (const platform of PLATFORM_IDS) {
    result[platform] = {
      ...result[platform],
      updatedAt: null,
      window: null,
      population: null,
      populationLabel: null,
    };
  }
  return result;
}

// ---------------------------------------------------------------------------
// Reach and period extras
// ---------------------------------------------------------------------------

/**
 * Synthetic unique reach: sublinear in the number of days because the same
 * people are reached again, never a sum of daily values.
 */
function reachFor(
  platform: PlatformId,
  from: IsoDate,
  to: IsoDate,
): number | null {
  const days = diffDays(from, to);
  if (days <= 0) return null;
  const config = CONFIG[platform];
  if (platform === "instagram") {
    const factor = 0.42;
    return Math.round(
      (config.dailyViews * days * factor) / (1 + days / 220),
    );
  }
  if (platform === "facebook") {
    const factor = 0.62;
    return Math.round(
      (config.dailyViews * days * factor) / (1 + days / 300),
    );
  }
  return null;
}

function buildExtras(
  platform: PlatformId,
  series: PlatformSeries,
  reachFn: (from: IsoDate, to: IsoDate) => number | null,
): (from: IsoDate, to: IsoDate) => Record<string, number | null> {
  return (from, to): Record<string, number | null> => {
    const days = diffDays(from, to);
    const agg = aggregateWindow(series.days, { from, to, days });
    const views = agg.views ?? 0;
    const followers = agg.followersEnd ?? 0;
    const monthRatio = days / 30;

    switch (platform) {
      case "instagram": {
        const likes = Math.round(views * 0.031);
        const comments = Math.round(views * 0.0012);
        const shares = Math.round(views * 0.0009);
        const saves = Math.round(views * 0.0021);
        const interactions = likes + comments + shares + saves;
        const reach = reachFn(from, to);
        const storiesImpressions = Math.round(followers * 0.35 * monthRatio);
        return {
          interactions,
          likes,
          comments,
          shares,
          saves,
          profileVisits: Math.round(followers * 0.14 * monthRatio),
          engagementRate: reach ? (interactions / reach) * 100 : null,
          reelsViews: Math.round(views * 0.62),
          reelsAvgWatchTime: 14.2,
          storiesImpressions,
          storiesReach: Math.round(storiesImpressions * 0.72),
          storiesReplies: Math.round(storiesImpressions * 0.004),
        };
      }
      case "tiktok": {
        const likes = Math.round(views * 0.058);
        const comments = Math.round(views * 0.0018);
        const shares = Math.round(views * 0.0026);
        return {
          likes,
          comments,
          shares,
          profileVisits: Math.round(followers * 0.09 * monthRatio),
          avgWatchTime: 9.4,
          completionRate: 28.6,
          engagementRate: views
            ? ((likes + comments + shares) / views) * 100
            : null,
        };
      }
      case "youtube": {
        const shortsViews = Math.round(views * 0.34);
        const longViews = Math.round(views - shortsViews);
        const shortsWatchHours = (shortsViews * 32) / 3600;
        const longWatchHours = (longViews * 195) / 3600;
        const watchHours = shortsWatchHours + longWatchHours;
        return {
          watchHours,
          avgViewDuration: views ? (watchHours * 3600) / views : null,
          impressions: Math.round(views / 0.043),
          thumbnailCtr: 4.3,
          audienceRetention: 34.6,
          likes: Math.round(views * 0.032),
          comments: Math.round(views * 0.0021),
          shortsViews,
          longViews,
          shortsWatchHours,
          longWatchHours,
        };
      }
      case "facebook": {
        const reactions = Math.round(views * 0.021);
        const comments = Math.round(views * 0.0015);
        const shares = Math.round(views * 0.0008);
        return {
          reactions,
          comments,
          shares,
          interactions: reactions + comments + shares,
          reelsViews: Math.round(views * 0.48),
        };
      }
      case "spotify": {
        const plays = agg.views ?? 0;
        const listeners = Math.round(plays * 0.42);
        const prevTo = addDays(from, -1);
        const prevFrom = addDays(prevTo, -(days - 1));
        const prevAgg = aggregateWindow(series.days, {
          from: prevFrom,
          to: prevTo,
          days,
        });
        const prevListeners = Math.round((prevAgg.views ?? 0) * 0.42);
        return {
          listeners,
          consumptionHours: (plays * 28) / 3600,
          retention: 71.4,
          audienceTrend: pctChange(listeners, prevListeners),
        };
      }
    }
  };
}

// ---------------------------------------------------------------------------
// Dataset
// ---------------------------------------------------------------------------

export function buildDemoDataset(today: IsoDate): AnalyticsDataset {
  const series = {} as Record<PlatformId, PlatformSeries>;
  for (const platform of PLATFORM_IDS) {
    series[platform] = buildSeries(CONFIG[platform], today);
  }

  const reach = {} as AnalyticsDataset["reach"];
  const extras = {} as AnalyticsDataset["extras"];
  const status = {} as Record<PlatformId, PlatformStatus>;
  for (const platform of PLATFORM_IDS) {
    const fn = (from: IsoDate, to: IsoDate) => reachFor(platform, from, to);
    reach[platform] = fn;
    extras[platform] = buildExtras(platform, series[platform], fn);
    status[platform] = {
      platform,
      state: "ok",
      lastUpdated: `${today}T05:30:00.000Z`,
      source: platform === "spotify" ? "manual" : "api",
      message:
        platform === "spotify"
          ? "Datos de ejemplo importados como CSV."
          : "Datos de ejemplo.",
    };
  }

  return {
    isDemo: true,
    today,
    series,
    posts: buildPosts(today),
    demographics: buildDemographics(),
    reach,
    extras,
    status,
    updatedAt: `${today}T05:30:00.000Z`,
  };
}

/** Dataset used when no integration is connected: everything is absent. */
export function buildEmptyDataset(today: IsoDate): AnalyticsDataset {
  const series = {} as Record<PlatformId, PlatformSeries>;
  const reach = {} as AnalyticsDataset["reach"];
  const extras = {} as AnalyticsDataset["extras"];
  const demographics = {} as Record<PlatformId, PlatformDemographics>;
  const status = {} as Record<PlatformId, PlatformStatus>;

  for (const platform of PLATFORM_IDS) {
    series[platform] = { platform, days: [] };
    reach[platform] = () => null;
    extras[platform] = () => ({});
    demographics[platform] = {
      platform,
      available: false,
      reason: "Sin integración conectada todavía.",
      source: "—",
      gender: [],
      age: [],
      countries: [],
      cities: [],
      spainShare: null,
      updatedAt: null,
      window: null,
      population: null,
      populationLabel: null,
    };
    status[platform] = {
      platform,
      state: "not-connected",
      lastUpdated: null,
      source: "none",
      message: "Integración pendiente de conectar.",
    };
  }

  return {
    isDemo: false,
    today,
    series,
    posts: [],
    demographics,
    reach,
    extras,
    status,
    updatedAt: null,
  };
}
