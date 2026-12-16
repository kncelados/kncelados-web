/**
 * Private analytics dashboard client.
 *
 * One module for every /analytics page. Everything is guarded by element
 * presence so the same bundle can run on the overview, the platform detail
 * and any page without charts, table or posts.
 */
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
import { buildReportCsv, type ReportCsvData } from "../lib/analytics/ui";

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

interface ManagedChart {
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
  report?: ReportCsvData;
}

interface DemographicSlice {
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

function readJsonScript<T>(id: string): T | null {
  const element = document.getElementById(id);
  if (!element || !element.textContent) return null;
  try {
    return JSON.parse(element.textContent) as T;
  } catch {
    return null;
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

function createDoughnutChart(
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

function initOverviewCharts(): void {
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

/* --------------------------------------------------------------------------
   Shared platform filter (auto-submit on mobile; detail route switch)
   -------------------------------------------------------------------------- */

function initPlatformFilter(): void {
  document
    .querySelectorAll<HTMLFormElement>("[data-platform-form]")
    .forEach((form) => {
      const select = form.querySelector<HTMLSelectElement>(
        "select[name='platform']",
      );
      if (!select) return;
      select.addEventListener("change", () => {
        const detailPlatform = form.dataset.detailPlatform ?? "";
        if (detailPlatform) {
          const params = new URLSearchParams();
          form
            .querySelectorAll<HTMLInputElement>("input[type='hidden']")
            .forEach((input) => {
              if (input.name) params.append(input.name, input.value);
            });
          params.set("platform", select.value);
          const target =
            select.value === "all"
              ? "/analytics"
              : `/analytics/${select.value}`;
          window.location.assign(`${target}?${params.toString()}`);
          return;
        }
        form.submit();
      });
    });
}

/* --------------------------------------------------------------------------
   Content clips: compact sortable list (views / date / title)
   -------------------------------------------------------------------------- */

function initContentSort(): void {
  document
    .querySelectorAll<HTMLElement>("[data-clip-list]")
    .forEach((list) => {
      const section = list.closest<HTMLElement>("section") ?? document.body;
      const buttons = Array.from(
        section.querySelectorAll<HTMLButtonElement>("[data-clip-sort]"),
      );
      const rows = Array.from(
        list.querySelectorAll<HTMLElement>("[data-clip-row]"),
      );
      if (buttons.length === 0 || rows.length === 0) return;

      type SortKey = "views" | "date" | "title";
      let key: SortKey = "views";
      let dir: "asc" | "desc" = "desc";

      const rawValue = (row: HTMLElement, sortKey: SortKey): string => {
        if (sortKey === "views") return row.dataset.sortViews ?? "";
        if (sortKey === "date") return row.dataset.sortDate ?? "";
        return row.dataset.sortTitle ?? "";
      };

      const apply = (): void => {
        const sorted = rows.slice().sort((a, b) => {
          const va = rawValue(a, key);
          const vb = rawValue(b, key);
          if (key === "views") {
            const aNum = va === "" ? Number.NaN : Number(va);
            const bNum = vb === "" ? Number.NaN : Number(vb);
            const aEmpty = !Number.isFinite(aNum);
            const bEmpty = !Number.isFinite(bNum);
            if (aEmpty && bEmpty) return 0;
            if (aEmpty) return 1;
            if (bEmpty) return -1;
            return dir === "asc" ? aNum - bNum : bNum - aNum;
          }
          const result = va.localeCompare(vb, "es", { sensitivity: "base" });
          return dir === "asc" ? result : -result;
        });
        for (const row of sorted) list.appendChild(row);
        for (const button of buttons) {
          const active = button.dataset.clipSort === key;
          button.dataset.dir = active ? dir : "";
          button.setAttribute("aria-pressed", active ? "true" : "false");
        }
      };

      for (const button of buttons) {
        button.addEventListener("click", () => {
          const next = button.dataset.clipSort;
          if (next !== "views" && next !== "date" && next !== "title") return;
          if (key === next) {
            dir = dir === "asc" ? "desc" : "asc";
          } else {
            key = next;
            dir = next === "title" ? "asc" : "desc";
          }
          apply();
        });
      }

      apply();
    });
}

/* --------------------------------------------------------------------------
   Sidebar drawer (small screens)
   -------------------------------------------------------------------------- */

function initSidebar(): void {
  const sidebar = document.querySelector<HTMLElement>("[data-sidebar]");
  const toggle = document.querySelector<HTMLButtonElement>(
    "[data-sidebar-toggle]",
  );
  if (!sidebar || !toggle) return;
  const closeButton = document.querySelector<HTMLButtonElement>(
    "[data-sidebar-close]",
  );
  const backdrop = document.querySelector<HTMLElement>(
    "[data-sidebar-backdrop]",
  );
  const desktop = window.matchMedia("(min-width: 1024px)");

  const isOpen = (): boolean => sidebar.classList.contains("is-open");

  const setOpen = (open: boolean, restoreFocus = false): void => {
    sidebar.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute(
      "aria-label",
      open ? "Cerrar navegación" : "Abrir navegación",
    );
    if (backdrop) backdrop.hidden = !open;
    document.body.classList.toggle("an-nav-open", open && !desktop.matches);
    if (!open && restoreFocus) toggle.focus();
  };

  toggle.addEventListener("click", () => {
    const next = !isOpen();
    setOpen(next);
    if (next) {
      sidebar
        .querySelector<HTMLElement>(".an-nav-link")
        ?.focus({ preventScroll: true });
    }
  });

  closeButton?.addEventListener("click", () => setOpen(false, true));
  backdrop?.addEventListener("click", () => setOpen(false, true));

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen()) {
      setOpen(false, true);
    }
  });

  sidebar.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("a")) setOpen(false);
  });

  desktop.addEventListener("change", () => {
    if (desktop.matches && isOpen()) setOpen(false);
  });
}

