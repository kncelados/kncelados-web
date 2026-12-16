import { describe, expect, test } from "bun:test";
import {
  formatCompact,
  formatInteger,
  formatPeriodLabel,
  formatVariation,
  formatDateShort,
  formatDateLong,
  formatMetric,
  todayInMadrid,
} from "./format";
import {
  aggregateWindow,
  buildDashboardView,
  pctChange,
} from "./metrics";
import {
  addDays,
  diffDays,
  previousWindow,
  resolvePeriod,
  buildPresetPeriod,
} from "./period";
import { buildDemoDataset, buildEmptyDataset } from "./demo";
import { classifyAudienceState } from "./ui";
import { buildReportData } from "./ui";
import {
  resolvePlatformFilter,
  type AnalyticsDataset,
  type DailyPoint,
  type PlatformFilter,
  type PlatformId,
} from "./types";

const TODAY = "2026-12-15";

describe("format es-ES", () => {
  test("thousands and compact", () => {
    expect(formatInteger(1159530)).toBe("1.159.530");
    expect(formatCompact(17319000)).toBe("17,32 M");
    expect(formatMetric("compact", 17319000)).toBe("17,32 M");
  });

  test("percentages use Spanish decimal comma and sign", () => {
    expect(formatVariation(2.3)).toBe("+2,3\u00A0%");
    expect(formatVariation(-1.5)).toBe("-1,5\u00A0%");
    expect(formatVariation(null)).toBe("—");
  });

  test("missing values render an em dash, never zero", () => {
    expect(formatMetric("integer", null)).toBe("—");
    expect(formatMetric("compact", null)).toBe("—");
  });

  test("dates and period label", () => {
    expect(formatDateShort("2026-11-15")).toBe("15 nov");
    expect(formatDateLong("2026-12-14")).toBe("14 dic 2026");
    expect(formatPeriodLabel("2026-11-15", "2026-12-14")).toBe(
      "15 nov – 14 dic 2026",
    );
    expect(formatPeriodLabel("2025-12-20", "2026-01-10")).toBe(
      "20 dic 2025 – 10 ene 2026",
    );
  });

  test("today in Europe/Madrid does not depend on the machine timezone", () => {
    // 23:30 UTC on Dec 15 is already Dec 16 in Madrid (UTC+1 in winter).
    const instant = new Date("2026-12-15T23:30:00.000Z");
    expect(todayInMadrid(instant)).toBe("2026-12-16");
    expect(todayInMadrid(new Date("2026-12-15T22:30:00.000Z"))).toBe(
      "2026-12-15",
    );
  });
});

describe("periods", () => {
  test("default is last 30 days ending today", () => {
    const period = resolvePeriod(new URLSearchParams(), TODAY);
    expect(period.preset).toBe("30d");
    expect(period.to).toBe(TODAY);
    expect(period.from).toBe("2026-11-16");
    expect(period.days).toBe(30);
  });

  test("7 and 90 day presets", () => {
    expect(resolvePeriod(new URLSearchParams("period=7d"), TODAY).from).toBe(
      "2026-12-09",
    );
    const ninety = resolvePeriod(new URLSearchParams("period=90d"), TODAY);
    expect(ninety.days).toBe(90);
    expect(ninety.from).toBe("2026-09-17");
  });

  test("custom range is honoured when valid", () => {
    const period = resolvePeriod(
      new URLSearchParams("from=2026-11-01&to=2026-11-30"),
      TODAY,
    );
    expect(period.preset).toBe("custom");
    expect(period.days).toBe(30);
    expect(period.from).toBe("2026-11-01");
  });

  test("invalid custom ranges fall back to the default preset", () => {
    const inverted = resolvePeriod(
      new URLSearchParams("from=2026-11-30&to=2026-11-01"),
      TODAY,
    );
    expect(inverted.preset).toBe("30d");

    const future = resolvePeriod(
      new URLSearchParams("from=2026-12-01&to=2027-01-01"),
      TODAY,
    );
    expect(future.preset).toBe("30d");

    const tooLong = resolvePeriod(
      new URLSearchParams("from=2025-01-01&to=2026-12-15"),
      TODAY,
    );
    expect(tooLong.preset).toBe("30d");

    const garbage = resolvePeriod(
      new URLSearchParams("from=ayer&to=hoy"),
      TODAY,
    );
    expect(garbage.preset).toBe("30d");
  });

  test("comparison window is the previous period of equal length", () => {
    const period = buildPresetPeriod("30d", TODAY);
    const previous = previousWindow(period);
    expect(previous.days).toBe(30);
    expect(previous.to).toBe(addDays(period.from, -1));
    expect(previous.from).toBe("2026-10-17");
    expect(diffDays(previous.from, previous.to)).toBe(30);
  });
});

