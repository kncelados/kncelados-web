import type { IsoDate } from "./types";

export type PeriodPreset = "7d" | "30d" | "90d" | "custom";

export interface DateWindow {
  from: IsoDate;
  to: IsoDate;
  days: number;
}

export interface Period extends DateWindow {
  preset: PeriodPreset;
}

export const PRESET_DAYS: Record<Exclude<PeriodPreset, "custom">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

export const DEFAULT_PRESET: Exclude<PeriodPreset, "custom"> = "30d";
export const MAX_CUSTOM_DAYS = 366;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return false;
  return date.toISOString().slice(0, 10) === value;
}

/** Adds (or subtracts) whole calendar days on ISO dates. */
export function addDays(iso: IsoDate, delta: number): IsoDate {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

/** Inclusive number of days between two ISO dates (from..to). */
export function diffDays(from: IsoDate, to: IsoDate): number {
  const a = Date.parse(`${from}T00:00:00.000Z`);
  const b = Date.parse(`${to}T00:00:00.000Z`);
  return Math.round((b - a) / 86_400_000) + 1;
}

export function eachDay(from: IsoDate, to: IsoDate): IsoDate[] {
  const days: IsoDate[] = [];
  let cursor = from;
  while (cursor <= to) {
    days.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return days;
}

export function buildPresetPeriod(
  preset: Exclude<PeriodPreset, "custom">,
  todayIso: IsoDate,
): Period {
  const days = PRESET_DAYS[preset];
  return {
    preset,
    from: addDays(todayIso, -(days - 1)),
    to: todayIso,
    days,
  };
}

/** A manual export can lag today. Keep intentional custom date ranges untouched. */
export function alignPresetToCoverage(period: Period, lastDay: IsoDate | undefined): Period {
  return period.preset !== "custom" && lastDay && lastDay < period.to
    ? buildPresetPeriod(period.preset, lastDay)
    : period;
}

export function buildCustomPeriod(from: IsoDate, to: IsoDate): Period {
  return { preset: "custom", from, to, days: diffDays(from, to) };
}

/** The window of the same duration that ends the day before `from`. */
export function previousWindow(window: DateWindow): DateWindow {
  const to = addDays(window.from, -1);
  const from = addDays(to, -(window.days - 1));
  return { from, to, days: window.days };
}

/**
 * Resolves the period from URL query params.
 * `?period=7d|30d|90d`, or `?from=YYYY-MM-DD&to=YYYY-MM-DD` for a custom range.
 * Invalid or out-of-range input falls back to the default 30-day preset.
 */
export function resolvePeriod(
  params: URLSearchParams,
  todayIso: IsoDate,
): Period {
  const fromParam = params.get("from");
  const toParam = params.get("to");

  if (fromParam && toParam) {
    if (isValidIsoDate(fromParam) && isValidIsoDate(toParam)) {
      const custom = buildCustomPeriod(fromParam, toParam);
      if (
        custom.from <= custom.to &&
        custom.to <= todayIso &&
        custom.days >= 1 &&
        custom.days <= MAX_CUSTOM_DAYS
      ) {
        return custom;
      }
    }
    return buildPresetPeriod(DEFAULT_PRESET, todayIso);
  }

  const preset = params.get("period");
  if (preset === "7d" || preset === "30d" || preset === "90d") {
    return buildPresetPeriod(preset, todayIso);
  }
  return buildPresetPeriod(DEFAULT_PRESET, todayIso);
}

/** Serializes a period back into a query string (without the leading `?`). */
export function periodQuery(period: Period): string {
  if (period.preset === "custom") {
    return `from=${period.from}&to=${period.to}`;
  }
  return `period=${period.preset}`;
}

/**
 * Keeps a selected period when navigating inside the dashboard
 * (for example, opening a platform detail).
 */
export function periodHref(period: Period, basePath: string): string {
  return `${basePath}?${periodQuery(period)}`;
}
