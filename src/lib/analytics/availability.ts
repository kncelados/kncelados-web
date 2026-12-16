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
    note: "Seguidores de la instantánea de hoy (follower_count de user/info de la Business Accounts API); la API no expone serie histórica diaria en esta colecta y los días anteriores quedan null.",
    unavailableReason:
      "Solo hay instantánea del total actual de seguidores; no hay serie histórica diaria de seguidores.",
  },
  {
    id: "growthPct",
    label: "Crecimiento",
    format: "percentPoints",
    derived: "growthPct",
    state: "partial",
    note: "Variación porcentual de seguidores frente al cierre del periodo anterior; requiere una serie histórica diaria de seguidores, no disponible en esta colecta.",
    unavailableReason:
      "Sin serie histórica diaria de seguidores; el crecimiento queda sin calcular y se muestra —.",
  },
  {
    id: "views",
    label: "Visualizaciones",
    format: "integer",
    derived: "views",
    state: "partial",
    note: "Visualizaciones de los vídeos publicados en el periodo (suma de view_count por vídeo de la Business Accounts API; la serie diaria no está disponible y queda null).",
    unavailableReason:
      "La API no expone serie diaria de visualizaciones; el dato de periodo procede de los acumulados por vídeo y la serie diaria queda null.",
  },
  {
    id: "profileVisits",
    label: "Visitas al perfil",
    format: "integer",
    state: "partial",
    note: "Visitas al perfil de TikTok en el periodo (profile_views de la Business Accounts API; endpoint de insights no implementado en esta colecta).",
    unavailableReason:
      "No expuesto por user/info ni video/list; requiere el endpoint de insights de la Business Accounts API.",
  },
  {
    id: "likes",
    label: "Me gusta",
    format: "integer",
    state: "partial",
    note: "Me gusta de los vídeos publicados en el periodo (suma de like_count por vídeo de la Business Accounts API).",
  },
  {
    id: "comments",
    label: "Comentarios",
    format: "integer",
    state: "partial",
    note: "Comentarios de los vídeos publicados en el periodo (suma de comment_count por vídeo de la Business Accounts API).",
  },
  {
    id: "shares",
    label: "Compartidos",
    format: "integer",
    state: "partial",
    note: "Compartidos de los vídeos publicados en el periodo (suma de share_count por vídeo de la Business Accounts API).",
  },
  {
    id: "avgWatchTime",
    label: "Tiempo medio de visualización",
    format: "seconds",
    state: "partial",
    note: "Tiempo medio de visualización por vídeo (average_time_watched de la Business Accounts API; endpoint de insights no implementado en esta colecta).",
    unavailableReason:
      "Solo disponible en los endpoints de insights por vídeo de la Business Accounts API, no consultados en esta colecta.",
  },
  {
    id: "completionRate",
    label: "Porcentaje de finalización",
    format: "percent",
    state: "partial",
    note: "Porcentaje medio del vídeo visualizado (full_video_watched_rate de la Business Accounts API; endpoint de insights no implementado en esta colecta).",
    unavailableReason:
      "Solo disponible en los endpoints de insights por vídeo de la Business Accounts API, no consultados en esta colecta.",
  },
  {
    id: "engagementRate",
    label: "Engagement",
    format: "percent",
    group: "Engagement",
    state: "partial",
    note: "Me gusta + comentarios + compartidos dividido entre visualizaciones (suma de los acumulados por vídeo publicados en el periodo). Cálculo propio.",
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
    note: "Total acumulado diario de seguidores exportado por Spotify for Creators (CSV de Engagement; en días sin dato se arrastra el último total conocido).",
  },
  {
    id: "listeners",
    label: "Oyentes",
    format: "integer",
    state: "manual",
    note: "Media de audiencia diaria única del periodo (Spotify for Creators); los únicos diarios no se suman entre días.",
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
    note: "Suma de las horas de consumo diarias del CSV de Spotify for Creators.",
  },
  {
    id: "retention",
    label: "Retención",
    format: "percentPoints",
    group: "Retención y evolución de audiencia",
    state: "manual",
    note: "Media de la retención semanal exportada en el CSV de Spotify for Creators (no hay curva por episodio).",
  },
  {
    id: "audienceTrend",
    label: "Evolución de audiencia",
    format: "percentPoints",
    group: "Retención y evolución de audiencia",
    state: "manual",
    note: "Variación porcentual de la media de audiencia diaria frente al periodo anterior.",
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
