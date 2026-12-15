import type { Camera, FreshnessState, Incident, SpeedControl } from "@/types/traffic";
import { dedupeCameraMarkers } from "./camera-geo";
import { dedupeIncidentMarkers } from "./incident-geo";
import { dedupeSpeedControlMarkers } from "./speed-control-geo";

export interface IncidentMapFilter {
  category?: string;
  province?: string;
  road?: string;
  /** Freshness as computed by the API on read (live | stale). */
  freshness?: Extract<FreshnessState, "live" | "stale">;
}

export interface CameraMapFilter {
  province?: string;
  road?: string;
}

function equalsIgnoreCase(a: string | null | undefined, b: string): boolean {
  return (a ?? "").toLowerCase() === b.toLowerCase();
}

export function filterIncidents(incidents: Incident[], filter: IncidentMapFilter): Incident[] {
  return incidents.filter((i) => {
    if (filter.category && i.category !== filter.category) return false;
    if (filter.province && !equalsIgnoreCase(i.province, filter.province)) return false;
    if (filter.road && !equalsIgnoreCase(i.road, filter.road)) return false;
    if (filter.freshness && i.freshness !== filter.freshness) return false;
    return true;
  });
}

export function filterCameras(cameras: Camera[], filter: CameraMapFilter): Camera[] {
  return cameras.filter((c) => {
    if (filter.province && !equalsIgnoreCase(c.province, filter.province)) return false;
    if (filter.road && !equalsIgnoreCase(c.road, filter.road)) return false;
    return true;
  });
}

function sortedUnique(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.filter((v): v is string => !!v && v.trim().length > 0))).sort((a, b) =>
    a.localeCompare(b, "es"),
  );
}

export function incidentFilterOptions(incidents: Incident[]): {
  categories: string[];
  provinces: string[];
  roads: string[];
} {
  return {
    categories: sortedUnique(incidents.map((i) => i.category)),
    provinces: sortedUnique(incidents.map((i) => i.province)),
    roads: sortedUnique(incidents.map((i) => i.road)),
  };
}

export function cameraFilterOptions(cameras: Camera[]): { provinces: string[]; roads: string[] } {
  return {
    provinces: sortedUnique(cameras.map((c) => c.province)),
    roads: sortedUnique(cameras.map((c) => c.road)),
  };
}

export interface SpeedControlMapFilter {
  province?: string;
  road?: string;
  /** Device kind: fixed (published cabin) or section (controlled stretch). */
  kind?: SpeedControl["kind"];
}

export function filterSpeedControls(controls: SpeedControl[], filter: SpeedControlMapFilter): SpeedControl[] {
  return controls.filter((c) => {
    if (filter.province && !equalsIgnoreCase(c.province, filter.province)) return false;
    if (filter.road && !equalsIgnoreCase(c.road, filter.road)) return false;
    if (filter.kind && c.kind !== filter.kind) return false;
    return true;
  });
}

export function speedControlFilterOptions(controls: SpeedControl[]): { provinces: string[]; roads: string[] } {
  return {
    provinces: sortedUnique(controls.map((c) => c.province)),
    roads: sortedUnique(controls.map((c) => c.road)),
  };
}

/** Marker paint per device kind: violet for fixed cabins, teal for controlled stretches. */
export function speedControlColor(kind: SpeedControl["kind"] | string | null | undefined): string {
  return kind === "section" ? "#2DD4B6" : "#A78BFA";
}

export type MapFeatureProperties = {
  id: string;
  kind: "incident" | "camera" | "radar";
  label: string;
  /** Precomputed paint color (severity for incidents, info-blue for cameras). */
  color: string;
  /** 1 = live, 0.45 = stale/unavailable (drives circle-opacity). */
  opacity: number;
  severity?: string;
  status?: string;
};

export interface MapFeatureCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: MapFeatureProperties;
  }>;
}

export function incidentSeverityColor(severity: Incident["severity"]): string {
  switch (severity) {
    case "critical":
      return "#EF4444";
    case "moderate":
      return "#FF6B35";
    case "minor":
      return "#F59E0B";
    case "unknown":
      return "#9CA3AF";
    default:
      return "#38BDF8";
  }
}

