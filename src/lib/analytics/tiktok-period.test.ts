import { expect, test } from "bun:test";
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