/* --------------------------------------------------------------------------
   Report export (CSV built in the browser from data already computed)
   -------------------------------------------------------------------------- */

function fileStamp(value: string): string {
  return value.replace(/[^0-9A-Za-z_-]/g, "");
}

function initReportExport(): void {
  const buttons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-export-report]"),
  );
  if (buttons.length === 0) return;

  const payload = readJsonScript<ChartDataPayload>("analytics-chart-data");
  const report = payload?.report;
  if (!report) {
    for (const button of buttons) {
      button.disabled = true;
    }
    return;
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const csv = buildReportCsv(report);
      const blob = new Blob(["\uFEFF", csv], {
        type: "text/csv;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `kncelados-analitica-${fileStamp(report.from)}_${fileStamp(report.to)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
}

/* --------------------------------------------------------------------------
   Period popover
   -------------------------------------------------------------------------- */

function initPeriodSelector(): void {
  document
    .querySelectorAll<HTMLButtonElement>("[data-period-toggle]")
    .forEach((toggle) => {
      const popoverId = toggle.getAttribute("aria-controls");
      const popover = popoverId ? document.getElementById(popoverId) : null;
      if (!popover) return;

      const setOpen = (open: boolean): void => {
        popover.hidden = !open;
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
      };

      toggle.addEventListener("click", (event) => {
        event.stopPropagation();
        const opening = popover.hidden;
        setOpen(opening);
        if (opening) {
          popover.querySelector<HTMLInputElement>("input")?.focus();
        }
      });

      document.addEventListener("click", (event) => {
        if (popover.hidden) return;
        const target = event.target;
        if (!(target instanceof Node)) return;
        if (popover.contains(target) || toggle.contains(target)) return;
        setOpen(false);
      });

      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !popover.hidden) {
          setOpen(false);
          toggle.focus();
        }
      });
    });
}

/* --------------------------------------------------------------------------
   Sortable platform table
   -------------------------------------------------------------------------- */