describe("aggregation", () => {
  test("pctChange returns null without a comparable base", () => {
    expect(pctChange(110, 100)).toBeCloseTo(10, 6);
    expect(pctChange(100, 0)).toBeNull();
    expect(pctChange(null, 100)).toBeNull();
    expect(pctChange(100, null)).toBeNull();
  });

  test("net growth is the difference against the close of the previous period", () => {
    const days = [
      { date: "2026-12-10", followers: 1000, views: 100, posts: 1 },
      { date: "2026-12-11", followers: 1010, views: 200, posts: 0 },
      { date: "2026-12-12", followers: 1025, views: 300, posts: 2 },
    ];
    const agg = aggregateWindow(days, {
      from: "2026-12-11",
      to: "2026-12-12",
      days: 2,
    });
    expect(agg.followersEnd).toBe(1025);
    expect(agg.followersStart).toBe(1000);
    expect(agg.newFollowers).toBe(25);
    expect(agg.growthPct).toBeCloseTo(2.5, 6);
    expect(agg.views).toBe(500);
    expect(agg.posts).toBe(2);
    expect(agg.partialViews).toBe(false);
  });

  test("missing days are flagged as partial coverage, never invented", () => {
    const days = [
      { date: "2026-12-11", followers: 1010, views: 200, posts: 0 },
      { date: "2026-12-12", followers: 1025, views: null, posts: 2 },
    ];
    const agg = aggregateWindow(days, {
      from: "2026-12-11",
      to: "2026-12-12",
      days: 2,
    });
    expect(agg.views).toBe(200);
    expect(agg.partialViews).toBe(true);
    expect(agg.viewsCoverageDays).toBe(1);
  });

  test("empty series produce null, not zero", () => {
    const agg = aggregateWindow([], {
      from: "2026-12-11",
      to: "2026-12-12",
      days: 2,
    });
    expect(agg.followersEnd).toBeNull();
    expect(agg.newFollowers).toBeNull();
    expect(agg.views).toBeNull();
    expect(agg.posts).toBeNull();
  });
});

function truncateHistory(dataset: AnalyticsDataset, start: string): AnalyticsDataset {
  const series = { ...dataset.series };
  for (const id of Object.keys(series) as PlatformId[]) {
    series[id] = {
      ...series[id],
      days: series[id].days.filter((point) => point.date >= start),
    };
  }
  return { ...dataset, series };
}

