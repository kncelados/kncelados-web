import type { MetricFormat, PlatformId } from "./types";

/**
 * Availability of every metric per platform, with the calculation note shown in
 * the UI tooltip. `unavailable` means the official integration cannot provide
 * the figure: the dashboard renders "—" plus the reason, never 0.
 *
 * Sources: docs/research/analytics-integraciones.md (official docs audit).
 */
export type AvailabilityState = "api" | "partial" | "manual" | "unavailable";

export type DerivedSource =
  | "followers"
  | "newFollowers"
  | "growthPct"
  | "views"
  | "reach"
  | "posts";

export interface PlatformMetricSpec {
  id: string;
  label: string;
  format: MetricFormat;
  /** How the figure is obtained; shown in the tooltip next to the value. */
  note: string;
  /** Section inside the platform detail view. Omitted means headline KPI. */
  group?: string;
  /** When the metric comes from the daily series instead of `extras`. */
  derived?: DerivedSource;
  state: AvailabilityState;
  /** Reason shown when the source cannot provide the metric. */
  unavailableReason?: string;
}

export const INSTAGRAM_METRICS: PlatformMetricSpec[] = [
  {
    id: "followers",
    label: "Seguidores",
    format: "integer",
    derived: "followers",
    state: "api",
    note: "Seguidores al cierre del periodo (Instagram Graph API, active_follower_count diario; disponible en la API desde el 7 de julio de 2026).",
    unavailableReason:
      "La API solo devuelve el total diario de seguidores (active_follower_count) para cuentas con 100 seguidores o más y desde el 7 de julio de 2026.",
  },
  {
    id: "growthPct",
    label: "Crecimiento",
    format: "percentPoints",
    derived: "growthPct",
    state: "api",
    note: "Variación porcentual de seguidores frente al cierre del periodo anterior.",
  },
  {
    id: "views",
    label: "Visualizaciones",
    format: "integer",
    derived: "views",
    state: "api",
    note: "Visualizaciones de contenido del periodo (métrica views; Instagram la sirve como total del periodo, no como serie diaria).",
  },
  {
    id: "reach",
    label: "Cuentas alcanzadas",
    format: "integer",
    derived: "reach",
    state: "api",
    note: "Cuentas únicas estimadas alcanzadas en el periodo (métrica reach). No es la suma del alcance diario.",
  },
  {
    id: "interactions",
    label: "Interacciones",
    format: "integer",
    state: "api",
    note: "Me gusta + comentarios + compartidos + guardados del periodo (total_interactions).",
  },
  {
    id: "likes",
    label: "Me gusta",
    format: "integer",
    state: "api",
    note: "Me gusta del periodo (métrica likes).",
  },
  {
    id: "comments",
    label: "Comentarios",
    format: "integer",
    state: "api",
    note: "Comentarios del periodo (métrica comments).",
  },
  {
    id: "shares",
    label: "Compartidos",
    format: "integer",
    state: "api",
    note: "Compartidos del periodo (métrica shares).",
  },
  {
    id: "saves",
    label: "Guardados",
    format: "integer",
    state: "api",
    note: "Guardados del periodo (métrica saved).",
  },
  {
    id: "profileVisits",
    label: "Visitas al perfil",
    format: "integer",
    state: "api",
    note: "Vistas del perfil de Instagram en el periodo (métrica profile_views).",
  },
  {
    id: "engagementRate",
    label: "Engagement",
    format: "percent",
    group: "Engagement",
    state: "api",
    note: "Interacciones divididas entre cuentas alcanzadas, en porcentaje. Cálculo propio sobre datos de la API.",
  },
  {
    id: "reelsViews",
    label: "Reproducciones de Reels",
    format: "integer",
    group: "Rendimiento de Reels",
    state: "api",
    note: "Reproducciones de los Reels publicados en el periodo (insights por contenido).",
  },
  {
    id: "reelsAvgWatchTime",
    label: "Tiempo medio de visualización en Reels",
    format: "seconds",
    group: "Rendimiento de Reels",
    state: "api",
    note: "Tiempo medio de visualización de los Reels del periodo (ig_reels_avg_watch_time).",
  },
  {
    id: "storiesImpressions",
    label: "Visualizaciones de Stories",
    format: "integer",
    group: "Rendimiento de Stories",
    state: "partial",
    note: "Visualizaciones de las Stories publicadas en el periodo (métrica views por Story; la métrica impressions está retirada en Instagram).",
    unavailableReason:
      "La API solo conserva las Stories 24 h y las impresiones están retiradas; el histórico depende de nuestras capturas diarias.",
  },
  {
    id: "storiesReach",
    label: "Cuentas alcanzadas en Stories",
    format: "integer",
    group: "Rendimiento de Stories",
    state: "partial",
    note: "Cuentas únicas alcanzadas por las Stories del periodo.",
    unavailableReason:
      "La API solo conserva las Stories 24 h; el histórico depende de nuestras capturas diarias.",
  },
  {
    id: "storiesReplies",
    label: "Respuestas a Stories",
    format: "integer",
    group: "Rendimiento de Stories",
    state: "partial",
    note: "Respuestas recibidas en las Stories del periodo.",
    unavailableReason:
      "La API solo conserva las Stories 24 h; el histórico depende de nuestras capturas diarias.",
  },
];

