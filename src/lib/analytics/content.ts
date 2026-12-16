/**
 * Pure builders for the Contenido section (clips and episodes).
 *
 * Everything here is derived from `PostRecord[]`; nothing is fetched and
 * nothing is invented. When the source does not provide a metric it stays
 * `null` (the UI shows an em dash or omits it).
 */
import {
  PLATFORMS,
  type IsoDate,
  type PlatformFilter,
  type PlatformId,
  type PostRecord,
  type PostType,
} from "./types";

/** Formats considered clips (episodes and long videos are never clips). */
export type ClipFormat = "reel" | "short";

const CLIP_FORMATS: readonly ClipFormat[] = ["reel", "short"];

/**
 * Honest label for the only views figure the current dataset stores:
 * accumulated views. There is no per-post "first N days" snapshot yet.
 */
export const ACCUMULATED_VIEWS_LABEL = "Vistas acumuladas";

function isClipFormat(type: PostType): type is ClipFormat {
  return type === "reel" || type === "short";
}

interface MaybeWindowedPost extends PostRecord {
  /** Future optional field: days since publication of the views snapshot. */
  viewsWindowDays?: number | null;
}

/**
 * Label for the clips metric. Today `PostRecord` only stores accumulated
 * views, so this always returns "Vistas acumuladas". If a future source adds
 * a comparable `viewsWindowDays` window to every clip of the sample, the label
 * switches to that window instead of pretending a 7-day window exists now.
 */
export function clipMetricLabel(clips: readonly PostRecord[]): string {
  if (clips.length === 0) return ACCUMULATED_VIEWS_LABEL;
  const windows = clips.map(
    (clip) => (clip as MaybeWindowedPost).viewsWindowDays,
  );
  if (
    windows.every(
      (value): value is number =>
        typeof value === "number" && Number.isInteger(value) && value > 0,
    )
  ) {
    const unique = new Set(windows);
    if (unique.size === 1) {
      return `Vistas primeros ${windows[0]} días`;
    }
  }
  return ACCUMULATED_VIEWS_LABEL;
}

