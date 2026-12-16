/**
 * Pure parser for Spotify for Creators CSV exports (T16, manual admin import).
 *
 * No network, no global mutable state: the caller passes the file texts and
 * receives ready-to-store rows for the `AnalyticsStore` contract. Every figure
 * comes straight from the CSV columns; missing data stays `null` and daily
 * unique audiences are averaged (never summed).
 */

import { todayInMadrid } from "./format";
import { isValidIsoDate, previousWindow, type DateWindow } from "./period";
import { buildCollectWindows } from "./providers/types";
import type {
  DailyMetricRow,
  DemographicRow,
  PeriodExtrasRow,
  StoredPostRow,
} from "./store";
import type { IsoDate, PlatformId } from "./types";

export type SpotifyImportFileKind =
  | "performance"
  | "engagement"
  | "audienceSegments"
  | "dailyImpressions"
  | "gender"
  | "ageByGender"
  | "geoLocation"
  | "episodeCompletionRates"
  | "topEpisodesConsumption"
  | "topEpisodesImpressions"
  | "trendsFirst7Days"
  | "weekOverWeekRetention"
  | "apps"
  | "unknown";

export interface SpotifyImportFileReport {
  name: string;
  kind: SpotifyImportFileKind;
  rows: number;
  error?: string;
}

export interface SpotifyCsvFile {
  name: string;
  text: string;
  /** Fecha de modificación (ms) para preferir el export más reciente del mismo tipo. */
  mtimeMs?: number;
}

export interface ParseSpotifyCsvOptions {
  /** Today's date in Europe/Madrid (`YYYY-MM-DD`); defaults to the real today. */
  today?: IsoDate;
}

export interface SpotifyImportResult {
  daily: DailyMetricRow[];
  periodWindows: PeriodExtrasRow[];
  posts: StoredPostRow[];
  demographics: DemographicRow[];
  statusMessage: string;
  files: SpotifyImportFileReport[];
}

const PLATFORM: PlatformId = "spotify";
// ---------------------------------------------------------------------------
// Small robust CSV reader (quoted fields, BOM, CRLF)
// ---------------------------------------------------------------------------

export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let index = 0;

  const finishRow = (): void => {
    row.push(field);
    field = "";
    rows.push(row);
    row = [];
  };

  while (index < source.length) {
    const char = source[index];
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }

    if (char === '"' && field.length === 0) {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (char === ",") {
      row.push(field);
      field = "";
      index += 1;
      continue;
    }
    if (char === "\r") {
      if (source[index + 1] === "\n") index += 1;
      finishRow();
      index += 1;
      continue;
    }
    if (char === "\n") {
      finishRow();
      index += 1;
      continue;
    }
    field += char;
    index += 1;
  }

  if (field.length > 0 || row.length > 0) finishRow();
  return rows;
}

// ---------------------------------------------------------------------------
// Value parsing
// ---------------------------------------------------------------------------

export function parseSpanishDate(value: string): IsoDate | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (isValidIsoDate(trimmed)) return trimmed;
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidIsoDate(iso) ? iso : null;
}

function parseNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const trimmed = value.replace(/\u00A0/g, " ").trim();
  if (trimmed.length === 0) return null;
  const cleaned = trimmed.replace(/\s+/g, "");
  const candidate = cleaned.includes(",") && !cleaned.includes(".")
    ? cleaned.replace(",", ".")
    : cleaned;
  const parsed = Number(candidate);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseEpisodeUri(uri: string): string | null {
  const trimmed = uri.trim();
  const match = /^spotify:episode:([A-Za-z0-9]+)$/.exec(trimmed);
  return match ? match[1] : null;
}

// ---------------------------------------------------------------------------
// Header detection
// ---------------------------------------------------------------------------

const normalizeHeader = (value: string): string =>
  value.replace(/^\uFEFF/, "").replace(/\s+/g, " ").trim();

const headerKey = (value: string): string => normalizeHeader(value).toLowerCase();

type HeaderIndex = Map<string, number>;

interface Table {
  headers: string[];
  headerIndex: HeaderIndex;
  rows: string[][];
}