describe("demo dataset and view", () => {
  const dataset = buildDemoDataset(TODAY);

  test("is deterministic for the same day", () => {
    const again = buildDemoDataset(TODAY);
    const a = dataset.series.instagram.days.at(-1);
    const b = again.series.instagram.days.at(-1);
    expect(a).toEqual(b);
    expect(a?.followers).toBe(459000);
  });

  test("is explicitly marked as demo", () => {
    expect(dataset.isDemo).toBe(true);
    const view = buildDashboardView(dataset, buildPresetPeriod("30d", TODAY));
    expect(view.isDemo).toBe(true);
  });

  test("summary is ordered with the four primary cards and posts as secondary", () => {
    const view = buildDashboardView(dataset, buildPresetPeriod("30d", TODAY));
    expect(view.summary.map((card) => card.id)).toEqual([
      "followers",
      "newFollowers",
      "views",
      "podcastPlays",
      "posts",
    ]);
    expect(view.summary.map((card) => card.label)).toEqual([
      "Comunidad",
      "Crecimiento neto",
      "Vistas de vídeo",
      "Escuchas del podcast",
      "Publicaciones",
    ]);
    expect(view.summary.map((card) => card.tier)).toEqual([
      "primary",
      "primary",
      "primary",
      "primary",
      "secondary",
    ]);
    for (const card of view.summary) {
      expect(card.value.value).not.toBeNull();
      expect(card.value.variationPct).not.toBeNull();
      expect(card.sparkline.values.length).toBeGreaterThan(1);
    }
    expect(view.summary[0]?.value.note).toContain("No equivale a personas únicas");
    expect(view.summary[3]?.format).toBe("compact");
  });

  test("clips and report share the new summary labels", () => {
    const view = buildDashboardView(dataset, buildPresetPeriod("30d", TODAY));
    const report = buildReportData(view);
    expect(report.summary.map((row) => row.label)).toEqual([
      "Comunidad",
      "Crecimiento neto",
      "Vistas de vídeo",
      "Escuchas del podcast",
      "Publicaciones",
    ]);
    const truncatedReport = buildReportData(
      buildDashboardView(truncateHistory(dataset, "2026-11-16"), buildPresetPeriod("30d", TODAY)),
    );
    expect(truncatedReport.summary[0]?.variation).toBe("Sin comparativa");
  });

  test("video views exclude Spotify audio plays, which are shown apart", () => {
    const view = buildDashboardView(dataset, buildPresetPeriod("30d", TODAY));
    const viewsCard = view.summary.find((card) => card.id === "views");
    const spotifyRow = view.platforms.find((row) => row.platform === "spotify");
    const videoRows = view.platforms.filter((row) => row.platform !== "spotify");
    const videoSum = videoRows.reduce(
      (sum, row) => sum + (row.views.value ?? 0),
      0,
    );
    expect(viewsCard?.value.value).toBe(videoSum);
    expect(spotifyRow?.views.value).toBeGreaterThan(0);
    const podcastCard = view.summary.find((card) => card.id === "podcastPlays");
    expect(podcastCard?.value.value).toBe(spotifyRow?.views.value ?? -1);
    expect(viewsCard?.secondary).toBeUndefined();
  });

  test("reach is never summed from daily values and is dash when unavailable", () => {
    const view = buildDashboardView(dataset, buildPresetPeriod("30d", TODAY));
    const tiktok = view.platforms.find((row) => row.platform === "tiktok");
    const instagram = view.platforms.find((row) => row.platform === "instagram");
    expect(tiktok?.reach.value).toBeNull();
    expect(tiktok?.reach.unavailableReason).toBeTruthy();
    expect(instagram?.reach.value).toBeGreaterThan(0);
    // Reach grows sublinearly with the window length (same people returning).
    const sevenDays = buildDashboardView(
      dataset,
      buildPresetPeriod("7d", TODAY),
    ).platforms.find((row) => row.platform === "instagram");
    const ninetyDays = buildDashboardView(
      dataset,
      buildPresetPeriod("90d", TODAY),
    ).platforms.find((row) => row.platform === "instagram");
    const reach7 = sevenDays?.reach.value ?? 0;
    const reach30 = instagram?.reach.value ?? 0;
    const reach90 = ninetyDays?.reach.value ?? 0;
    expect(reach30).toBeGreaterThan(reach7);
    expect(reach90).toBeGreaterThan(reach30);
    expect(reach90).toBeLessThan(reach30 * 3);
  });

  test("platform detail keeps Shorts separated from full episodes", () => {
    const view = buildDashboardView(dataset, buildPresetPeriod("30d", TODAY));
    const youtube = view.details.youtube;
    const group = youtube.groups.find((g) => g.title.includes("Shorts"));
    expect(group).toBeDefined();
    const ids = group?.metrics.map((metric) => metric.id) ?? [];
    expect(ids).toContain("shortsViews");
    expect(ids).toContain("longViews");
    expect(ids).toContain("shortsWatchHours");
    expect(ids).toContain("longWatchHours");
    const shorts = group?.metrics.find((metric) => metric.id === "shortsViews");
    const longs = group?.metrics.find((metric) => metric.id === "longViews");
    expect((shorts?.value ?? 0) + (longs?.value ?? 0)).toBeGreaterThan(0);
  });

  test("engagement is computed from the other metrics", () => {
    const view = buildDashboardView(dataset, buildPresetPeriod("30d", TODAY));
    const ig = view.details.instagram.headline;
    const likes = ig.find((m) => m.id === "likes")?.value ?? 0;
    const comments = ig.find((m) => m.id === "comments")?.value ?? 0;
    const shares = ig.find((m) => m.id === "shares")?.value ?? 0;
    const saves = ig.find((m) => m.id === "saves")?.value ?? 0;
    const interactions = ig.find((m) => m.id === "interactions")?.value;
    expect(interactions).toBe(likes + comments + shares + saves);
  });

  test("period changes recompute every figure", () => {
    const thirty = buildDashboardView(dataset, buildPresetPeriod("30d", TODAY));
    const seven = buildDashboardView(dataset, buildPresetPeriod("7d", TODAY));
    expect(thirty.platforms[0]?.views.value).not.toBe(
      seven.platforms[0]?.views.value,
    );
    expect(thirty.posts.length).toBeGreaterThanOrEqual(
      seven.posts.length,
    );
  });

  test("no variation is calculated when the comparison period is missing", () => {
    const truncated = truncateHistory(dataset, "2026-11-16");
    const view = buildDashboardView(
      truncated,
      buildPresetPeriod("30d", TODAY),
    );
    for (const card of view.summary) {
      expect(card.value.variationPct).toBeNull();
    }
    const instagram = view.platforms.find((row) => row.platform === "instagram");
    expect(instagram?.followers.variationPct).toBeNull();
    expect(instagram?.growthPct).toBeNull();
  });

  test("instagram views come from the exact-window extras when the daily series has none", () => {
    const period = buildPresetPeriod("30d", TODAY);
    const previous = previousWindow(period);
    const dailyLess: AnalyticsDataset = {
      ...dataset,
      series: {
        ...dataset.series,
        instagram: {
          ...dataset.series.instagram,
          days: dataset.series.instagram.days.map((point) => ({
            ...point,
            views: null,
          })),
        },
      },
    };
    function withWindowViews(
      current: number | null,
      prev: number | null,
    ): AnalyticsDataset {
      const original = dataset.extras.instagram;
      return {
        ...dailyLess,
        extras: {
          ...dailyLess.extras,
          instagram: (from, to) => {
            const extras: Record<string, number | null> = {
              ...original(from, to),
            };
            if (from === period.from && to === period.to) {
              extras.views = current;
            } else if (from === previous.from && to === previous.to) {
              extras.views = prev;
            } else {
              extras.views = null;
            }
            return extras;
          },
        },
      };
    }

    // Daily series null + window extras present -> row, card and detail use it.
    const view = buildDashboardView(withWindowViews(12000, 9000), period);
    const instagram = view.platforms.find((row) => row.platform === "instagram");
    expect(instagram?.views.value).toBe(12000);
    expect(instagram?.views.previousValue).toBe(9000);
    expect(instagram?.views.variationPct).toBeCloseTo(
      ((12000 - 9000) / 9000) * 100,
      6,
    );
    expect(instagram?.views.partial).toBeUndefined();
    expect(instagram?.views.note).toMatch(/total_value/);

    const viewsCard = view.summary.find((card) => card.id === "views");
    const otherVideoRows = view.platforms.filter(
      (row) => row.platform !== "instagram" && row.platform !== "spotify",
    );
    const expectedCurrent =
      otherVideoRows.reduce((sum, row) => sum + (row.views.value ?? 0), 0) + 12000;
    const expectedPrevious =
      otherVideoRows.reduce((sum, row) => sum + (row.views.previousValue ?? 0), 0) +
      9000;
    expect(viewsCard?.value.value).toBe(expectedCurrent);
    expect(viewsCard?.value.previousValue).toBe(expectedPrevious);
    expect(viewsCard?.value.variationPct).toBeCloseTo(
      pctChange(expectedCurrent, expectedPrevious) ?? 0,
      6,
    );
    expect(viewsCard?.value.note).toMatch(/total_value/);
    // Spotify audio plays stay separated in their own podcast card.
    const spotify = view.platforms.find((row) => row.platform === "spotify");
    const podcastCard = view.summary.find((card) => card.id === "podcastPlays");
    expect(podcastCard?.value.value).toBe(spotify?.views.value ?? -1);

    const detailViews = view.details.instagram.headline.find(
      (metric) => metric.id === "views",
    );
    expect(detailViews?.value).toBe(12000);
    // The daily views chart stays empty for Instagram (honest: no daily series).
    const chartSeries = view.charts.views.datasets.find(
      (entry) => entry.id === "instagram",
    );
    expect(chartSeries?.data.every((value) => value === null)).toBe(true);

    // Both daily series and window extras missing -> null as before.
    const missing = buildDashboardView(withWindowViews(null, null), period);
    const missingRow = missing.platforms.find(
      (row) => row.platform === "instagram",
    );
    expect(missingRow?.views.value).toBeNull();
    expect(missingRow?.views.previousValue).toBeNull();
    expect(missingRow?.views.variationPct).toBeNull();
    expect(missingRow?.views.unavailableReason).toBeTruthy();
    const missingCard = missing.summary.find((card) => card.id === "views");
    const otherMissingRows = missing.platforms.filter(
      (row) => row.platform !== "instagram" && row.platform !== "spotify",
    );
    expect(missingCard?.value.value).toBe(
      otherMissingRows.reduce((sum, row) => sum + (row.views.value ?? 0), 0),
    );
    expect(
      missing.details.instagram.headline.find((metric) => metric.id === "views")
        ?.value,
    ).toBeNull();
  });

  test("empty dataset shows absence instead of zeros", () => {
    const view = buildDashboardView(
      buildEmptyDataset(TODAY),
      buildPresetPeriod("30d", TODAY),
    );
    expect(view.isDemo).toBe(false);
    for (const card of view.summary) {
      expect(card.value.value).toBeNull();
      expect(card.value.variationPct).toBeNull();
    }
    expect(view.platforms.every((row) => row.posts.value === null)).toBe(true);
    expect(view.charts.followers.datasets[0]?.data.every((v) => v === null)).toBe(
      true,
    );
    expect(view.status.instagram.state).toBe("not-connected");
    expect(view.posts).toEqual([]);
  });
});

