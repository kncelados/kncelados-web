import { describe, expect, test } from "bun:test";
import {
  activeDayCount,
  bestPostFormat,
  buildReportCsv,
  buildSparklineBars,
  buildSparklineGeometry,
  csvCell,
  postMetricParts,
  postWeekdayCounts,
  type ReportCsvData,
} from "./ui";
import type { PostRecord } from "./types";

const NBSP = "\u00A0";

function makePost(overrides: Partial<PostRecord>): PostRecord {
  return {
    id: "p1",
    platform: "instagram",
    type: "reel",
    title: "Clip de prueba",
    date: "2026-01-05" as PostRecord["date"],
    thumbnail: null,
    url: null,
    views: 1000,
    likes: 10,
    comments: 2,
    shares: 1,
    engagementRate: 5.5,
    ...overrides,
  };
}

describe("buildSparklineGeometry", () => {
  test("keeps the existing curve and adds the drawn points", () => {
    const geometry = buildSparklineGeometry([10, 20, 30], 100, 40, 4);
    expect(geometry).not.toBeNull();
    expect(geometry?.linePath).toBe("M 0 36 Q 50 20 75 12 L 100 4");
    expect(geometry?.areaPath).toBe(
      "M 0 36 Q 50 20 75 12 L 100 4 L 100 40 L 0 40 Z",
    );
    expect(geometry?.points).toEqual([
      { x: 0, y: 36 },
      { x: 50, y: 20 },
      { x: 100, y: 4 },
    ]);
  });

  test("returns null with fewer than two finite values", () => {
    expect(buildSparklineGeometry([5])).toBeNull();
    expect(buildSparklineGeometry([])).toBeNull();
    expect(buildSparklineGeometry([1, Number.NaN])).toBeNull();
  });
});

describe("buildSparklineBars", () => {
  test("returns no bars without data", () => {
    expect(buildSparklineBars([])).toEqual([]);
  });

  test("grows the bars with the value", () => {
    const bars = buildSparklineBars([10, 20], 100, 40, 2);
    expect(bars).toHaveLength(2);
    expect(bars[1].height).toBeGreaterThan(bars[0].height);
    for (const bar of bars) {
      expect(Number.isFinite(bar.x)).toBe(true);
      expect(Number.isFinite(bar.y)).toBe(true);
      expect(Number.isFinite(bar.width)).toBe(true);
      expect(Number.isFinite(bar.height)).toBe(true);
    }
  });
});

describe("bestPostFormat", () => {
  test("picks the post type with the most accumulated views", () => {
    const posts = [
      makePost({ id: "a", type: "post", views: 500 }),
      makePost({ id: "b", type: "reel", views: 800 }),
      makePost({ id: "c", type: "reel", views: 400 }),
      makePost({ id: "d", type: "short", views: 5000, platform: "tiktok" }),
    ];
    expect(bestPostFormat(posts, "instagram")).toBe("Reel");
    expect(bestPostFormat(posts, "tiktok")).toBe("Short");
  });

  test("returns null when the platform has no posts with views", () => {
    const posts = [makePost({ views: null }), makePost({ platform: "tiktok" })];
    expect(bestPostFormat(posts, "instagram")).toBeNull();
    expect(bestPostFormat([], "spotify")).toBeNull();
  });
});

describe("postWeekdayCounts / activeDayCount", () => {
  test("counts Monday-first and counts distinct days", () => {
    const posts = [
      { date: "2026-01-05" }, // lunes
      { date: "2026-01-05" }, // lunes
      { date: "2026-01-11" }, // domingo
    ];
    expect(postWeekdayCounts(posts)).toEqual([2, 0, 0, 0, 0, 0, 1]);
    expect(activeDayCount(posts)).toBe(2);
    expect(postWeekdayCounts([])).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(activeDayCount([])).toBe(0);
  });
});

describe("postMetricParts", () => {
  test("returns the quick metrics with the shared wording and formatting", () => {
    expect(postMetricParts(makePost({}))).toEqual([
      { id: "views", label: "visualizaciones", value: "1000" },
      { id: "likes", label: "me gusta", value: "10" },
      { id: "comments", label: "comentarios", value: "2" },
      { id: "shares", label: "compartidos", value: "1" },
      { id: "engagement", label: "Engagement", value: `5,5${NBSP}%` },
    ]);
  });

  test("omits the metrics that are null", () => {
    expect(
      postMetricParts(
        makePost({
          views: null,
          likes: null,
          comments: null,
          shares: null,
          engagementRate: null,
        }),
      ),
    ).toEqual([]);
  });
});

describe("report CSV", () => {
  test("escapes quotes and separators", () => {
    expect(csvCell('a"b;c\nd')).toBe('"a""b;c\nd"');
  });

  const minimal: ReportCsvData = {
    periodLabel: "16 nov 2026 – 15 dic 2026",
    from: "2026-11-16",
    to: "2026-12-15",
    updatedLabel: "15 dic 2026, 06:30",
    isDemo: true,
    summary: [
      {
        label: "Seguidores totales",
        value: "459.000",
        variation: "-7,6" + NBSP + "%",
        note: "Suma de seguidores de las plataformas conectadas.",
      },
    ],
    platforms: [
      {
        name: "Instagram",
        followers: "459.000",
        growth: "-7,6" + NBSP + "%",
        views: "24.975.814",
        reach: "7.377.097",
        posts: "90",
        bestFormat: "Reel",
      },
    ],
  };

  test("renders metadata, summary and platform rows without missing values", () => {
    const lines = buildReportCsv(minimal).split("\r\n");
    expect(lines).toHaveLength(12);
    expect(lines[0]).toBe('"Reporte";"Analítica KNCELADOS"');
    expect(lines[5]).toBe('"Datos de ejemplo";"Sí"');
    expect(lines[8]).toBe(
      '"Seguidores totales";"459.000";"-7,6' + NBSP + '%";"Suma de seguidores de las plataformas conectadas."',
    );
    expect(lines[11]).toBe(
      '"Instagram";"459.000";"-7,6' + NBSP + '%";"24.975.814";"7.377.097";"90";"Reel"',
    );
    expect(buildReportCsv(minimal)).not.toMatch(/NaN|undefined|null/);
  });
});
