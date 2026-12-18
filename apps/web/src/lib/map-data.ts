import type { Camera, FreshnessState, Incident, SpeedControl } from "@/types/traffic";
import { dedupeCameraMarkers } from "./camera-geo";
import { dedupeIncidentMarkers } from "./incident-geo";
import { dedupeSpeedControlMarkers, getSpeedControlMarkerPoint } from "./speed-control-geo";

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
 * - `unseen`: dimmed, severity color kept (not confirmed current).
 * - `resolved`: explicitly confirmed finished — neutral gray.
 *
 * Records without `lifecycle` fall back to the freshness rule.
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

function hasValidLineString(control: SpeedControl): boolean {
  const g = control.geometry;
  if (!g || g.type !== "LineString" || !Array.isArray(g.coordinates)) return false;
  const coords = (g.coordinates as unknown[]).filter(
    (p): p is [number, number] => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] >= -180 && p[0] <= 180 && p[1] >= -90 && p[1] <= 90,
  );
  return coords.length >= 2;
}

function hasValidPoint(control: SpeedControl): boolean {
  const g = control.geometry;
  if (!g || g.type !== "Point" || !Array.isArray(g.coordinates)) return false;
  const c = g.coordinates as unknown[];
  return c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]) && (c[0] as number) >= -180 && (c[0] as number) <= 180 && (c[1] as number) >= -90 && (c[1] as number) <= 90;
}

/**
 * Point markers for speed controls:
 * - fixed cabins: device point
 * - sections: only when there is NO valid LineString but there IS a valid Point fallback
 * Sections with valid LineString are rendered as lines (see buildSpeedControlLineCollection).
 */
export function buildSpeedControlPointCollection(controls: SpeedControl[]): MapFeatureCollection {
  const seen = new Set<string>();
  const features: MapFeatureCollection["features"] = [];
  for (const control of controls) {
    if (seen.has(control.id)) continue;
    seen.add(control.id);
    // Sections with a real line geometry are rendered as lines, not duplicated as points.
    if (control.kind === "section" && hasValidLineString(control)) continue;
    const p = getSpeedControlMarkerPoint(control);
    if (!p) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      properties: {
        id: p.id,
        kind: "radar",
        label: control.name,
        color: speedControlColor(control.kind),
        opacity: control.freshness === "stale" ? 0.45 : 1,
      },
    });
  }
  return { type: "FeatureCollection", features };
}

export interface SpeedControlLineCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry: { type: "LineString"; coordinates: [number, number][] };
    properties: { id: string; kind: "radar"; label: string; color: string; opacity: number };
  }>;
}

/** Real section geometries only (LineString). No invented lines. */
export function buildSpeedControlLineCollection(controls: SpeedControl[]): SpeedControlLineCollection {
  const seen = new Set<string>();
  const features: SpeedControlLineCollection["features"] = [];
  for (const control of controls) {
    if (seen.has(control.id)) continue;
    seen.add(control.id);
    if (control.kind !== "section") continue;
    const g = control.geometry;
    if (!g || g.type !== "LineString" || !Array.isArray(g.coordinates)) continue;
    const coords = (g.coordinates as unknown[]).filter(
      (pt): pt is [number, number] => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && (pt[0] as number) >= -180 && (pt[0] as number) <= 180 && (pt[1] as number) >= -90 && (pt[1] as number) <= 90,
    ) as [number, number][];
    if (coords.length < 2) continue;
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: coords },
      properties: {
        id: control.id,
        kind: "radar",
        label: control.name,
        color: speedControlColor(control.kind),
        opacity: control.freshness === "stale" ? 0.45 : 1,
      },
    });
  }
  return { type: "FeatureCollection", features };
}

/**
 * Backward-compatible: all speed controls as point markers (midpoint for sections).
 * Prefer buildSpeedControlPointCollection + buildSpeedControlLineCollection for the map.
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
