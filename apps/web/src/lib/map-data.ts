import type { Camera, FreshnessState, Incident, SpeedControl } from "@/types/traffic";
import { dedupeCameraMarkers } from "./camera-geo";
import { dedupeIncidentMarkers } from "./incident-geo";
import { dedupeSpeedControlMarkers, getSpeedControlMarkerPoint } from "./speed-control-geo";
import { filterValuesEqual, uniqueFilterOptions } from "./utils";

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

export function filterIncidents(incidents: Incident[], filter: IncidentMapFilter): Incident[] {
  return incidents.filter((i) => {
    if (filter.category && i.category !== filter.category) return false;
    if (filter.province && !filterValuesEqual(i.province, filter.province)) return false;
    if (filter.road && !filterValuesEqual(i.road, filter.road)) return false;
    if (filter.freshness && i.freshness !== filter.freshness) return false;
    return true;
  });
}

export function filterCameras(cameras: Camera[], filter: CameraMapFilter): Camera[] {
  return cameras.filter((c) => {
    if (filter.province && !filterValuesEqual(c.province, filter.province)) return false;
    if (filter.road && !filterValuesEqual(c.road, filter.road)) return false;
    return true;
  });
}

function sortedUnique(values: Array<string | null | undefined>, kind: "label" | "road" = "label"): string[] {
  return uniqueFilterOptions(values, kind);
}

export function incidentFilterOptions(incidents: Incident[]): {
  categories: string[];
  provinces: string[];
  roads: string[];
} {
  return {
    categories: sortedUnique(incidents.map((i) => i.category)),
    provinces: sortedUnique(incidents.map((i) => i.province)),
    roads: sortedUnique(incidents.map((i) => i.road), "road"),
  };
}

export function cameraFilterOptions(cameras: Camera[]): { provinces: string[]; roads: string[] } {
  return {
    provinces: sortedUnique(cameras.map((c) => c.province)),
    roads: sortedUnique(cameras.map((c) => c.road), "road"),
  };
}

export interface SpeedControlMapFilter {
  province?: string;
  road?: string;
  /** Device kind: fixed (published cabin) or section (controlled stretch). */
  kind?: SpeedControl["kind"];
}

export interface MapViewportBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface MapViewportCounts {
  incidents: number;
  cameras: number;
  radars: number;
}

export interface MapLayerVisibility {
  incidents: boolean;
  cameras: boolean;
  radars: boolean;
}

export function activeViewportCounts(counts: MapViewportCounts, layers: MapLayerVisibility): MapViewportCounts {
  return {
    incidents: layers.incidents ? counts.incidents : 0,
    cameras: layers.cameras ? counts.cameras : 0,
    radars: layers.radars ? counts.radars : 0,
  };
}

type MapGeometry = { type: string; coordinates: unknown };

function coordinate(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const lon = Number(value[0]);
  const lat = Number(value[1]);
  return Number.isFinite(lon) && Number.isFinite(lat) && lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90
    ? [lon, lat]
    : null;
}

function pointInViewport(point: [number, number], bounds: MapViewportBounds): boolean {
  return point[0] >= bounds.west && point[0] <= bounds.east && point[1] >= bounds.south && point[1] <= bounds.north;
}

function segmentIntersectsViewport(a: [number, number], b: [number, number], bounds: MapViewportBounds): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - bounds.west, bounds.east - a[0], a[1] - bounds.south, bounds.north - a[1]];
  for (let i = 0; i < p.length; i += 1) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
      continue;
    }
    const ratio = q[i] / p[i];
    if (p[i] < 0) {
      if (ratio > t1) return false;
      t0 = Math.max(t0, ratio);
    } else {
      if (ratio < t0) return false;
      t1 = Math.min(t1, ratio);
    }
  }
  return t0 <= t1;
}

/** True when a point or line intersects the current map viewport. */
export function geometryIntersectsViewport(geometry: MapGeometry | null | undefined, bounds: MapViewportBounds): boolean {
  if (!geometry || !Number.isFinite(bounds.west) || !Number.isFinite(bounds.south) || !Number.isFinite(bounds.east) || !Number.isFinite(bounds.north)) return false;
  if (bounds.west > bounds.east || bounds.south > bounds.north) return false;
  if (geometry.type === "Point") {
    const point = coordinate(geometry.coordinates);
    return point !== null && pointInViewport(point, bounds);
  }
  if (geometry.type !== "LineString" || !Array.isArray(geometry.coordinates)) return false;
  for (let i = 1; i < geometry.coordinates.length; i += 1) {
    const a = coordinate(geometry.coordinates[i - 1]);
    const b = coordinate(geometry.coordinates[i]);
    if (a && b && segmentIntersectsViewport(a, b, bounds)) return true;
  }
  return false;
}

export function countFeaturesInViewport<T extends { geometry: MapGeometry }>(features: T[], bounds: MapViewportBounds): number {
  return features.filter((feature) => geometryIntersectsViewport(feature.geometry, bounds)).length;
}

export function filterSpeedControls(controls: SpeedControl[], filter: SpeedControlMapFilter): SpeedControl[] {
  return controls.filter((c) => {
    if (filter.province && !filterValuesEqual(c.province, filter.province)) return false;
    if (filter.road && !filterValuesEqual(c.road, filter.road)) return false;
    if (filter.kind && c.kind !== filter.kind) return false;
    return true;
  });
}

export function speedControlFilterOptions(controls: SpeedControl[]): { provinces: string[]; roads: string[] } {
  return {
    provinces: sortedUnique(controls.map((c) => c.province)),
    roads: sortedUnique(controls.map((c) => c.road), "road"),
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