export const TIKTOK_METRICS: PlatformMetricSpec[] = [
  {
    id: "followers",
    label: "Seguidores",
    format: "integer",
    derived: "followers",
    state: "partial",
    note: "Seguidores al cierre del periodo, a partir de la serie diaria (Business Accounts API: followers_count diario; la Display API solo devuelve el total actual).",
    unavailableReason:
      "La Display API solo devuelve el total actual de seguidores; la serie diaria requiere la Business Accounts API o nuestras capturas.",
  },
  {
    id: "growthPct",
    label: "Crecimiento",
    format: "percentPoints",
    derived: "growthPct",
    state: "partial",
    note: "Variación porcentual de seguidores frente al cierre del periodo anterior; el dato diario de altas y bajas procede de la Business Accounts API.",
  },
  {
    id: "views",
    label: "Visualizaciones",
    format: "integer",
    derived: "views",
    state: "partial",
    note: "Visualizaciones de los vídeos publicados en el periodo (video_views diario de la Business Accounts API o acumulados por vídeo).",
    unavailableReason:
      "La Display API solo devuelve el acumulado por vídeo; el dato diario requiere la Business Accounts API o nuestras capturas.",
  },
  {
    id: "profileVisits",
    label: "Visitas al perfil",
    format: "integer",
    state: "partial",
    note: "Visitas al perfil de TikTok en el periodo (profile_views diario de la Business Accounts API).",
    unavailableReason:
      "La Display API de TikTok no expone visitas al perfil; requiere cuenta TikTok for Business con acceso a la Business Accounts API.",
  },
  {
    id: "likes",
    label: "Me gusta",
    format: "integer",
    state: "partial",
    note: "Me gusta de los vídeos del periodo (Business Accounts API o acumulados por vídeo de la Display API).",
  },
  {
    id: "comments",
    label: "Comentarios",
    format: "integer",
    state: "partial",
    note: "Comentarios de los vídeos del periodo (Business Accounts API o acumulados por vídeo de la Display API).",
  },
  {
    id: "shares",
    label: "Compartidos",
    format: "integer",
    state: "partial",
    note: "Compartidos de los vídeos del periodo (Business Accounts API o acumulados por vídeo de la Display API).",
  },
  {
    id: "avgWatchTime",
    label: "Tiempo medio de visualización",
    format: "seconds",
    state: "partial",
    note: "Tiempo medio de visualización por vídeo (average_time_watched de la Business Accounts API).",
    unavailableReason:
      "Solo disponible en la Business Accounts API de TikTok (cuenta TikTok for Business y formulario de acceso).",
  },
  {
    id: "completionRate",
    label: "Porcentaje de finalización",
    format: "percent",
    state: "partial",
    note: "Porcentaje medio del vídeo visualizado (full_video_watched_rate de la Business Accounts API).",
    unavailableReason:
      "Solo disponible en la Business Accounts API de TikTok (cuenta TikTok for Business y formulario de acceso).",
  },
  {
    id: "engagementRate",
    label: "Engagement",
    format: "percent",
    group: "Engagement",
    state: "partial",
    note: "Me gusta + comentarios + compartidos dividido entre visualizaciones. Cálculo propio.",
  },
];