function buildTable(rawRows: string[][]): Table {
  const rawHeaders = rawRows[0] ?? [];
  const headers = rawHeaders.map(normalizeHeader);
  const headerIndex: HeaderIndex = new Map();
  headers.forEach((header, position) => {
    const key = headerKey(header);
    if (key.length > 0 && !headerIndex.has(key)) headerIndex.set(key, position);
  });
  const rows = rawRows.slice(1).filter((row) =>
    row.some((cell) => cell.trim().length > 0),
  );
  return { headers, headerIndex, rows };
}

const has = (table: Table, name: string): boolean =>
  table.headerIndex.has(headerKey(name));

const cell = (row: string[], table: Table, name: string): string => {
  const position = table.headerIndex.get(headerKey(name));
  if (position === undefined) return "";
  return row[position] ?? "";
};

const hasAny = (table: Table, names: readonly string[]): boolean =>
  names.some((name) => has(table, name));

/** Primera columna presente de una lista de alias (Spotify renombra cabeceras). */
const cellAny = (row: string[], table: Table, names: readonly string[]): string => {
  for (const name of names) {
    if (has(table, name)) return cell(row, table, name);
  }
  return "";
};

function detectKind(table: Table): SpotifyImportFileKind {
  if (has(table, "Aplicación") && has(table, "Porcentaje")) return "apps";
  if (has(table, "Género") && has(table, "Porcentaje")) return "gender";
  if (has(table, "Edad") && has(table, "Porcentaje total")) return "ageByGender";
  if (has(table, "Ubicación") && has(table, "Porcentaje")) return "geoLocation";
  if (
    hasAny(table, ["Semana que empieza", "Semana que comienza"]) &&
    has(table, "Tasa de retención (%)")
  ) {
    return "weekOverWeekRetention";
  }
  const titleCol = ["Título del episodio", "Nombre del episodio"].find((n) => has(table, n));
  const uriCol = ["URI del episodio", "Código URI del episodio"].find((n) => has(table, n));
  if (titleCol) {
    if (has(table, "Tasa de finalización (%)")) return "episodeCompletionRates";
    if (hasAny(table, ["Impresiones totales", "Total de impresiones"])) {
      return "topEpisodesImpressions";
    }
    if (has(table, "Tiempo de consumo (horas)") && uriCol) {
      return "topEpisodesConsumption";
    }
    if (
      has(table, "Rendimiento") &&
      hasAny(table, ["Escuchas y descargas", "Reproducciones y descargas"])
    ) {
      return "trendsFirst7Days";
    }
  }
  if (has(table, "Fecha")) {
    if (
      hasAny(table, [
        "Escuchas y descargas",
        "Escuchas (en Spotify)",
        "Reproducciones y descargas",
        "Reproducciones (en Spotify)",
      ]) ||
      has(table, "Audiencia")
    ) {
      return "performance";
    }
    if (has(table, "Tiempo de consumo (horas)") || has(table, "Seguidores")) {
      return "engagement";
    }
    if (
      has(table, "Total") &&
      has(table, "Recurrente") &&
      has(table, "Nueva")
    ) {
      return "audienceSegments";
    }
    if (has(table, "Impresiones")) return "dailyImpressions";
  }
  return "unknown";
}

// ---------------------------------------------------------------------------
// Demographics mappings
// ---------------------------------------------------------------------------

const GENDER_LABELS: Record<string, string> = {
  masculino: "Hombres",
  femenino: "Mujeres",
  "no binario": "No binario",
  "no especificado": "Sin especificar",
  "sin especificar": "Sin especificar",
};

const COUNTRY_LABELS: Record<string, string> = {
  spain: "España",
  mexico: "México",
  argentina: "Argentina",
  colombia: "Colombia",
  chile: "Chile",
  "united states": "Estados Unidos",
  peru: "Perú",
  ecuador: "Ecuador",
  venezuela: "Venezuela",
  bolivia: "Bolivia",
  uruguay: "Uruguay",
  brazil: "Brasil",
  germany: "Alemania",
  france: "Francia",
  "united kingdom": "Reino Unido",
  ireland: "Irlanda",
  italy: "Italia",
  portugal: "Portugal",
  netherlands: "Países Bajos",
  belgium: "Bélgica",
  switzerland: "Suiza",
  austria: "Austria",
  sweden: "Suecia",
  norway: "Noruega",
  denmark: "Dinamarca",
  finland: "Finlandia",
  poland: "Polonia",
  andorra: "Andorra",
  japan: "Japón",
  canada: "Canadá",
  australia: "Australia",
  morocco: "Marruecos",
};

