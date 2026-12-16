/** Loaded only when a chart is needed on the private analytics panel. */
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Filler,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
  type ChartConfiguration,
  type Plugin,
  type ScriptableContext,
  type TooltipItem,
} from "chart.js";
import {
  formatCompact,
  formatDateLong,
  formatDateShort,
  formatInteger,
  formatShare,
} from "../lib/analytics/format";
import { readJsonScript } from "./analytics-json";

Chart.register(
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  DoughnutController,
  Filler,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
);

const FONT_FAMILY = '"Google Sans Variable", "Google Sans", sans-serif';
const TEXT_SECONDARY = "#A0A8BD";
const TEXT_PRIMARY = "#F5F7FA";
const GRID_COLOR = "#1B2134";
const CHART_PRIMARY = "#8985FF";
const CHART_PRIMARY_HOVER = "#A5A2FF";
const TOOLTIP_BG = "#0B0E1C";
const TOOLTIP_BORDER = "#252B40";
const CARD_BG = "#101426";
const DONUT_COLORS = [
  "#8985FF",
  "#38BDF8",
  "#2E3650",
  "#FFB547",
  "#FF647C",
  "#A0A8BD",
];

export interface ManagedChart {
  destroy(): void;
  resize(): void;
}

interface ChartDatasetData {
  id: string;
  label: string;
  data: (number | null)[];
}

interface ChartSeriesData {
  labels: string[];
  datasets: ChartDatasetData[];
}

interface ChartDataPayload {
  followers?: ChartSeriesData;
  views?: ChartSeriesData;
  detail?: {
    platform: string;
    kind: "line" | "bar";
    unit: string;
    series: ChartSeriesData;
  };
}

export interface DemographicSlice {
  label: string;
  share: number;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function hasData(values: (number | null)[]): boolean {
  return values.some(
    (value) => value !== null && Number.isFinite(value),
  );
}

/* --------------------------------------------------------------------------
   Charts
   -------------------------------------------------------------------------- */

const charts = new Map<string, ManagedChart>();

function destroyChart(key: string): void {
  const existing = charts.get(key);
  if (existing) {
    try {
      existing.destroy();
    } catch {
      /* ignore */
    }
    charts.delete(key);
  }
}

function setChartEmptyState(
  card: HTMLElement,
  key: string,
  empty: boolean,
): void {
  const wrap = card.querySelector<HTMLElement>(
    `[data-chart-wrap="${key}"]`,
  );
  const message = card.querySelector<HTMLElement>(
    `[data-chart-empty="${key}"]`,
  );
  if (wrap) wrap.hidden = empty;
  if (message) message.hidden = !empty;
}

function baseTooltipOptions() {
  return {
    backgroundColor: TOOLTIP_BG,
    borderColor: TOOLTIP_BORDER,
    borderWidth: 1,
    titleColor: TEXT_PRIMARY,
    bodyColor: TEXT_PRIMARY,
    padding: 12,
    cornerRadius: 10,
    displayColors: false,
    titleFont: { family: FONT_FAMILY, size: 13, weight: 600 },
    bodyFont: { family: FONT_FAMILY, size: 13, weight: 400 },
  } as const;
}

function xScaleOptions(labels: string[]) {
  return {
    grid: { display: false },
    border: { color: GRID_COLOR },
    ticks: {
      color: TEXT_SECONDARY,
      font: { family: FONT_FAMILY, size: 12 },
      maxRotation: 0,
      autoSkip: true,
      maxTicksLimit: 7,
      callback: (value: string | number, index: number) => {
        const label =
          labels[index] ?? (typeof value === "string" ? value : "");
        return label ? formatDateShort(label) : "";
      },
    },
  };
}

function yScaleOptions(beginAtZero: boolean) {
  return {
    beginAtZero,
    grid: { color: GRID_COLOR },
    border: { display: false },
    ticks: {
      color: TEXT_SECONDARY,
      font: { family: FONT_FAMILY, size: 12 },
      maxTicksLimit: 6,
      callback: (value: string | number) => formatCompact(Number(value)),
    },
  };
}

/** Reference line at the mean of the drawn bars ("Media"). */
const averageLinePlugin: Plugin<"bar"> = {
  id: "anAverageLine",
  afterDatasetsDraw(chart) {
    const { ctx, chartArea, data } = chart;
    if (!chartArea) return;
    const dataset = data.datasets[0];
    if (!dataset) return;
    const values = (dataset.data as (number | null)[]).filter(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value),
    );
    if (values.length === 0) return;
    const average =
      values.reduce((total, value) => total + value, 0) / values.length;
    const y = chart.scales.y.getPixelForValue(average);
    if (!Number.isFinite(y) || y < chartArea.top || y > chartArea.bottom) {
      return;
    }
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(160, 168, 189, 0.7)";
    ctx.moveTo(chartArea.left, y);
    ctx.lineTo(chartArea.right, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `600 11px ${FONT_FAMILY}`;
    ctx.fillStyle = TEXT_SECONDARY;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText("Media", chartArea.right - 4, y - 4);
    ctx.restore();
  },
};

function createLineChart(
  canvas: HTMLCanvasElement,
  labels: string[],
  data: (number | null)[],
  unit: string,
): ManagedChart | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const animation = prefersReducedMotion() ? false : { duration: 180 };
  const dense = labels.length > 45;
  const config: ChartConfiguration<"line"> = {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          data,
          borderColor: CHART_PRIMARY,
          backgroundColor: (context: ScriptableContext<"line">) => {
            const area = context.chart.chartArea;
            if (!area) return "rgba(137, 133, 255, 0.12)";
            const gradient = context.chart.ctx.createLinearGradient(
              0,
              area.top,
              0,
              area.bottom,
            );
            gradient.addColorStop(0, "rgba(137, 133, 255, 0.32)");
            gradient.addColorStop(0.7, "rgba(137, 133, 255, 0.06)");
            gradient.addColorStop(1, "rgba(137, 133, 255, 0)");
            return gradient;
          },
          fill: true,
          borderWidth: 2.5,
          tension: 0.35,
          spanGaps: false,
          pointRadius: (context: ScriptableContext<"line">) => {
            const index = context.dataIndex;
            if (index === labels.length - 1) return 4;
            return dense ? 0 : 2.5;
          },
          pointHoverRadius: 6,
          pointHoverBorderWidth: 2,
          pointHoverBorderColor: CARD_BG,
          pointHoverBackgroundColor: CHART_PRIMARY,
          pointHitRadius: 14,
          pointBackgroundColor: CHART_PRIMARY,
          pointBorderColor: CARD_BG,
          pointBorderWidth: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation,
      interaction: { mode: "index", intersect: false },
      scales: {
        x: xScaleOptions(labels),
        y: yScaleOptions(false),
      },
      plugins: {
        tooltip: {
          ...baseTooltipOptions(),
          callbacks: {
            title: (items: TooltipItem<"line">[]) => {
              const item = items[0];
              const label = item ? labels[item.dataIndex] : undefined;
              return label ? formatDateLong(label) : "";
            },
            label: (item: TooltipItem<"line">) => {
              const raw = item.raw;
              if (typeof raw !== "number" || !Number.isFinite(raw)) {
                return "Sin dato";
              }
              return `${formatInteger(raw)} ${unit}`;
            },
          },
        },
      },
    },
  };
  return new Chart(ctx, config);
}