/** Median of the finite numbers; `null` for an empty sample. */
export function median(values: readonly number[]): number | null {
  const sorted = values
    .filter((value) => Number.isFinite(value))
    .slice()
    .sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

export interface ClipStatView {
  platform: PlatformId;
  format: ClipFormat;
  /** Median of the accumulated views of the sample (null when no views). */
  medianViews: number | null;
  /** Sample size: clips of this platform+format. */
  n: number;
  /** Honest metric label ("Vistas acumuladas" today). */
  metricLabel: string;
}

export interface ClipItemView {
  id: string;
  platform: PlatformId;
  type: ClipFormat;
  title: string;
  date: IsoDate;
  thumbnail: string | null;
  url: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  engagementRate: number | null;
}

export interface ClipsView {
  platformFilter: PlatformFilter;
  /** Label for the `views` figures in this view. */
  metricLabel: string;
  /** Per platform+format median and sample size (only non-empty groups). */
  stats: ClipStatView[];
  /** Up to 3 clips with views, ordered by views descending. */
  featured: ClipItemView[];
  /** Remaining clips ordered by views descending (nulls last). */
  rest: ClipItemView[];
  total: number;
}

function toClipItem(post: PostRecord, type: ClipFormat): ClipItemView {
  return {
    id: post.id,
    platform: post.platform,
    type,
    title: post.title,
    date: post.date,
    thumbnail: post.thumbnail,
    url: post.url,
    views: post.views,
    likes: post.likes,
    comments: post.comments,
    shares: post.shares,
    engagementRate: post.engagementRate,
  };
}

function compareClips(a: ClipItemView, b: ClipItemView): number {
  const aViews = a.views;
  const bViews = b.views;
  if (aViews !== bViews) {
    if (aViews === null) return 1;
    if (bViews === null) return -1;
    return bViews - aViews;
  }
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Builds the Clips view (reels and shorts only, never episodes). */
export function buildClipsView(
  posts: readonly PostRecord[],
  platformFilter: PlatformFilter = "all",
): ClipsView {
  const activePlatforms =
    platformFilter === "all"
      ? null
      : new Set<PlatformId>([platformFilter]);

  const relevantPosts = posts
    .filter((post) => isClipFormat(post.type))
    .filter((post) => !activePlatforms || activePlatforms.has(post.platform));
  const clips = relevantPosts
    .map((post) => toClipItem(post, post.type as ClipFormat))
    .sort(compareClips);

  const metricLabel = clipMetricLabel(relevantPosts);

  const stats: ClipStatView[] = [];
  for (const platform of PLATFORMS) {
    for (const format of CLIP_FORMATS) {
      const groupPosts = relevantPosts.filter(
        (post) => post.platform === platform.id && post.type === format,
      );
      const group = clips.filter(
        (clip) => clip.platform === platform.id && clip.type === format,
      );
      if (group.length === 0) continue;
      const views = group
        .map((clip) => clip.views)
        .filter((value): value is number => value !== null && Number.isFinite(value));
      stats.push({
        platform: platform.id,
        format,
        medianViews: median(views),
        n: group.length,
        metricLabel: clipMetricLabel(groupPosts),
      });
    }
  }

  const ranked = clips.filter(
    (clip) => clip.views !== null && Number.isFinite(clip.views),
  );
  const featured = ranked.slice(0, 3);
  const featuredIds = new Set(featured.map((clip) => clip.id));
  const rest = clips.filter((clip) => !featuredIds.has(clip.id));

  return {
    platformFilter,
    metricLabel,
    stats,
    featured,
    rest,
    total: clips.length,
  };
}

/* --------------------------------------------------------------------------
   Episodes
   -------------------------------------------------------------------------- */

export interface EpisodeItemView {
  id: string;
  platform: PlatformId;
  type: "episode";
  title: string;
  date: IsoDate;
  thumbnail: string | null;
  url: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  engagementRate: number | null;
  /** Normalised chapter key (`"2x25"`), or null when the title has none. */
  chapterKey: string | null;
}

export interface EpisodePairView {
  chapterKey: string;
  youtube: EpisodeItemView;
  spotify: EpisodeItemView;
}

export interface EpisodePairingState {
  /** True when at least one reliable chapter pair exists. */
  possible: boolean;
  /** True when every episode on both sides is in a reliable pair. */
  complete: boolean;
  pairedCount: number;
  unpairedYoutubeCount: number;
  unpairedSpotifyCount: number;
  /** Why pairing is not possible (null when `possible` is true). */
  reason: string | null;
}

export interface EpisodesView {
  platformFilter: PlatformFilter;
  youtube: EpisodeItemView[];
  spotify: EpisodeItemView[];
  pairs: EpisodePairView[];
  unpairedYoutube: EpisodeItemView[];
  unpairedSpotify: EpisodeItemView[];
  /** Shortcut of `pairing.possible` for layout decisions. */
  pairingPossible: boolean;
  pairing: EpisodePairingState;
}

function canonicalChapter(season: number, episode: number): string {
  return `${season}x${episode}`;
}

/**
 * Extracts a normalised chapter key from a title.
 * Supports `2x25`-style (season x episode) and `T1E05`/`T01E05`-style titles.
 * Returns null when no chapter number is recognisable.
 */
export function parseChapterKey(title: string): string | null {
  if (typeof title !== "string" || title.length === 0) return null;
  const xMatch = title.match(/(?:^|[^\d])(\d{1,2})\s*[xX]\s*(\d{1,3})(?!\d)/);
  if (xMatch) {
    return canonicalChapter(Number(xMatch[1]), Number(xMatch[2]));
  }
  const tMatch = title.match(/\bT\s*(\d{1,2})\s*E\s*(\d{1,3})\b/i);
  if (tMatch) {
    return canonicalChapter(Number(tMatch[1]), Number(tMatch[2]));
  }
  return null;
}

function toEpisodeItem(post: PostRecord): EpisodeItemView {
  return {
    id: post.id,
    platform: post.platform,
    type: "episode",
    title: post.title,
    date: post.date,
    thumbnail: post.thumbnail,
    url: post.url,
    views: post.views,
    likes: post.likes,
    comments: post.comments,
    shares: post.shares,
    engagementRate: post.engagementRate,
    chapterKey: parseChapterKey(post.title),
  };
}

function compareEpisodes(a: EpisodeItemView, b: EpisodeItemView): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function pairingUnavailableReason(
  platformFilter: PlatformFilter,
  youtube: readonly EpisodeItemView[],
  spotify: readonly EpisodeItemView[],
): string {
  if (youtube.length === 0 && spotify.length === 0) {
    if (platformFilter !== "all" && platformFilter !== "youtube" && platformFilter !== "spotify") {
      return "El filtro de plataforma no incluye YouTube ni Spotify.";
    }
    return "No hay episodios de YouTube ni de Spotify en el periodo.";
  }
  if (platformFilter === "youtube" || youtube.length === 0) {
    return "No hay episodios de YouTube para emparejar.";
  }
  if (platformFilter === "spotify" || spotify.length === 0) {
    return "No hay episodios de Spotify para emparejar (sus datos pueden venir solo del CSV agregado).";
  }
  const anyKey =
    youtube.some((item) => item.chapterKey !== null) ||
    spotify.some((item) => item.chapterKey !== null);
  if (!anyKey) {
    return "Las piezas no tienen un número de capítulo reconocible.";
  }
  return "No hay capítulos que coincidan de forma unívoca entre YouTube y Spotify.";
}

/**
 * Builds the Episodes view. YouTube and Spotify episodes are always returned
 * in separate lists; `pairs` only contains reliable matches with the same
 * unique normalised chapter key on both sides (never a forced cross-join).
 */
export function buildEpisodesView(
  posts: readonly PostRecord[],
  platformFilter: PlatformFilter = "all",
): EpisodesView {
  const includesYoutube = platformFilter === "all" || platformFilter === "youtube";
  const includesSpotify = platformFilter === "all" || platformFilter === "spotify";

  const youtube = includesYoutube
    ? posts
        .filter((post) => post.platform === "youtube" && post.type === "episode")
        .map(toEpisodeItem)
        .sort(compareEpisodes)
    : [];
  const spotify = includesSpotify
    ? posts
        .filter((post) => post.platform === "spotify" && post.type === "episode")
        .map(toEpisodeItem)
        .sort(compareEpisodes)
    : [];

  const youtubeByKey = new Map<string, EpisodeItemView[]>();
  for (const item of youtube) {
    if (item.chapterKey === null) continue;
    const bucket = youtubeByKey.get(item.chapterKey) ?? [];
    bucket.push(item);
    youtubeByKey.set(item.chapterKey, bucket);
  }
  const spotifyByKey = new Map<string, EpisodeItemView[]>();
  for (const item of spotify) {
    if (item.chapterKey === null) continue;
    const bucket = spotifyByKey.get(item.chapterKey) ?? [];
    bucket.push(item);
    spotifyByKey.set(item.chapterKey, bucket);
  }

  const pairs: EpisodePairView[] = [];
  const pairedYoutubeIds = new Set<string>();
  const pairedSpotifyIds = new Set<string>();
  for (const [chapterKey, youtubeItems] of youtubeByKey) {
    if (youtubeItems.length !== 1) continue;
    const spotifyItems = spotifyByKey.get(chapterKey);
    if (!spotifyItems || spotifyItems.length !== 1) continue;
    const youtubeItem = youtubeItems[0];
    const spotifyItem = spotifyItems[0];
    pairs.push({ chapterKey, youtube: youtubeItem, spotify: spotifyItem });
    pairedYoutubeIds.add(youtubeItem.id);
    pairedSpotifyIds.add(spotifyItem.id);
  }
  pairs.sort(compareEpisodesPair);

  const unpairedYoutube = youtube.filter((item) => !pairedYoutubeIds.has(item.id));
  const unpairedSpotify = spotify.filter((item) => !pairedSpotifyIds.has(item.id));

  const possible = pairs.length > 0;
  const reason = possible
    ? null
    : pairingUnavailableReason(platformFilter, youtube, spotify);

  return {
    platformFilter,
    youtube,
    spotify,
    pairs,
    unpairedYoutube,
    unpairedSpotify,
    pairingPossible: possible,
    pairing: {
      possible,
      complete:
        possible &&
        unpairedYoutube.length === 0 &&
        unpairedSpotify.length === 0,
      pairedCount: pairs.length,
      unpairedYoutubeCount: unpairedYoutube.length,
      unpairedSpotifyCount: unpairedSpotify.length,
      reason,
    },
  };
}

function compareEpisodesPair(a: EpisodePairView, b: EpisodePairView): number {
  const byDate = compareEpisodes(a.youtube, b.youtube);
  if (byDate !== 0) return byDate;
  return a.chapterKey < b.chapterKey ? -1 : a.chapterKey > b.chapterKey ? 1 : 0;
}
