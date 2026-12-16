import { describe, expect, test } from "bun:test";
import {
  ACCUMULATED_VIEWS_LABEL,
  buildClipsView,
  buildEpisodesView,
  clipMetricLabel,
  median,
  parseChapterKey,
} from "./content";
import type { PostRecord } from "./types";

function makePost(overrides: Partial<PostRecord>): PostRecord {
  return {
    id: "p1",
    platform: "instagram",
    type: "reel",
    title: "Clip de prueba",
    date: "2026-01-05",
    thumbnail: null,
    url: null,
    views: 1000,
    likes: null,
    comments: null,
    shares: null,
    engagementRate: null,
    ...overrides,
  };
}

describe("median", () => {
  test("odd and even samples, ignoring non-finite values", () => {
    expect(median([300, 100, 200])).toBe(200);
    expect(median([10, 20])).toBe(15);
    expect(median([])).toBeNull();
    expect(median([Number.NaN])).toBeNull();
  });
});

describe("clips view (S6)", () => {
  const posts = [
    makePost({ id: "ig-1", platform: "instagram", type: "reel", views: 100, likes: 5, comments: null, shares: 2, date: "2026-01-01" }),
    makePost({ id: "ig-2", platform: "instagram", type: "reel", views: 300, likes: 7, date: "2026-01-02" }),
    makePost({ id: "ig-3", platform: "instagram", type: "reel", views: 200, date: "2026-01-03", url: "https://instagram.com/p/3" }),
    makePost({ id: "tt-1", platform: "tiktok", type: "short", views: 1000, likes: 10, shares: 3, date: "2026-01-04" }),
    makePost({ id: "tt-2", platform: "tiktok", type: "short", views: 4000, date: "2026-01-05" }),
    // Never clips: episodes, long videos and posts.
    makePost({ id: "yt-ep", platform: "youtube", type: "episode", views: 99999 }),
    makePost({ id: "yt-video", platform: "youtube", type: "video", views: 88888 }),
    makePost({ id: "ig-post", platform: "instagram", type: "post", views: 77777 }),
  ];

  test("median, sample size and honest accumulated label per platform+format", () => {
    const view = buildClipsView(posts);
    expect(view.metricLabel).toBe(ACCUMULATED_VIEWS_LABEL);
    expect(view.metricLabel).toBe("Vistas acumuladas");
    expect(view.total).toBe(5);

    const ig = view.stats.find((stat) => stat.platform === "instagram");
    expect(ig).toEqual({
      platform: "instagram",
      format: "reel",
      medianViews: 200,
      n: 3,
      metricLabel: "Vistas acumuladas",
    });
    const tiktok = view.stats.find((stat) => stat.platform === "tiktok");
    expect(tiktok?.format).toBe("short");
    expect(tiktok?.medianViews).toBe(2500);
    expect(tiktok?.n).toBe(2);
    expect(tiktok?.metricLabel).toBe("Vistas acumuladas");
    expect(view.stats.some((stat) => stat.platform === "youtube")).toBe(false);
    expect(view.stats.some((stat) => stat.platform === "spotify")).toBe(false);
  });

  test("featured are the top 3 by views; rest keeps the remaining clips", () => {
    const view = buildClipsView(posts);
    expect(view.featured.map((clip) => clip.id)).toEqual(["tt-2", "tt-1", "ig-2"]);
    expect(view.rest.map((clip) => clip.id)).toEqual(["ig-3", "ig-1"]);
    const third = view.featured.find((clip) => clip.id === "ig-3");
    expect(third).toBeUndefined();
    const urlClip = view.rest.find((clip) => clip.id === "ig-3");
    expect(urlClip?.url).toBe("https://instagram.com/p/3");
    const noUrl = view.featured.find((clip) => clip.id === "ig-2");
    expect(noUrl?.url).toBeNull();
    for (const clip of [...view.featured, ...view.rest]) {
      expect(["reel", "short"]).toContain(clip.type);
    }
  });

  test("interactions stay null when the source does not provide them", () => {
    const view = buildClipsView(posts);
    const ig1 = [...view.featured, ...view.rest].find((clip) => clip.id === "ig-1");
    expect(ig1?.likes).toBe(5);
    expect(ig1?.comments).toBeNull();
    expect(ig1?.shares).toBe(2);
    expect(ig1?.engagementRate).toBeNull();
    const ig2 = [...view.featured, ...view.rest].find((clip) => clip.id === "ig-2");
    expect(ig2?.comments).toBeNull();
    expect(ig2?.shares).toBeNull();
    expect(ig2?.engagementRate).toBeNull();
    // No global engagement ranking fields are produced.
    expect(view.featured.some((clip) => "engagementRank" in clip)).toBe(false);
  });

  test("honours the shared platform filter", () => {
    const instagram = buildClipsView(posts, "instagram");
    expect(instagram.platformFilter).toBe("instagram");
    expect(instagram.total).toBe(3);
    expect(instagram.stats.map((stat) => stat.platform)).toEqual(["instagram"]);
    expect(instagram.featured.map((clip) => clip.id)).toEqual(["ig-2", "ig-3", "ig-1"]);

    const spotify = buildClipsView(posts, "spotify");
    expect(spotify.total).toBe(0);
    expect(spotify.stats).toEqual([]);
    expect(spotify.featured).toEqual([]);
    expect(spotify.rest).toEqual([]);
    expect(spotify.metricLabel).toBe("Vistas acumuladas");
  });

  test("label switches only when a comparable window is present", () => {
    const windowed = [
      makePost({ id: "a", viewsWindowDays: 7 } as unknown as Partial<PostRecord>),
      makePost({ id: "b", viewsWindowDays: 7 } as unknown as Partial<PostRecord>),
    ];
    expect(clipMetricLabel(windowed)).toBe("Vistas primeros 7 días");
    const mixed = [
      makePost({ id: "a", viewsWindowDays: 7 } as unknown as Partial<PostRecord>),
      makePost({ id: "b", viewsWindowDays: 14 } as unknown as Partial<PostRecord>),
    ];
    expect(clipMetricLabel(mixed)).toBe(ACCUMULATED_VIEWS_LABEL);
    expect(clipMetricLabel(posts)).toBe(ACCUMULATED_VIEWS_LABEL);
  });
});

