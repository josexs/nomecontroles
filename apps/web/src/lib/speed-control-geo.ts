import { midpointOfLineString } from "./incident-geo";
import type { SpeedControl } from "@/types/traffic";

export interface SpeedControlMarkerPoint {
  id: string;
  lng: number;
  lat: number;
  control: SpeedControl;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Marker position for a published speed control: the device point for
 * fixed cabins, the representative midpoint for controlled stretches.
 * Records without valid geometry yield null — never invent a position.
 */
export function getSpeedControlMarkerPoint(control: SpeedControl): SpeedControlMarkerPoint | null {
  const g = control.geometry;
  if (!g) return null;
  let lng: number | undefined;
  let lat: number | undefined;

  if (g.type === "Point") {
    const coords = g.coordinates as unknown;
    if (Array.isArray(coords) && coords.length >= 2 && isFiniteNumber(coords[0]) && isFiniteNumber(coords[1])) {
      lng = coords[0];
      lat = coords[1];
    }
  } else if (g.type === "LineString") {
    const mid = midpointOfLineString(g.coordinates);
    if (mid) {
      lng = mid[0];
      lat = mid[1];
    }
  }

  if (!isFiniteNumber(lng) || !isFiniteNumber(lat)) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return { id: control.id, lng, lat, control };
}

export function dedupeSpeedControlMarkers(controls: SpeedControl[]): SpeedControlMarkerPoint[] {
  const seen = new Set<string>();
  const out: SpeedControlMarkerPoint[] = [];
  for (const control of controls) {
    if (seen.has(control.id)) continue;
    seen.add(control.id);
    const p = getSpeedControlMarkerPoint(control);
    if (p) out.push(p);
  }
  return out;
}