function initTableSort(): void {
  const table = document.querySelector<HTMLTableElement>(
    "[data-sortable-table]",
  );
  if (!table) return;
  const tbody = table.tBodies[0];
  if (!tbody) return;

  const buttons = Array.from(
    table.querySelectorAll<HTMLButtonElement>("button[data-sort]"),
  );
  const numericKeys = new Set([
    "followers",
    "growth",
    "views",
    "reach",
    "posts",
  ]);
  let state: { key: string; dir: "asc" | "desc" } | null = null;

  const valueFor = (row: HTMLTableRowElement, key: string): string =>
    row.getAttribute(`data-sort-${key}`) ?? "";

  const compareRows =
    (key: string, dir: "asc" | "desc") =>
    (a: HTMLTableRowElement, b: HTMLTableRowElement): number => {
      const va = valueFor(a, key);
      const vb = valueFor(b, key);
      const aEmpty = va === "";
      const bEmpty = vb === "";
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;

      let result: number;
      if (numericKeys.has(key)) {
        const na = Number(va);
        const nb = Number(vb);
        result =
          Number.isFinite(na) && Number.isFinite(nb) ? na - nb : 0;
      } else {
        result = va.localeCompare(vb, "es", { sensitivity: "base" });
      }
      return dir === "asc" ? result : -result;
    };

  const applySort = (): void => {
    if (!state) return;
    const { key, dir } = state;
    const rows = Array.from(
      tbody.querySelectorAll<HTMLTableRowElement>("tr[data-href]"),
    );
    rows.sort(compareRows(key, dir));
    for (const row of rows) tbody.appendChild(row);
  };

  const updateHeaders = (): void => {
    for (const button of buttons) {
      const key = button.dataset.sort ?? "";
      const header = button.closest("th");
      const active = state?.key === key;
      button.dataset.dir = active && state ? state.dir : "";
      if (header) {
        header.setAttribute(
          "aria-sort",
          active && state
            ? state.dir === "asc"
              ? "ascending"
              : "descending"
            : "none",
        );
      }
    }
  };

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const key = button.dataset.sort ?? "";
      if (!key) return;
      if (state?.key === key) {
        state = { key, dir: state.dir === "asc" ? "desc" : "asc" };
      } else {
        state = { key, dir: key === "name" ? "asc" : "desc" };
      }
      updateHeaders();
      applySort();
    });
  }

  tbody.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("a, button")) return;
    const row = target.closest<HTMLTableRowElement>("tr[data-href]");
    const href = row?.dataset.href;
    if (href) window.location.assign(href);
  });
}

/* --------------------------------------------------------------------------
   Top posts: filter, sort and "Ver todas"
   -------------------------------------------------------------------------- */

function initTopPosts(): void {
  const root = document.querySelector<HTMLElement>("[data-posts-root]");
  if (!root) return;
  const list = root.querySelector<HTMLElement>("[data-posts-list]");
  if (!list) return;
  const rows = Array.from(list.querySelectorAll<HTMLElement>(".an-post"));
  if (rows.length === 0) return;

  const filterSelect = root.querySelector<HTMLSelectElement>(
    "[data-posts-filter]",
  );
  const sortSelect = root.querySelector<HTMLSelectElement>(
    "[data-posts-sort]",
  );
  const toggle = root.querySelector<HTMLButtonElement>("[data-posts-toggle]");
  const emptyMessage = root.querySelector<HTMLElement>(
    "[data-posts-empty]",
  );

  const CAP = 4;
  let expanded = false;

  const currentFilter = (): string => filterSelect?.value ?? "all";
  const currentSort = (): string => sortSelect?.value ?? "views";
  const matches = (row: HTMLElement): boolean => {
    const filter = currentFilter();
    return filter === "all" || row.dataset.platform === filter;
  };
  const rowViews = (row: HTMLElement): number => {
    const raw = row.dataset.views ?? "";
    const value = Number(raw);
    return raw !== "" && Number.isFinite(value) ? value : -1;
  };

  const apply = (): void => {
    const sortMode = currentSort();
    const sorted = rows.slice().sort((a, b) => {
      if (sortMode === "date") {
        return (b.dataset.date ?? "").localeCompare(a.dataset.date ?? "");
      }
      return rowViews(b) - rowViews(a);
    });
    for (const row of sorted) list.appendChild(row);

    let matching = 0;
    let shown = 0;
    for (const row of sorted) {
      if (!matches(row)) {
        row.hidden = true;
        continue;
      }
      matching += 1;
      if (expanded || shown < CAP) {
        row.hidden = false;
        shown += 1;
      } else {
        row.hidden = true;
      }
    }

    if (emptyMessage) emptyMessage.hidden = matching > 0;
    if (toggle) {
      if (matching > CAP) {
        toggle.hidden = false;
        toggle.textContent = expanded
          ? "Ver menos"
          : `Ver todas (${matching})`;
      } else {
        toggle.hidden = true;
      }
    }
  };

  filterSelect?.addEventListener("change", () => {
    expanded = false;
    apply();
  });
  sortSelect?.addEventListener("change", () => apply());
  toggle?.addEventListener("click", () => {
    expanded = !expanded;
    apply();
  });

  apply();
}