function mapPlatformSeries(
  dataset: AnalyticsDataset,
  platform: PlatformId,
  transform: (point: DailyPoint) => DailyPoint,
): AnalyticsDataset {
  return {
    ...dataset,
    series: {
      ...dataset.series,
      [platform]: {
        ...dataset.series[platform],
        days: dataset.series[platform].days.map(transform),
      },
    },
  };
}

describe("coverage-aware aggregate series (S5)", () => {
  const base = buildDemoDataset(TODAY);
  const period = buildPresetPeriod("7d", TODAY);

  test("a missing day is a gap (null), never zero, and is marked incomplete", () => {
    const gapped = mapPlatformSeries(base, "instagram", (point) =>
      point.date === "2026-12-11" ? { ...point, followers: null } : point,
    );
    const view = buildDashboardView(gapped, period);
    const chart = view.charts.followers;
    const aggregate = chart.datasets[0];
    expect(aggregate?.id).toBe("all");
    expect(chart.basePlatforms).toEqual([
      "instagram",
      "tiktok",
      "youtube",
      "facebook",
      "spotify",
    ]);
    expect(aggregate?.basePlatforms).toEqual(chart.basePlatforms);

    const index = chart.labels.indexOf("2026-12-11");
    expect(index).toBeGreaterThan(0);
    expect(aggregate?.data[index]).toBeNull();
    expect(aggregate?.data[index]).not.toBe(0);
    expect(chart.incomplete?.[index]).toBe(true);
    expect(aggregate?.incomplete?.[index]).toBe(true);

    const otherIndex = index - 1;
    expect(typeof aggregate?.data[otherIndex]).toBe("number");
    expect(chart.incomplete?.[otherIndex]).toBe(false);
    const daySum = chart.datasets
      .slice(1)
      .reduce((sum, ds) => sum + ((ds.data[otherIndex] as number) ?? 0), 0);
    expect(aggregate?.data[otherIndex]).toBe(daySum);
  });

  test("platforms without a point in the comparison window are excluded from the base", () => {
    const withoutPrevYoutube = mapPlatformSeries(base, "youtube", (point) =>
      point.date >= "2026-12-02" && point.date <= "2026-12-08"
        ? { ...point, followers: null }
        : point,
    );
    const view = buildDashboardView(withoutPrevYoutube, period);
    const chart = view.charts.followers;
    expect(chart.basePlatforms).not.toContain("youtube");
    expect(chart.basePlatforms).toEqual([
      "instagram",
      "tiktok",
      "facebook",
      "spotify",
    ]);
    const index = chart.labels.indexOf("2026-12-11");
    const expected = chart.datasets
      .filter((ds) => chart.basePlatforms?.includes(ds.id as PlatformId))
      .reduce((sum, ds) => sum + ((ds.data[index] as number) ?? 0), 0);
    expect(chart.datasets[0]?.data[index]).toBe(expected);
  });

  test("video views aggregate uses video platforms only, never Spotify, with gaps", () => {
    const gapped = mapPlatformSeries(base, "tiktok", (point) =>
      point.date === "2026-12-10" ? { ...point, views: null } : point,
    );
    const view = buildDashboardView(gapped, period);
    const chart = view.charts.views;
    expect(chart.basePlatforms).toEqual([
      "instagram",
      "tiktok",
      "youtube",
      "facebook",
    ]);
    expect(chart.basePlatforms).not.toContain("spotify");
    const index = chart.labels.indexOf("2026-12-10");
    expect(chart.datasets[0]?.data[index]).toBeNull();
    expect(chart.incomplete?.[index]).toBe(true);

    const okIndex = index - 1;
    const expected = chart.datasets
      .slice(1)
      .filter((ds) => chart.basePlatforms?.includes(ds.id as PlatformId))
      .reduce((sum, ds) => sum + ((ds.data[okIndex] as number) ?? 0), 0);
    expect(chart.datasets[0]?.data[okIndex]).toBe(expected);
  });
});

