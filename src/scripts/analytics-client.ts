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

function createLineChart(
  canvas: HTMLCanvasElement,
  labels: string[],
  data: (number | null)[],
  unit: string,
): ManagedChart | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const animation = prefersReducedMotion() ? false : { duration: 180 };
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
            gradient.addColorStop(0, "rgba(137, 133, 255, 0.22)");
            gradient.addColorStop(1, "rgba(137, 133, 255, 0)");
            return gradient;
          },
          fill: true,
          borderWidth: 2,
          tension: 0.35,
          spanGaps: false,
          pointRadius: labels.length <= 45 ? 2.5 : 0,
          pointHoverRadius: 5,
          pointBackgroundColor: CHART_PRIMARY,
          pointBorderColor: CHART_PRIMARY,
          pointBorderWidth: 0,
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
          backgroundColor: CHART_PRIMARY,
          hoverBackgroundColor: CHART_PRIMARY_HOVER,
          borderRadius: 4,
          maxBarThickness: 14,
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

      const render = (datasetId: string): void => {
        const dataset =
          series.datasets.find((item) => item.id === datasetId) ??
          series.datasets[0];
        if (!dataset || !hasData(dataset.data)) {
          destroyChart(key);
          setChartEmptyState(card, key, true);
          return;
        }
        setChartEmptyState(card, key, false);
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
      };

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

  const CAP = 5;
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
  initFeature("period", initPeriodSelector);
  initFeature("table", initTableSort);
  initFeature("posts", initTopPosts);
  initFeature("demographics", initDemographics);
  initFeature("logout", initLogout);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
