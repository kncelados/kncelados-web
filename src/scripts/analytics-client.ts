/** Lightweight navigation, filters and export for the private analytics panel. */
import { buildReportCsv, type ReportCsvData } from "../lib/analytics/ui";
import type { DemographicSlice, ManagedChart } from "./analytics-charts";
import { readJsonScript } from "./analytics-json";

let chartModule: Promise<typeof import("./analytics-charts")> | undefined;
const loadCharts = () => (chartModule ??= import("./analytics-charts"));

function onNearViewport(elements: Element[], run: () => void): void {
  if (elements.length === 0) return;
  if (typeof IntersectionObserver !== "function") { run(); return; }
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    run();
  }, { rootMargin: "360px 0px" });
  elements.forEach((element) => observer.observe(element));
}

function initChartsNearViewport(): void {
  onNearViewport(Array.from(document.querySelectorAll("[data-chart-card]")), () => {
    void loadCharts().then(({ initOverviewCharts }) => initOverviewCharts())
      .catch((error: unknown) => console.error("[analytics] charts", error));
  });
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
  const desktop = window.matchMedia("(min-width: 1200px)");

  const isOpen = (): boolean => sidebar.classList.contains("is-open");

  const setOpen = (open: boolean, restoreFocus = false): void => {
    sidebar.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute(
      "aria-label",
      open ? "Cerrar navegación" : "Abrir navegación",
    );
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

  const payload = readJsonScript<{ report?: ReportCsvData }>("analytics-chart-data");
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
  const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-post-card]"));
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

  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-demo-tab]"));
  const panels = Array.from(root.querySelectorAll<HTMLElement>("[data-demo-panel]"));
  if (tabs.length === 0) return;

  const donutCharts = new Map<string, ManagedChart>();
  const pending = new Set<string>();
  const donutData =
    readJsonScript<Record<string, DemographicSlice[]>>("analytics-demographics-data") ?? {};
  let activePlatform = "";
  let near = false;
  const isExpanded = (): boolean => !(root instanceof HTMLDetailsElement) || root.open;
  const drawActive = (): void => {
    const platform = activePlatform;
    if (!near || !isExpanded() || !platform) return;
    const existing = donutCharts.get(platform);
    if (existing) { existing.resize(); return; }
    if (pending.has(platform)) return;
    const canvas = panels.find((panel) => panel.dataset.demoPanel === platform)
      ?.querySelector<HTMLCanvasElement>("canvas[data-donut-platform]");
    const slices = donutData[platform];
    if (!canvas || !slices?.length) return;
    pending.add(platform);
    void loadCharts().then(({ createDoughnutChart }) => {
      if (!canvas.isConnected || activePlatform !== platform || !isExpanded()) return;
      const chart = createDoughnutChart(canvas, slices);
      if (chart) donutCharts.set(platform, chart);
    }).catch((error: unknown) => console.error("[analytics] demographics chart", error))
      .finally(() => pending.delete(platform));
  };

  const activate = (platform: string): void => {
    activePlatform = platform;
    for (const tab of tabs) {
      const active = tab.dataset.demoTab === platform;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-pressed", active ? "true" : "false");
    }
    for (const panel of panels) panel.hidden = panel.dataset.demoPanel !== platform;
    drawActive();
  };

  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      const platform = tab.dataset.demoTab;
      if (platform) activate(platform);
    });
  }

  const initial =
    tabs.find((tab) => tab.getAttribute("aria-pressed") === "true") ?? tabs[0];
  if (initial?.dataset.demoTab) activate(initial.dataset.demoTab);
  onNearViewport([root], () => { near = true; drawActive(); });
  root.addEventListener("toggle", drawActive);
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
  initFeature("charts", initChartsNearViewport);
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