describe("comparable-period variations (S5)", () => {
  test("different platform coverage yields variationPct null with an explicit reason", () => {
    const base = buildDemoDataset(TODAY);
    const period = buildPresetPeriod("7d", TODAY);
    const missingFacebook = mapPlatformSeries(base, "facebook", (point) => ({
      ...point,
      followers: point.date === TODAY ? null : point.followers,
      views: point.date >= period.from && point.date <= TODAY ? null : point.views,
    }));
    const view = buildDashboardView(missingFacebook, period);

    const community = view.summary.find((card) => card.id === "followers");
    expect(community?.value.value).not.toBeNull();
    expect(community?.value.variationPct).toBeNull();
    expect(community?.value.variationReason).toContain("cobertura");
    expect(community?.value.note).toContain("cobertura");

    const views = view.summary.find((card) => card.id === "views");
    expect(views?.value.variationPct).toBeNull();
    expect(views?.value.variationReason).toContain("cobertura");
    expect(views?.value.note).toContain("cobertura");

    const growth = view.summary.find((card) => card.id === "newFollowers");
    expect(growth?.value.variationPct).toBeNull();
    expect(growth?.value.variationReason).toContain("cobertura");
  });
});

describe("shared platform filter (S2)", () => {
  const base = buildDemoDataset(TODAY);
  const period = buildPresetPeriod("7d", TODAY);

  test("resolvePlatformFilter validates and falls back to all", () => {
    expect(resolvePlatformFilter(new URLSearchParams())).toBe("all");
    expect(resolvePlatformFilter(new URLSearchParams("platform=tiktok"))).toBe("tiktok");
    expect(resolvePlatformFilter(new URLSearchParams("platform=myspace"))).toBe("all");
    expect(resolvePlatformFilter(new URLSearchParams("platform="))).toBe("all");
  });

  test("filter applies to summary cards, platform rows and aggregate charts", () => {
    const view = buildDashboardView(base, period, "instagram");
    expect(view.platformFilter).toBe("instagram");
    expect(view.platforms.map((row) => row.platform)).toEqual(["instagram"]);
    const row = view.platforms[0];
    const community = view.summary.find((card) => card.id === "followers");
    const views = view.summary.find((card) => card.id === "views");
    const podcast = view.summary.find((card) => card.id === "podcastPlays");
    expect(community?.value.value).toBe(row?.followers.value ?? -1);
    expect(views?.value.value).toBe(row?.views.value ?? -1);
    expect(podcast?.value.value).toBeNull();
    expect(podcast?.value.unavailableReason).toBeTruthy();
    expect(view.charts.followers.basePlatforms).toEqual(["instagram"]);
    const aggregate = view.charts.followers.datasets[0];
    const instagram = view.charts.followers.datasets.find((ds) => ds.id === "instagram");
    expect(aggregate?.data).toEqual(instagram?.data);
    // Per-platform datasets stay available for the UI selector.
    expect(view.charts.followers.datasets).toHaveLength(6);
    expect(Object.keys(view.details)).toEqual([
      "instagram",
      "tiktok",
      "youtube",
      "facebook",
      "spotify",
    ]);
  });

  test("Spotify filter keeps podcast plays and excludes video views", () => {
    const view = buildDashboardView(base, period, "spotify");
    expect(view.platformFilter).toBe("spotify");
    expect(view.platforms.map((row) => row.platform)).toEqual(["spotify"]);
    const row = view.platforms[0];
    const views = view.summary.find((card) => card.id === "views");
    const podcast = view.summary.find((card) => card.id === "podcastPlays");
    expect(views?.value.value).toBeNull();
    expect(views?.value.unavailableReason).toBeTruthy();
    expect(podcast?.value.value).toBe(row?.views.value ?? -1);
    expect(view.charts.views.basePlatforms).toEqual([]);
    expect(view.charts.views.datasets[0]?.data.every((value) => value === null)).toBe(true);
  });

  test("unknown filter values fall back to all", () => {
    const view = buildDashboardView(base, period, "myspace" as unknown as PlatformFilter);
    expect(view.platformFilter).toBe("all");
    expect(view.platforms).toHaveLength(5);
  });
});

