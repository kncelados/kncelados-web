/**
 * Shared presentation helpers for the agency analytics panel.
 *
 * Keeps the three active sections, the shared platform filter and the query
 * string preservation in one place. Everything here is server-safe and pure.
 */
import { getPlatform, PLATFORMS, type DashboardView, type PlatformFilter, type PlatformId } from "@/lib/analytics/types";
import { viewPeriodQuery } from "@/lib/analytics/ui";

export type AgencySection = "resumen" | "contenido" | "audiencia";

/** Legacy sections kept for the untouched placeholder routes. */
export type LayoutSection =
  | AgencySection
  | "analitica"
  | "monetizacion"
  | "campanas"
  | "ajustes";

export type AgencyNavIcon = "chart-bar" | "film" | "users";

export interface AgencyNavItem {
  id: AgencySection;
  label: string;
  href: string;
  icon: AgencyNavIcon;
}

/** Exactly the three active sections of the agency panel. */
export const AGENCY_NAV: readonly AgencyNavItem[] = [
  { id: "resumen", label: "Resumen", href: "/analytics", icon: "chart-bar" },
  {
    id: "contenido",
    label: "Contenido",
    href: "/analytics/contenido",
    icon: "film",
  },
  {
    id: "audiencia",
    label: "Audiencia",
    href: "/analytics/audiencia",
    icon: "users",
  },
] as const;

export const SECTION_LABELS: Record<LayoutSection, string> = {
  resumen: "Resumen",
  analitica: "Resumen",
  contenido: "Contenido",
  audiencia: "Audiencia",
  monetizacion: "Monetización",
  campanas: "Campañas",
  ajustes: "Ajustes",
};

export function normalizeSection(section: LayoutSection | undefined): AgencySection {
  if (section === "contenido" || section === "audiencia") return section;
  return "resumen";
}

export interface PlatformFilterOption {
  id: PlatformFilter;
  label: string;
}

/** Shared platform filter options, in the order requested by the agency. */
export const PLATFORM_FILTER_OPTIONS: readonly PlatformFilterOption[] = [
  { id: "all", label: "Todas" },
  { id: "instagram", label: "Instagram" },
  { id: "tiktok", label: "TikTok" },
  { id: "youtube", label: "YouTube" },
  { id: "facebook", label: "Facebook" },
  { id: "spotify", label: "Spotify" },
] as const;

export function platformFilterLabel(filter: PlatformFilter): string {
  if (filter === "all") return "Todas";
  return getPlatform(filter).name;
}

export function platformFilterName(filter: PlatformFilter): string {
  if (filter === "all") return "todas las plataformas";
  return getPlatform(filter).name;
}

/** Query used by dashboard URLs: period + optional platform filter + extras. */
export function filtersQuery(
  view: Pick<DashboardView, "period" | "platformFilter">,
  extra?: Record<string, string | null | undefined>,
): string {
  const parts = [viewPeriodQuery(view.period)];
  const filter = view.platformFilter ?? "all";
  if (filter !== "all") {
    parts.push(`platform=${encodeURIComponent(filter)}`);
  }
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value !== null && value !== undefined && value !== "") {
        parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
      }
    }
  }
  return parts.join("&");
}

export function hrefWithFilters(
  basePath: string,
  view: Pick<DashboardView, "period" | "platformFilter">,
  extra?: Record<string, string | null | undefined>,
): string {
  return `${basePath}?${filtersQuery(view, extra)}`;
}

/** True when the current filter restricts the view to one platform. */
export function singlePlatformFilter(filter: PlatformFilter): PlatformId | null {
  return filter === "all" ? null : filter;
}

export function visiblePlatforms(filter: PlatformFilter) {
  if (filter === "all") return PLATFORMS;
  return PLATFORMS.filter((platform) => platform.id === filter);
}
