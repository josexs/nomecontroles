import type { SourceStatus } from "@/lib/api";
import { formatDateTime } from "@/lib/date";

export type FreshnessTone = "success" | "warning" | "neutral";

export interface FreshnessPresentation {
  label: string;
  tone: FreshnessTone;
  /** True only when the backend reports data as current/live. */
  isLive: boolean;
  /** True when the source was read before but is now outside the freshness window. */
  isStale: boolean;
  /** True when there is no successful fresh reading to trust. */
  isUnavailable: boolean;
}

export function describeSourceFreshness(
  freshness: SourceStatus["freshness"] | undefined,
): FreshnessPresentation {
  if (freshness === "live") {
    return { label: "Actualizada", tone: "success", isLive: true, isStale: false, isUnavailable: false };
  }
  if (freshness === "stale") {
    return {
      label: "Desactualizada",
      tone: "warning",
      isLive: false,
      isStale: true,
      isUnavailable: false,
    };
  }
  // "unavailable" or unknown/missing source status.
  return {
    label: "No disponible",
    tone: "neutral",
    isLive: false,
    isStale: false,
    isUnavailable: true,
  };
}

export function canPresentSourceDataAsCurrent(
  mode: "live" | "demo-fallback",
  source: SourceStatus | undefined,
  waking = false,
): boolean {
  return mode === "live" && !waking && describeSourceFreshness(source?.freshness).isLive;
}

export function formatFreshnessDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const formatted = formatDateTime(value);
  return formatted === "—" ? null : formatted;
}

/**
 * Human line for a source freshness state. Uses lastSuccessAt only (a real
 * successful reading). Never uses lastAttemptAt as an "updated" timestamp.
 */
export function sourceFreshnessDetail(source: SourceStatus | undefined): string {
  const p = describeSourceFreshness(source?.freshness);
  const lastOk = formatFreshnessDate(source?.lastSuccessAt);
  if (p.isLive) {
    return lastOk ? `Actualizada. Última lectura correcta: ${lastOk}.` : "Actualizada.";
  }
  if (p.isStale) {
    return lastOk
      ? `Puede estar desactualizada. Última lectura correcta: ${lastOk}.`
      : "Puede estar desactualizada. No hay hora de última lectura correcta.";
  }
  return "Estado no disponible. No se confirma una lectura correcta reciente.";
}

export type OverallFreshness = "live" | "stale" | "unavailable" | "mixed";

/**
 * Summarizes a set of named sources. "mixed" means some are live and some are
 * stale/unavailable — the UI must not present the whole set as updated.
 */
export function overallFreshness(
  sources: Array<SourceStatus | undefined>,
): OverallFreshness {
  if (sources.length === 0) return "unavailable";
  const states = sources.map((s) => describeSourceFreshness(s?.freshness));
  const allLive = states.every((s) => s.isLive);
  if (allLive) return "live";
  const anyLive = states.some((s) => s.isLive);
  const anyStale = states.some((s) => s.isStale);
  const anyUnavailable = states.some((s) => s.isUnavailable);
  if (anyLive && (anyStale || anyUnavailable)) return "mixed";
  if (anyStale) return "stale";
  return "unavailable";
}