describe("demographics metadata and audience state (S7)", () => {
  const demo = buildDemoDataset(TODAY);

  test("missing metadata stays null, never invented", () => {
    for (const platform of ["instagram", "tiktok", "youtube", "facebook", "spotify"] as PlatformId[]) {
      const demographics = demo.demographics[platform];
      expect(demographics.updatedAt).toBeNull();
      expect(demographics.window).toBeNull();
      expect(demographics.population).toBeNull();
      expect(demographics.populationLabel).toBeNull();
    }
  });

  test("audience state distinguishes not-connected, partial, demo and ok", () => {
    const demoView = buildDashboardView(demo, buildPresetPeriod("30d", TODAY));
    expect(classifyAudienceState(demo.status.instagram, demo.demographics.instagram, true)).toBe("demo");

    const emptyView = buildDashboardView(buildEmptyDataset(TODAY), buildPresetPeriod("30d", TODAY));
    expect(classifyAudienceState(emptyView.status.instagram, emptyView.demographics.instagram, false)).toBe("not-connected");

    // Connected but one dimension empty (TikTok has no age/cities) -> partial.
    expect(classifyAudienceState({ ...demo.status.tiktok, state: "ok", source: "api" }, demo.demographics.tiktok, false)).toBe("partial");
    // Connected but demographics unavailable -> partial.
    expect(classifyAudienceState({ ...demo.status.facebook, state: "ok", source: "api" }, demo.demographics.facebook, false)).toBe("partial");
    // Connected, fresh and all dimensions present -> ok.
    expect(classifyAudienceState({ ...demo.status.instagram, state: "ok", source: "api" }, demo.demographics.instagram, false)).toBe("ok");
    expect(demoView.isDemo).toBe(true);
  });
});