/* --------------------------------------------------------------------------
   Post copy-link action (only rendered when the post has a URL)
   -------------------------------------------------------------------------- */

function initPostCopy(): void {
  document
    .querySelectorAll<HTMLButtonElement>("[data-copy-url]")
    .forEach((button) => {
      const original = button.dataset.tip ?? "Copiar enlace";
      let timer: number | undefined;
      button.addEventListener("click", async () => {
        const url = button.dataset.copyUrl ?? "";
        if (!url) return;
        try {
          await navigator.clipboard.writeText(url);
          button.dataset.tip = "Enlace copiado";
          button.setAttribute("aria-label", "Enlace copiado");
        } catch {
          button.dataset.tip = "No se pudo copiar el enlace";
          button.setAttribute("aria-label", "No se pudo copiar el enlace");
        }
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          button.dataset.tip = original;
          button.setAttribute("aria-label", original);
        }, 1800);
      });
    });
}

/* --------------------------------------------------------------------------
   Demographics: platform tabs + gender doughnuts
   -------------------------------------------------------------------------- */

function initDemographics(): void {
  const root = document.querySelector<HTMLElement>("[data-demo]");
  if (!root) return;

  const donutCharts = new Map<string, ManagedChart>();
  const donutData =
    readJsonScript<Record<string, DemographicSlice[]>>(
      "analytics-demographics-data",
    ) ?? {};

  root
    .querySelectorAll<HTMLCanvasElement>("canvas[data-donut-platform]")
    .forEach((canvas) => {
      const platform = canvas.dataset.donutPlatform ?? "";
      const slices = donutData[platform];
      if (!platform || !slices || slices.length === 0) return;
      const chart = createDoughnutChart(canvas, slices);
      if (chart) donutCharts.set(platform, chart);
    });

  const tabs = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-demo-tab]"),
  );
  const panels = Array.from(
    root.querySelectorAll<HTMLElement>("[data-demo-panel]"),
  );
  if (tabs.length === 0) return;

  const activate = (platform: string): void => {
    for (const tab of tabs) {
      const active = tab.dataset.demoTab === platform;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-pressed", active ? "true" : "false");
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.demoPanel !== platform;
    }
    const chart = donutCharts.get(platform);
    if (chart) {
      try {
        chart.resize();
      } catch {
        /* ignore */
      }
    }
  };

  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      const platform = tab.dataset.demoTab;
      if (platform) activate(platform);
    });
  }

  const initial =
    tabs.find((tab) => tab.getAttribute("aria-pressed") === "true") ??
    tabs[0];
  if (initial?.dataset.demoTab) activate(initial.dataset.demoTab);

  root.addEventListener("toggle", () => {
    if (root instanceof HTMLDetailsElement && root.open) {
      donutCharts.forEach((chart) => {
        try {
          chart.resize();
        } catch {
          /* ignore */
        }
      });
    }
  });
}

/* --------------------------------------------------------------------------
   Logout
   -------------------------------------------------------------------------- */

function initLogout(): void {
  document
    .querySelectorAll<HTMLFormElement>("[data-logout-form]")
    .forEach((form) => {
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const redirect =
          form.dataset.logoutRedirect ?? "/analytics/login";
        try {
          const response = await fetch("/api/analytics/logout", {
            method: "POST",
            headers: { accept: "application/json" },
            credentials: "same-origin",
          });
          if (response.ok) {
            window.location.assign(redirect);
            return;
          }
        } catch {
          /* fall back to the native form post */
        }
        form.submit();
      });
    });
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */

function initFeature(name: string, run: () => void): void {
  try {
    run();
  } catch (error) {
    console.error(`[analytics] ${name}`, error);
  }
}

function boot(): void {
  initFeature("charts", initOverviewCharts);
  initFeature("sidebar", initSidebar);
  initFeature("export", initReportExport);
  initFeature("period", initPeriodSelector);
  initFeature("platform-filter", initPlatformFilter);
  initFeature("content-sort", initContentSort);
  initFeature("table", initTableSort);
  initFeature("posts", initTopPosts);
  initFeature("post-copy", initPostCopy);
  initFeature("demographics", initDemographics);
  initFeature("logout", initLogout);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