describe("episodes view (S6)", () => {
  const youtubeEpisode = (id: string, title: string, extra: Partial<PostRecord> = {}) =>
    makePost({ id, platform: "youtube", type: "episode", title, views: 1000, ...extra });
  const spotifyEpisode = (id: string, title: string, extra: Partial<PostRecord> = {}) =>
    makePost({ id, platform: "spotify", type: "episode", title, views: 500, ...extra });

  test("parseChapterKey normalises 2x25 and T1E05 styles", () => {
    expect(parseChapterKey("KNC 4x48 — La peor idea")).toBe("4x48");
    expect(parseChapterKey("T2E25 — Especial")).toBe("2x25");
    expect(parseChapterKey("t01e05")).toBe("1x5");
    expect(parseChapterKey("Sin número")).toBeNull();
    expect(parseChapterKey("")).toBeNull();
  });

  test("pairs only when both platforms share a unique normalised chapter key", () => {
    const view = buildEpisodesView([
      youtubeEpisode("yt-1", "KNC 2x25 — Especial", { date: "2026-02-01" }),
      spotifyEpisode("sp-1", "T2E25 — Especial", { date: "2026-02-02" }),
      youtubeEpisode("yt-2", "KNC 1x05 — Otro", { date: "2026-01-10" }),
    ]);

    expect(view.pairs).toHaveLength(1);
    expect(view.pairs[0]?.chapterKey).toBe("2x25");
    expect(view.pairs[0]?.youtube.id).toBe("yt-1");
    expect(view.pairs[0]?.spotify.id).toBe("sp-1");
    expect(view.pairingPossible).toBe(true);
    expect(view.pairing.possible).toBe(true);
    expect(view.pairing.complete).toBe(false);
    expect(view.pairing.pairedCount).toBe(1);
    expect(view.unpairedYoutube.map((item) => item.id)).toEqual(["yt-2"]);
    expect(view.unpairedSpotify).toEqual([]);
    expect(view.pairing.reason).toBeNull();
    expect(view.youtube).toHaveLength(2);
    expect(view.spotify).toHaveLength(1);
  });

  test("never forces a cross when keys differ or are ambiguous", () => {
    const different = buildEpisodesView([
      youtubeEpisode("yt", "KNC 4x48 — Uno"),
      spotifyEpisode("sp", "T1E05 — Otro"),
    ]);
    expect(different.pairs).toEqual([]);
    expect(different.pairingPossible).toBe(false);
    expect(different.pairing.possible).toBe(false);
    expect(different.pairing.reason).toContain("unívoca");
    expect(different.youtube.map((item) => item.id)).toEqual(["yt"]);
    expect(different.spotify.map((item) => item.id)).toEqual(["sp"]);
    expect(different.unpairedYoutube.map((item) => item.id)).toEqual(["yt"]);
    expect(different.unpairedSpotify.map((item) => item.id)).toEqual(["sp"]);

    const ambiguous = buildEpisodesView([
      youtubeEpisode("yt-1", "KNC 2x25 — A"),
      youtubeEpisode("yt-2", "KNC 2x25 — B"),
      spotifyEpisode("sp", "T2E25 — A"),
    ]);
    expect(ambiguous.pairs).toEqual([]);
    expect(ambiguous.pairingPossible).toBe(false);
    expect(ambiguous.pairing.reason).toBeTruthy();
  });

  test("separate lists when only one platform has episodes", () => {
    const onlyYoutube = buildEpisodesView([
      youtubeEpisode("yt", "KNC 3x10 — Solo"),
      makePost({ id: "yt-long", platform: "youtube", type: "video", title: "KNC 4x48 — Largo" }),
    ]);
    expect(onlyYoutube.pairs).toEqual([]);
    expect(onlyYoutube.pairing.possible).toBe(false);
    expect(onlyYoutube.pairing.reason).toContain("Spotify");
    expect(onlyYoutube.youtube.map((item) => item.id)).toEqual(["yt"]);
    expect(onlyYoutube.spotify).toEqual([]);
    // Long videos and non-episode posts are not mixed into episode lists.
    expect(onlyYoutube.youtube.some((item) => item.id === "yt-long")).toBe(false);
  });

  test("honours the shared platform filter", () => {
    const posts = [
      youtubeEpisode("yt", "KNC 2x25 — A"),
      spotifyEpisode("sp", "T2E25 — A"),
    ];
    const youtubeOnly = buildEpisodesView(posts, "youtube");
    expect(youtubeOnly.platformFilter).toBe("youtube");
    expect(youtubeOnly.youtube.map((item) => item.id)).toEqual(["yt"]);
    expect(youtubeOnly.spotify).toEqual([]);
    expect(youtubeOnly.pairs).toEqual([]);
    expect(youtubeOnly.pairingPossible).toBe(false);

    const spotifyOnly = buildEpisodesView(posts, "spotify");
    expect(spotifyOnly.youtube).toEqual([]);
    expect(spotifyOnly.spotify.map((item) => item.id)).toEqual(["sp"]);
    expect(spotifyOnly.pairs).toEqual([]);

    const other = buildEpisodesView(posts, "instagram");
    expect(other.youtube).toEqual([]);
    expect(other.spotify).toEqual([]);
    expect(other.pairing.reason).toContain("filtro");

    const all = buildEpisodesView(posts, "all");
    expect(all.pairs).toHaveLength(1);
    expect(all.pairing.possible).toBe(true);
    expect(all.pairing.complete).toBe(true);
  });
});
