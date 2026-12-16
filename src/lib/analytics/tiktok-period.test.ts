import { expect, test } from "bun:test";
import { buildDemoDataset } from "./demo";
import { buildDashboardView } from "./metrics";
import { alignPresetToCoverage, buildCustomPeriod, buildPresetPeriod } from "./period";
test("TikTok CSV presets end on the latest measurement", () => {
  const p = buildPresetPeriod("30d", "2026-12-16");
  expect(alignPresetToCoverage(p, "2026-12-14")).toEqual({ preset: "30d", from: "2026-11-15", to: "2026-12-14", days: 30 });
  expect(alignPresetToCoverage(p, undefined)).toBe(p);
});
test("manual date selection is never silently changed", () => {
  const p = buildCustomPeriod("2026-12-01", "2026-12-16");
  expect(alignPresetToCoverage(p, "2026-12-14")).toBe(p);
});

 test("manual TikTok report does not count a sample as the full catalogue", () => {
  const dataset = buildDemoDataset("2026-12-16");
  dataset.status.tiktok = { ...dataset.status.tiktok, source: "manual" };
  const view = buildDashboardView(dataset, buildPresetPeriod("30d", "2026-12-14"), "tiktok");
  expect(view.summary.find((card) => card.id === "posts")?.value.value).toBeNull();
  expect(view.platforms[0]?.posts.value).toBeNull();
});