export const YOUTUBE_METRICS: PlatformMetricSpec[] = [
  {
    id: "subscribers",
    label: "Suscriptores",
    format: "integer",
    derived: "followers",
    state: "api",
    note: "Suscriptores del canal al cierre del periodo (YouTube Data API v3, subscriberCount).",
  },
  {
    id: "newSubscribers",
    label: "Nuevos suscriptores",
    format: "integer",
    derived: "newFollowers",
    state: "api",
    note: "Suscriptores ganados menos perdidos en el periodo (YouTube Analytics API: subscribersGained − subscribersLost).",
  },
  {
    id: "views",
    label: "Visualizaciones",
    format: "integer",
    derived: "views",
    state: "api",
    note: "Visualizaciones del periodo (YouTube Analytics API, métrica views).",
  },
  {
    id: "watchHours",
    label: "Horas de reproducción",
    format: "hours",
    state: "api",
    note: "Minutos estimados de reproducción divididos entre 60 (estimatedMinutesWatched).",
  },
  {
    id: "avgViewDuration",
    label: "Duración media de visualización",
    format: "seconds",
    state: "api",
    note: "Duración media por visualización en el periodo (averageViewDuration).",
  },
  {
    id: "impressions",
    label: "Impresiones",
    format: "integer",
    state: "unavailable",
    note: "Impresiones de miniaturas (video_thumbnail_impressions): solo existen en el informe masivo de la YouTube Reporting API (channel_reach_combined_a1, job programado pendiente). La Analytics API rechaza la métrica impressions (400 Unknown identifier). Una impresión no equivale a una persona alcanzada.",
    unavailableReason:
      "Pendiente del job de informes masivos de la YouTube Reporting API (impresiones: pendiente (informes masivos)).",
  },
  {
    id: "thumbnailCtr",
    label: "CTR de miniaturas",
    format: "percentPoints",
    state: "unavailable",
    note: "Clics en miniaturas divididos entre impresiones (video_thumbnail_impressions_ctr del informe masivo channel_reach_combined_a1 de la YouTube Reporting API, job programado pendiente). La Analytics API rechaza impressionsCtr (400 Unknown identifier).",
    unavailableReason:
      "Pendiente del job de informes masivos de la YouTube Reporting API (CTR: pendiente (informes masivos)).",
  },
  {
    id: "audienceRetention",
    label: "Retención de audiencia",
    format: "percentPoints",
    state: "api",
    note: "Porcentaje medio del vídeo visto (averageViewPercentage). La curva de retención por vídeo no se agrega.",
  },
  {
    id: "likes",
    label: "Me gusta",
    format: "integer",
    state: "api",
    note: "Me gusta añadidos en el periodo (métrica likes).",
  },
  {
    id: "comments",
    label: "Comentarios",
    format: "integer",
    state: "api",
    note: "Comentarios añadidos en el periodo (métrica comments).",
  },
  {
    id: "shortsViews",
    label: "Visualizaciones de Shorts",
    format: "integer",
    group: "Shorts frente a episodios completos",
    state: "api",
    note: "Visualizaciones de Shorts (dimensión creatorContentType = shorts; la forma con filters se rechaza con 400).",
  },
  {
    id: "longViews",
    label: "Visualizaciones de episodios completos",
    format: "integer",
    group: "Shorts frente a episodios completos",
    state: "api",
    note: "Visualizaciones de vídeos de formato largo (dimensión creatorContentType = videoOnDemand, junto con cualquier otro tipo que no sea shorts).",
  },
  {
    id: "shortsWatchHours",
    label: "Horas de reproducción en Shorts",
    format: "hours",
    group: "Shorts frente a episodios completos",
    state: "api",
    note: "Minutos estimados de reproducción de Shorts (creatorContentType = shorts) divididos entre 60.",
  },
  {
    id: "longWatchHours",
    label: "Horas de reproducción en episodios completos",
    format: "hours",
    group: "Shorts frente a episodios completos",
    state: "api",
    note: "Minutos estimados de reproducción de vídeos largos (creatorContentType distinto de shorts) divididos entre 60.",
  },
];