function createBarChart(
  canvas: HTMLCanvasElement,
  labels: string[],
  data: (number | null)[],
  unit: string,
): ManagedChart | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const animation = prefersReducedMotion() ? false : { duration: 180 };
  const config: ChartConfiguration<"bar"> = {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          data,
          backgroundColor: (context: ScriptableContext<"bar">) => {
            const area = context.chart.chartArea;
            if (!area) return "rgba(137, 133, 255, 0.85)";
            const gradient = context.chart.ctx.createLinearGradient(
              0,
              area.top,
              0,
              area.bottom,
            );
            gradient.addColorStop(0, CHART_PRIMARY);
            gradient.addColorStop(1, "rgba(137, 133, 255, 0.35)");
            return gradient;
          },
          hoverBackgroundColor: CHART_PRIMARY_HOVER,
          borderRadius: 6,
          borderSkipped: "bottom",
          maxBarThickness: 18,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation,
      interaction: { mode: "index", intersect: false },
      scales: {
        x: xScaleOptions(labels),
        y: yScaleOptions(true),
      },
      plugins: {
        tooltip: {
          ...baseTooltipOptions(),
          callbacks: {
            title: (items: TooltipItem<"bar">[]) => {
              const item = items[0];
              const label = item ? labels[item.dataIndex] : undefined;
              return label ? formatDateLong(label) : "";
            },
            label: (item: TooltipItem<"bar">) => {
              const raw = item.raw;
              if (typeof raw !== "number" || !Number.isFinite(raw)) {
                return "Sin dato";
              }
              return `${formatInteger(raw)} ${unit}`;
            },
          },
        },
      },
    },
    plugins: [averageLinePlugin],
  };
  return new Chart(ctx, config);
}

