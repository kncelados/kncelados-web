/**
 * Spanish number and date formatting. All calendar dates are handled as
 * `YYYY-MM-DD` strings in Europe/Madrid so that no DST shift can move a day.
 */

export const MADRID_TIME_ZONE = "Europe/Madrid";

const NBSP = "\u00A0";

/** Today's calendar date in Europe/Madrid as `YYYY-MM-DD`. */
export function todayInMadrid(now: Date = new Date()): string {
  // en-CA renders ISO-like dates: 2026-12-15
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: MADRID_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Current wall-clock time in Europe/Madrid as `HH:mm`. */
export function timeInMadrid(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: MADRID_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
}

/** Calendar date in Europe/Madrid for an ISO instant. */
export function isoDateInMadrid(iso: string): string {
  return todayInMadrid(new Date(iso));
}

function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

const integerFormatter = new Intl.NumberFormat("es-ES", {
  maximumFractionDigits: 0,
});

const compactFormatter = new Intl.NumberFormat("es-ES", {
  notation: "compact",
  maximumFractionDigits: 2,
});

export function formatInteger(value: number): string {
  return integerFormatter.format(Math.round(value));
}

export function formatDecimal(value: number, digits = 1): string {
  return new Intl.NumberFormat("es-ES", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

/** 17320000 -> "17,32 M" */
export function formatCompact(value: number): string {
  return compactFormatter.format(value).replace(/\u00A0/g, " ");
}

/** 0.023 (ratio) -> "+2,3 %" ; -0.015 -> "-1,5 %" */
export function formatPercentRatio(ratio: number, digits = 1): string {
  const sign = ratio > 0 ? "+" : ratio < 0 ? "-" : "";
  return `${sign}${formatDecimal(Math.abs(ratio * 100), digits)}${NBSP}%`;
}

/** 2.3 (percentage points) -> "+2,3 %" */
export function formatVariation(pct: number | null, digits = 1): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  const sign = pct > 0 ? "+" : pct < 0 ? "-" : "";
  return `${sign}${formatDecimal(Math.abs(pct), digits)}${NBSP}%`;
}

/** 0.023 (ratio) -> "2,3 %" (no sign) */
export function formatShare(ratio: number, digits = 1): string {
  return `${formatDecimal(ratio * 100, digits)}${NBSP}%`;
}

/** 42 -> "42 s" ; 102 -> "1 min 42 s" */
export function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${formatDecimal(seconds, 0)}${NBSP}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  return rest === 0
    ? `${minutes}${NBSP}min`
    : `${minutes}${NBSP}min${NBSP}${rest}${NBSP}s`;
}

export function formatHours(hours: number): string {
  return `${formatDecimal(hours, 1)}${NBSP}h`;
}

const shortDateFormatter = new Intl.DateTimeFormat("es-ES", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

const longDateFormatter = new Intl.DateTimeFormat("es-ES", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "2026-11-15" -> "15 nov" */
export function formatDateShort(iso: string): string {
  return shortDateFormatter.format(parseIsoDate(iso)).replace(/\./g, "");
}

/** "2026-11-15" -> "15 nov 2026" */
export function formatDateLong(iso: string): string {
  return longDateFormatter.format(parseIsoDate(iso)).replace(/\./g, "");
}

/** "2026-11-15" -> "15/11/2026" */
export function formatDateNumeric(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

export function formatMetric(format: string, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  switch (format) {
    case "compact":
      return formatCompact(value);
    case "percent":
      return formatShare(value / 100, 1);
    case "percentPoints":
      return `${formatDecimal(value, 1)}${NBSP}%`;
    case "seconds":
      return formatSeconds(value);
    case "hours":
      return formatHours(value);
    case "decimal":
      return formatDecimal(value, 1);
    case "integer":
    default:
      return formatInteger(value);
  }
}

/** "15 nov – 14 dic 2026" (year shown once when both dates share it). */
export function formatPeriodLabel(from: string, to: string): string {
  if (from === to) return formatDateLong(from);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  if (sameYear) {
    return `${formatDateShort(from)} – ${formatDateLong(to)}`;
  }
  return `${formatDateLong(from)} – ${formatDateLong(to)}`;
}

/** Exact datetime in Europe/Madrid: "15 dic 2026, 06:00" */
export function formatDateTime(iso: string | null): string {
  if (!iso) return "Sin actualizar";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Sin actualizar";
  const day = new Intl.DateTimeFormat("es-ES", {
    timeZone: MADRID_TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
  })
    .format(date)
    .replace(/\./g, "");
  return `${day}, ${timeInMadrid(date)}`;
}

/** Relative label for the header: "Hoy, 06:00" / "Ayer, 06:00" / "13 dic, 06:00". */
export function formatUpdatedLabel(iso: string | null, todayIso: string): string {
  if (!iso) return "Sin actualizar";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Sin actualizar";
  const dateIso = isoDateInMadrid(iso);
  const time = timeInMadrid(date);
  if (dateIso === todayIso) return `Hoy, ${time}`;
  const yesterday = new Date(`${todayIso}T00:00:00.000Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const yesterdayIso = yesterday.toISOString().slice(0, 10);
  if (dateIso === yesterdayIso) return `Ayer, ${time}`;
  return `${formatDateShort(dateIso)}, ${time}`;
}

export function formatMetricLabel(value: number | null, format: string): string {
  return formatMetric(format, value);
}