/** Incidents with valid coordinates, deduplicated, as a clustered-source-ready collection. */
export function buildIncidentCollection(incidents: Incident[]): MapFeatureCollection {
  return {
    type: "FeatureCollection",
    features: dedupeIncidentMarkers(incidents).map((p) => {
      const presentation = incidentMarkerPresentation(p.incident);
      return {
        type: "Feature",
        geometry: { type: "Point", coordinates: [p.lng, p.lat] },
        properties: {
          id: p.id,
          kind: "incident",
          label: p.incident.road,
          color: presentation.color,
          opacity: presentation.opacity,
          severity: p.incident.severity,
          status: p.incident.status,
        },
      };
    }),
  };
}

/**
 * Lifecycle-driven marker presentation.
 *
 * - `current`: full opacity, severity color — clearly visible.
 * - `unseen`: dimmed (same as legacy stale), severity color kept.
 * - `resolved`: confirmed finished — neutral gray, medium opacity.
 * - `historic`: most discreet (gray, faint) but still rendered/clickable.
 *
 * Records without `lifecycle` (demo fixtures, old clients) fall back to
 * the legacy freshness rule so nothing disappears or changes meaning.
 */
export function incidentMarkerPresentation(incident: Incident): { color: string; opacity: number } {
  const lifecycle = incident.lifecycle;
  if (!lifecycle) {
    return {
      color: incidentSeverityColor(incident.severity),
      opacity: incident.freshness === "stale" ? 0.45 : 1,
    };
  }
  switch (lifecycle) {
    case "current":
      return { color: incidentSeverityColor(incident.severity), opacity: 1 };
    case "unseen":
      return { color: incidentSeverityColor(incident.severity), opacity: 0.45 };
    case "resolved":
      return { color: "#9CA3AF", opacity: 0.7 };
    case "historic":
      return { color: "#9CA3AF", opacity: 0.35 };
  }
}

export function buildCameraCollection(cameras: Camera[]): MapFeatureCollection {
  return {
    type: "FeatureCollection",
    features: dedupeCameraMarkers(cameras).map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      properties: {
        id: p.id,
        kind: "camera",
        label: p.camera.name,
        color: "#38BDF8",
        opacity: 1,
        status: p.camera.status,
      },
    })),
  };
}

/**
 * Fixed cabins render at their device point; controlled stretches at the
 * representative midpoint of the published segment. Color encodes the kind.
 */
export function buildSpeedControlCollection(controls: SpeedControl[]): MapFeatureCollection {
  return {
    type: "FeatureCollection",
    features: dedupeSpeedControlMarkers(controls).map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      properties: {
        id: p.id,
        kind: "radar",
        label: p.control.name,
        color: speedControlColor(p.control.kind),
        opacity: p.control.freshness === "stale" ? 0.45 : 1,
      },
    })),
  };
}

/**
 * Re-match the selected record after a data refresh. Returns the same id
 * when it still exists (selection preserved), otherwise null (clear it).
 */
export function reselectAfterRefresh<T extends { id: string }>(items: T[], selectedId: string | null): string | null {
  if (!selectedId) return null;
  return items.some((i) => i.id === selectedId) ? selectedId : null;
}

export interface SelectionRef {
  kind: "incident" | "camera" | "radar";
  id: string;
}

export type SelectionDetail<TIncident, TCamera, TRadar> =
  | { kind: "incident"; record: TIncident }
  | { kind: "camera"; record: TCamera }
  | { kind: "radar"; record: TRadar }
  | null;

/**
 * Single decision point for the "selected element" panel: which detail to
 * show for the current selection, or null when there is nothing to show
 * (no selection, or the record vanished under the active filters/data).
 * The panel renders if and only if a selection ref exists; this helper
 * decides what fills it.
 */
export function resolveSelection<TIncident, TCamera, TRadar>(
  selected: SelectionRef | null,
  lookups: {
    incident: (id: string) => TIncident | null | undefined;
    camera: (id: string) => TCamera | null | undefined;
    radar: (id: string) => TRadar | null | undefined;
  },
): SelectionDetail<TIncident, TCamera, TRadar> {
  if (!selected) return null;
  if (selected.kind === "incident") {
    const record = lookups.incident(selected.id);
    return record ? { kind: "incident", record } : null;
  }
  if (selected.kind === "camera") {
    const record = lookups.camera(selected.id);
    return record ? { kind: "camera", record } : null;
  }
  const record = lookups.radar(selected.id);
  return record ? { kind: "radar", record } : null;
}