export function createDoughnutChart(
  canvas: HTMLCanvasElement,
  slices: DemographicSlice[],
): ManagedChart | null {
  const ctx = canvas.getContext("2d");
  if (!ctx || slices.length === 0) return null;
  const animation = prefersReducedMotion() ? false : { duration: 180 };
  const config: ChartConfiguration<"doughnut"> = {
    type: "doughnut",
    data: {
      labels: slices.map((slice) => slice.label),
      datasets: [
        {
          data: slices.map((slice) => slice.share * 100),
          backgroundColor: slices.map(
            (_slice, index) => DONUT_COLORS[index % DONUT_COLORS.length],
          ),
          borderWidth: 0,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "68%",
      animation,
      plugins: {
        tooltip: {
          ...baseTooltipOptions(),
          callbacks: {
            label: (item: TooltipItem<"doughnut">) => {
              const slice = slices[item.dataIndex];
              return slice
                ? `${slice.label}: ${formatShare(slice.share)}`
                : "";
            },
          },
        },
      },
    },
  };
  return new Chart(ctx, config);
}

export function initOverviewCharts(): void {
  const payload = readJsonScript<ChartDataPayload>("analytics-chart-data");
  if (!payload) return;

  document
    .querySelectorAll<HTMLElement>("[data-chart-card]")
    .forEach((card) => {
      const key = card.dataset.chartCard ?? "";
      if (!key) return;

      if (key === "detail") {
        initDetailChart(card, payload);
        return;
      }
      if (key !== "followers" && key !== "views") return;

      const series = key === "followers" ? payload.followers : payload.views;
      if (!series || series.datasets.length === 0) {
        setChartEmptyState(card, key, true);
        return;
      }

      const canvas = card.querySelector<HTMLCanvasElement>(
        `[data-chart-canvas="${key}"]`,
      );
      if (!canvas) return;
      const select = card.querySelector<HTMLSelectElement>(
        `[data-chart-select="${key}"]`,
      );

      const unitFor = (dataset: ChartDatasetData): string => {
        if (key === "followers") return "seguidores";
        return dataset.id === "spotify" || dataset.label.includes("(escuchas)")
          ? "escuchas"
          : "visualizaciones";
      };

      /* Quick "Vídeo / Audio" switch for the views chart. */
      const modeButtons = Array.from(
        card.querySelectorAll<HTMLButtonElement>("[data-chart-mode]"),
      );
      const modeDataset: Record<string, string> = {
        video: "all",
        audio: "spotify",
      };
      const noteElement = card.querySelector<HTMLElement>(
        `[data-chart-note="${key}"]`,
      );
      const syncMode = (datasetId: string): void => {
        if (modeButtons.length === 0) return;
        const mode = datasetId === "spotify" ? "audio" : "video";
        for (const button of modeButtons) {
          const active = button.dataset.chartMode === mode;
          button.classList.toggle("is-active", active);
          button.setAttribute("aria-pressed", active ? "true" : "false");
        }
      };

      const render = (datasetId: string): void => {
        const dataset =
          series.datasets.find((item) => item.id === datasetId) ??
          series.datasets[0];
        if (!dataset || !hasData(dataset.data)) {
          destroyChart(key);
          setChartEmptyState(card, key, true);
          if (noteElement) noteElement.hidden = true;
          syncMode(dataset?.id ?? datasetId);
          return;
        }
        setChartEmptyState(card, key, false);
        if (noteElement) noteElement.hidden = dataset.id !== "all";
        destroyChart(key);
        canvas.setAttribute(
          "aria-label",
          `${key === "followers" ? "Evolución de seguidores" : "Vistas de vídeo"}: ${dataset.label}`,
        );
        const chart =
          key === "followers"
            ? createLineChart(
                canvas,
                series.labels,
                dataset.data,
                unitFor(dataset),
              )
            : createBarChart(
                canvas,
                series.labels,
                dataset.data,
                unitFor(dataset),
              );
        if (chart) charts.set(key, chart);
        syncMode(dataset.id);
      };

      for (const button of modeButtons) {
        button.addEventListener("click", () => {
          const targetId = modeDataset[button.dataset.chartMode ?? ""];
          if (!targetId || !select) return;
          const exists = Array.from(select.options).some(
            (option) => option.value === targetId,
          );
          if (!exists) return;
          select.value = targetId;
          render(targetId);
        });
      }

      if (select) {
        select.addEventListener("change", () => render(select.value));
        render(select.value || series.datasets[0].id);
      } else {
        render(series.datasets[0].id);
      }
    });
}

function initDetailChart(
  card: HTMLElement,
  payload: ChartDataPayload,
): void {
  const detail = payload.detail;
  const series = detail?.series;
  const dataset = series?.datasets[0];
  if (!detail || !series || !dataset || !hasData(dataset.data)) {
    setChartEmptyState(card, "detail", true);
    return;
  }

  const canvas = card.querySelector<HTMLCanvasElement>(
    '[data-chart-canvas="detail"]',
  );
  if (!canvas) return;
  setChartEmptyState(card, "detail", false);
  const chart =
    detail.kind === "bar"
      ? createBarChart(canvas, series.labels, dataset.data, detail.unit)
      : createLineChart(canvas, series.labels, dataset.data, detail.unit);
  if (chart) charts.set("detail", chart);
}