export const FACEBOOK_METRICS: PlatformMetricSpec[] = [
  {
    id: "followers",
    label: "Seguidores",
    format: "integer",
    derived: "followers",
    state: "api",
    note: "Seguidores de la página al cierre del periodo (Graph API, page_follows).",
  },
  {
    id: "growthPct",
    label: "Crecimiento",
    format: "percentPoints",
    derived: "growthPct",
    state: "api",
    note: "Variación porcentual de seguidores frente al cierre del periodo anterior (page_daily_follows y bajas diarias).",
  },
  {
    id: "reach",
    label: "Alcance",
    format: "integer",
    derived: "reach",
    state: "partial",
    note: "Personas únicas alcanzadas por el contenido en el periodo (page_total_media_view_unique). Las métricas clásicas de alcance (page_impressions_unique) están obsoletas en la API.",
  },
  {
    id: "views",
    label: "Visualizaciones",
    format: "integer",
    derived: "views",
    state: "api",
    note: "Visualizaciones de contenido del periodo (page_media_view).",
  },
  {
    id: "interactions",
    label: "Interacciones",
    format: "integer",
    state: "api",
    note: "Reacciones + comentarios + compartidos del periodo (page_post_engagements).",
  },
  {
    id: "reactions",
    label: "Reacciones",
    format: "integer",
    state: "api",
    note: "Reacciones a publicaciones del periodo (page_actions_post_reactions_total).",
  },
  {
    id: "comments",
    label: "Comentarios",
    format: "integer",
    state: "api",
    note: "Comentarios en publicaciones del periodo.",
  },
  {
    id: "shares",
    label: "Compartidos",
    format: "integer",
    state: "api",
    note: "Compartidos de publicaciones del periodo.",
  },
  {
    id: "reelsViews",
    label: "Reproducciones de Reels",
    format: "integer",
    group: "Rendimiento de Reels",
    state: "api",
    note: "Reproducciones de Reels de la página en el periodo (page_video_views).",
  },
];

export const SPOTIFY_METRICS: PlatformMetricSpec[] = [
  {
    id: "followers",
    label: "Seguidores",
    format: "integer",
    derived: "followers",
    state: "manual",
    note: "Seguidores del podcast al cierre del periodo, acumulados a partir de las importaciones CSV de Spotify for Creators (que informa de altas del periodo, no del total).",
  },
  {
    id: "listeners",
    label: "Oyentes",
    format: "integer",
    state: "manual",
    note: "Oyentes únicos estimados del periodo (audiencia de Spotify for Creators). No es una audiencia deduplicada entre periodos.",
  },
  {
    id: "plays",
    label: "Reproducciones",
    format: "integer",
    derived: "views",
    state: "manual",
    note: "Reproducciones de audio de más de 30 s del periodo (Spotify for Creators). No son visualizaciones de vídeo.",
  },
  {
    id: "consumptionHours",
    label: "Horas de consumo",
    format: "hours",
    state: "manual",
    note: "Horas escuchadas del periodo (consumption time de Spotify for Creators).",
  },
  {
    id: "retention",
    label: "Retención",
    format: "percentPoints",
    group: "Retención y evolución de audiencia",
    state: "manual",
    note: "Porcentaje medio del episodio escuchado (retención de Spotify for Creators). No hay curva por episodio accesible por API.",
  },
  {
    id: "audienceTrend",
    label: "Evolución de audiencia",
    format: "percentPoints",
    group: "Retención y evolución de audiencia",
    state: "manual",
    note: "Variación porcentual de oyentes frente al periodo anterior.",
  },
];

export const PLATFORM_METRICS: Record<PlatformId, PlatformMetricSpec[]> = {
  instagram: INSTAGRAM_METRICS,
  tiktok: TIKTOK_METRICS,
  youtube: YOUTUBE_METRICS,
  facebook: FACEBOOK_METRICS,
  spotify: SPOTIFY_METRICS,
};

export function findMetricSpec(
  platform: PlatformId,
  id: string,
): PlatformMetricSpec | undefined {
  return PLATFORM_METRICS[platform].find((m) => m.id === id);
}

/**
 * Status note for the YouTube collector: the Analytics API rejects
 * `dimensions=country` with 400 "The query is not supported", so country
 * demographics (and therefore the Spanish-audience share) are unavailable and
 * are never invented.
 */
export const YOUTUBE_DEMOGRAPHICS_NOTE =
  "demografía por país: no disponible (YouTube Analytics rechaza dimensions=country: «The query is not supported»).";

/** Tooltip text for table cells where the platform does not expose reach. */
export const REACH_UNAVAILABLE: Partial<Record<PlatformId, string>> = {
  tiktok:
    "La API de TikTok solo expone alcance por vídeo (Business Accounts API); no se agrega para no duplicar usuarios.",
  youtube:
    "YouTube Analytics no expone alcance único de personas; las impresiones no equivalen a personas alcanzadas.",
  spotify:
    "Spotify no expone alcance de cuentas; publica oyentes únicos, que no son lo mismo.",
};

export const UNAVAILABLE_GENERIC = "No disponible mediante la API oficial.";