function translateGender(raw: string): string {
  const trimmed = raw.trim();
  return GENDER_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

function translateCountry(raw: string): string {
  const trimmed = raw.trim();
  return COUNTRY_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

// ---------------------------------------------------------------------------
// Intermediate parsed data
// ---------------------------------------------------------------------------

interface PerformanceDay {
  views: number | null;
  audience: number | null;
}

interface EngagementDay {
  hours: number | null;
  followers: number | null;
}

interface EpisodeRecord {
  postId: string;
  title: string;
  publishedAt: IsoDate | null;
}

interface RetentionWeek {
  weekStart: IsoDate;
  rate: number;
}

interface ParsedFiles {
  performance: Map<IsoDate, PerformanceDay>;
  engagement: Map<IsoDate, EngagementDay>;
  impressions: Map<IsoDate, number | null>;
  episodes: Map<string, EpisodeRecord>;
  retention: RetentionWeek[];
  demographics: DemographicRow[];
}

const emptyParsed = (): ParsedFiles => ({
  performance: new Map(),
  engagement: new Map(),
  impressions: new Map(),
  episodes: new Map(),
  retention: [],
  demographics: [],
});

function mergeEpisode(
  episodes: Map<string, EpisodeRecord>,
  postId: string,
  title: string,
  publishedAt: IsoDate | null,
): void {
  const existing = episodes.get(postId);
  if (!existing) {
    episodes.set(postId, { postId, title, publishedAt });
    return;
  }
  if (existing.title.length === 0 && title.length > 0) existing.title = title;
  if (existing.publishedAt === null && publishedAt !== null) {
    existing.publishedAt = publishedAt;
  }
}

const isBinaryLike = (text: string): boolean => {
  if (text.includes("\u0000")) return true;
  let replacements = 0;
  for (const char of text) {
    if (char === "\uFFFD") replacements += 1;
  }
  return text.length > 0 && replacements / text.length > 0.02;
};

// ---------------------------------------------------------------------------
// Main parser
// ---------------------------------------------------------------------------

function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sum(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((total, value) => total + value, 0);
}

function pctVariation(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

const inWindow = (day: IsoDate, window: DateWindow): boolean =>
  day >= window.from && day <= window.to;

/** Una sola fila por (platform, kind, label); la última gana. */
function dedupeDemographics(rows: DemographicRow[]): DemographicRow[] {
  const byKey = new Map<string, DemographicRow>();
  for (const row of rows) {
    byKey.set(`${row.platform}|${row.kind}|${row.label}`, row);
  }
  return [...byKey.values()];
}

export function parseSpotifyCsvFiles(
  files: readonly SpotifyCsvFile[],
  options: ParseSpotifyCsvOptions = {},
): SpotifyImportResult {
  const today = options.today ?? todayInMadrid();
  const parsed = emptyParsed();
  const report: SpotifyImportFileReport[] = [];
  let importedFiles = 0;

  // Si hay varias exportaciones del mismo tipo (p. ej. una carpeta con CSV
  // antiguos y nuevos mezclados), sólo se procesa la más reciente por `mtimeMs`
  // (a igualdad, la última de la lista). Las demás se reportan como omitidas.
  const skippedOlder = new Map<string, { winner: string; kind: SpotifyImportFileKind }>();
  {
    const bestByKind = new Map<SpotifyImportFileKind, { name: string; mtime: number }>();
    for (const probe of files) {
      let probeTable: Table | null = null;
      try {
        if (!isBinaryLike(probe.text) && probe.text.trim().length > 0) {
          probeTable = buildTable(parseCsv(probe.text));
        }
      } catch {
        probeTable = null;
      }
      if (!probeTable) continue;
      const probeKind = detectKind(probeTable);
      if (probeKind === "unknown" || probeKind === "apps") continue;
      const mtime = probe.mtimeMs ?? 0;
      const current = bestByKind.get(probeKind);
      if (!current) {
        bestByKind.set(probeKind, { name: probe.name, mtime });
      } else if (mtime >= current.mtime) {
        skippedOlder.set(current.name, { winner: probe.name, kind: probeKind });
        bestByKind.set(probeKind, { name: probe.name, mtime });
      } else {
        skippedOlder.set(probe.name, { winner: current.name, kind: probeKind });
      }
    }
  }

  for (const file of files) {
    const name = file.name;
    const text = file.text;
    const olderReason = skippedOlder.get(name);
    if (olderReason) {
      report.push({
        name,
        kind: olderReason.kind,
        rows: 0,
        error: `Export antiguo ignorado: se usa el más reciente del mismo tipo (${olderReason.winner}).`,
      });
      continue;
    }
    if (isBinaryLike(text)) {
      report.push({
        name,
        kind: "unknown",
        rows: 0,
        error: "El fichero no parece texto CSV (contenido binario o codificación no UTF-8).",
      });
      continue;
    }
    if (text.trim().length === 0) {
      report.push({
        name,
        kind: "unknown",
        rows: 0,
        error: "El fichero está vacío.",
      });
      continue;
    }

    let table: Table;
    try {
      table = buildTable(parseCsv(text));
    } catch {
      report.push({
        name,
        kind: "unknown",
        rows: 0,
        error: "No se pudo leer el CSV.",
      });
      continue;
    }
    const kind = detectKind(table);
    if (kind === "unknown") {
      report.push({
        name,
        kind,
        rows: 0,
        error: `No se reconoce el tipo de CSV de Spotify (columnas: ${table.headers.join(", ") || "vacío"}).`,
      });
      continue;
    }
    if (kind === "apps") {
      report.push({
        name,
        kind,
        rows: 0,
        error: "El CSV de aplicaciones no se importa (fuera de alcance).",
      });
      continue;
    }

    let rowsParsed = 0;

    switch (kind) {
      case "performance": {
        const spotifyCol = [
          "Escuchas (en Spotify)",
          "Reproducciones (en Spotify)",
        ].find((n) => has(table, n));
        const totalCol = [
          "Escuchas y descargas",
          "Reproducciones y descargas",
        ].find((n) => has(table, n));
        const hasAudience = has(table, "Audiencia");
        for (const row of table.rows) {
          const day = parseSpanishDate(cell(row, table, "Fecha"));
          if (!day) continue;
          rowsParsed += 1;
          const spotifyPlays = spotifyCol
            ? parseNumber(cell(row, table, spotifyCol))
            : null;
          const totalPlays = totalCol
            ? parseNumber(cell(row, table, totalCol))
            : null;
          const views = spotifyCol ? spotifyPlays : totalPlays;
          const audience = hasAudience
            ? parseNumber(cell(row, table, "Audiencia"))
            : null;
          parsed.performance.set(day, { views, audience });
        }
        break;
      }
      case "engagement": {
        const hasHours = has(table, "Tiempo de consumo (horas)");
        const hasFollowers = has(table, "Seguidores");
        for (const row of table.rows) {
          const day = parseSpanishDate(cell(row, table, "Fecha"));
          if (!day) continue;
          rowsParsed += 1;
          const hours = hasHours
            ? parseNumber(cell(row, table, "Tiempo de consumo (horas)"))
            : null;
          const followers = hasFollowers
            ? parseNumber(cell(row, table, "Seguidores"))
            : null;
          parsed.engagement.set(day, { hours, followers });
        }
        break;
      }
      case "audienceSegments": {
        for (const row of table.rows) {
          const day = parseSpanishDate(cell(row, table, "Fecha"));
          if (!day) continue;
          rowsParsed += 1;
          // Recognised file, but daily listeners are taken from the
          // Performance export (`Audiencia`) as defined by the import contract.
        }
        break;
      }
      case "dailyImpressions": {
        for (const row of table.rows) {
          const day = parseSpanishDate(cell(row, table, "Fecha"));
          if (!day) continue;
          rowsParsed += 1;
          parsed.impressions.set(
            day,
            parseNumber(cell(row, table, "Impresiones")),
          );
        }
        break;
      }
      case "gender": {
        for (const row of table.rows) {
          const label = cell(row, table, "Género").trim();
          const percentage = parseNumber(cell(row, table, "Porcentaje"));
          if (label.length === 0 || percentage === null) continue;
          rowsParsed += 1;
          parsed.demographics.push({
            platform: PLATFORM,
            kind: "gender",
            label: translateGender(label),
            share: percentage / 100,
          });
        }
        break;
      }
      case "ageByGender": {
        for (const row of table.rows) {
          const label = cell(row, table, "Edad").trim();
          const percentage = parseNumber(cell(row, table, "Porcentaje total"));
          if (label.length === 0 || percentage === null) continue;
          rowsParsed += 1;
          parsed.demographics.push({
            platform: PLATFORM,
            kind: "age",
            label,
            share: percentage / 100,
          });
        }
        break;
      }
      case "geoLocation": {
        for (const row of table.rows) {
          const label = cell(row, table, "Ubicación").trim();
          const percentage = parseNumber(cell(row, table, "Porcentaje"));
          if (label.length === 0 || percentage === null) continue;
          rowsParsed += 1;
          parsed.demographics.push({
            platform: PLATFORM,
            kind: "country",
            label: translateCountry(label),
            share: percentage / 100,
          });
        }
        break;
      }
      case "episodeCompletionRates":
      case "topEpisodesConsumption":
      case "topEpisodesImpressions": {
        for (const row of table.rows) {
          const title = cellAny(row, table, ["Título del episodio", "Nombre del episodio"]).trim();
          const uri = cellAny(row, table, ["URI del episodio", "Código URI del episodio"]);
          const publishedAt = parseSpanishDate(
            cell(row, table, "Fecha de publicación"),
          );
          if (title.length === 0 && uri.trim().length === 0) continue;
          rowsParsed += 1;
          const postId = parseEpisodeUri(uri);
          if (!postId) continue;
          mergeEpisode(parsed.episodes, postId, title, publishedAt);
        }
        break;
      }
      case "trendsFirst7Days": {
        for (const row of table.rows) {
          const title = cellAny(row, table, ["Título del episodio", "Nombre del episodio"]).trim();
          const publishedAt = parseSpanishDate(
            cell(row, table, "Fecha de publicación"),
          );
          if (title.length === 0 && publishedAt === null) continue;
          rowsParsed += 1;
          // Recognised file (first-7-day plays per episode). It carries no
          // episode URI, so it cannot be merged into `analytics_posts`
          // without inventing an id.
        }
        break;
      }
      case "weekOverWeekRetention": {
        for (const row of table.rows) {
          const weekStart = parseSpanishDate(
            cellAny(row, table, ["Semana que empieza", "Semana que comienza"]),
          );
          const rate = parseNumber(cell(row, table, "Tasa de retención (%)"));
          if (!weekStart || rate === null) continue;
          rowsParsed += 1;
          parsed.retention.push({ weekStart, rate });
        }
        break;
      }
      default:
        break;
    }

    importedFiles += 1;
    report.push({ name, kind, rows: rowsParsed });
  }

  // --- episodes/posts ------------------------------------------------------
  const posts: StoredPostRow[] = [...parsed.episodes.values()]
    .map((episode) => ({
      platform: PLATFORM,
      postId: episode.postId,
      type: "episode" as const,
      title: episode.title.length > 0 ? episode.title : null,
      publishedAt: episode.publishedAt,
      thumbnailUrl: null,
      url: `https://open.spotify.com/episode/${episode.postId}`,
      views: null,
      likes: null,
      comments: null,
      shares: null,
      engagementRate: null,
    }))
    .sort((left, right) => {
      const leftKey = `${left.publishedAt ?? ""}|${left.postId}`;
      const rightKey = `${right.publishedAt ?? ""}|${right.postId}`;
      return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
    });

  const postsByDay = new Map<IsoDate, number>();
  for (const post of posts) {
    if (post.publishedAt === null) continue;
    postsByDay.set(
      post.publishedAt,
      (postsByDay.get(post.publishedAt) ?? 0) + 1,
    );
  }

  // --- daily series --------------------------------------------------------
  const allDays = new Set<IsoDate>();
  for (const day of parsed.performance.keys()) allDays.add(day);
  for (const day of parsed.engagement.keys()) allDays.add(day);
  for (const day of parsed.impressions.keys()) allDays.add(day);
  for (const day of postsByDay.keys()) allDays.add(day);
  const sortedDays = [...allDays].sort();

  const engagementDays = [...parsed.engagement.keys()].sort();
  const firstEngagementDay = engagementDays[0] ?? null;

  let lastFollowSnapshot: number | null = null;
  const followersByDay = new Map<IsoDate, number | null>();
  if (firstEngagementDay !== null) {
    for (const day of sortedDays) {
      if (day < firstEngagementDay) {
        followersByDay.set(day, null);
        continue;
      }
      const entry = parsed.engagement.get(day);
      // `Seguidores` es el TOTAL acumulado que exporta Spotify (no altas del día);
      // los días con 0 o sin valor arrastran el último total conocido.
      if (entry && entry.followers !== null && entry.followers > 0) {
        lastFollowSnapshot = entry.followers;
      }
      followersByDay.set(day, lastFollowSnapshot);
    }
  }

  const daily: DailyMetricRow[] = sortedDays.map((day) => {
    const performance = parsed.performance.get(day);
    const engagement = parsed.engagement.get(day);
    return {
      platform: PLATFORM,
      day,
      followers: followersByDay.get(day) ?? null,
      views: performance?.views ?? null,
      reach: null,
      posts: postsByDay.get(day) ?? 0,
      extras: {
        listeners: performance?.audience ?? null,
        impressions: parsed.impressions.get(day) ?? null,
        consumptionHours: engagement?.hours ?? null,
      },
    };
  });

  // --- period windows (7/30/90d current + previous) ------------------------
  const windows: DateWindow[] = [];
  for (const presetWindow of buildCollectWindows(today)) {
    windows.push({
      from: presetWindow.from,
      to: presetWindow.to,
      days: presetWindow.days,
    });
    windows.push(previousWindow(presetWindow));
  }

  const averageAudience = (window: DateWindow): number | null => {
    const values: number[] = [];
    for (const [day, entry] of parsed.performance) {
      if (!inWindow(day, window)) continue;
      if (entry.audience === null || !Number.isFinite(entry.audience)) continue;
      values.push(entry.audience);
    }
    return average(values);
  };

  const periodWindows: PeriodExtrasRow[] = windows.map((window) => {
    const hours: number[] = [];
    for (const [day, entry] of parsed.engagement) {
      if (!inWindow(day, window)) continue;
      if (entry.hours === null || !Number.isFinite(entry.hours)) continue;
      hours.push(entry.hours);
    }

    const currentAudience = averageAudience(window);
    const previousAudience = averageAudience(previousWindow(window));

    const retentionRates = parsed.retention
      .filter((entry) => inWindow(entry.weekStart, window))
      .map((entry) => entry.rate);

    const extras: Record<string, number | null> = {
      consumptionHours: sum(hours),
      listeners: currentAudience,
      retention: average(retentionRates),
      audienceTrend: pctVariation(currentAudience, previousAudience),
    };

    return {
      platform: PLATFORM,
      fromDate: window.from,
      toDate: window.to,
      extras,
    };
  });

  const statusMessage = buildStatusMessage(importedFiles, today);

  return {
    daily,
    periodWindows,
    posts,
    demographics: dedupeDemographics(parsed.demographics),
    statusMessage,
    files: report,
  };
}

export function buildStatusMessage(fileCount: number, today: IsoDate): string {
  return (
    `Importado desde CSV de Spotify for Creators (${fileCount} ficheros) — ${today}. ` +
    `Seguidores: total acumulado diario exportado por Spotify for Creators ` +
    "(en días sin dato se arrastra el último total conocido). " +
    "Oyentes: media de audiencia diaria única (los únicos diarios no se suman entre días). " +
    "Horas de consumo: suma de horas diarias del CSV. " +
    "Retención: media semanal exportada. " +
    "Publicaciones: solo los episodios exportados en los CSV (cobertura parcial)."
  );
}

