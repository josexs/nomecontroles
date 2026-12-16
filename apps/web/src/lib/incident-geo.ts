import type { Incident } from "@/types/traffic";

export interface IncidentMarkerPoint {
  id: string;
  lng: number;
  lat: number;
  incident: Incident;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

type LonLat = [number, number];

/**
 * Representative point of a LineString: the point at half of the total
 * length, interpolating inside the segment that contains it.
 *
 * Distances use an equirectangular approximation (dx scaled by cos(mean
 * latitude)). For short road segments in Spain (lat 36–44°) the absolute
 * error is negligible, and only *relative* segment lengths matter to locate
 * the midpoint — no projection library needed. Segments are never assumed
 * uniformly spaced. A fully degenerate line (all vertices identical) yields
 * that vertex; an empty line yields null (never invent a position).
 */
export function midpointOfLineString(coords: unknown): LonLat | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;
  const pts: LonLat[] = [];
  for (const c of coords) {
    if (!Array.isArray(c) || c.length < 2 || !isFiniteNumber(c[0]) || !isFiniteNumber(c[1])) return null;
    if (c[0] < -180 || c[0] > 180 || c[1] < -90 || c[1] > 90) return null;
    pts.push([c[0], c[1]]);
  }
  if (pts.length === 1) return pts[0];

  const rad = Math.PI / 180;
  const segLen: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const dx = (x2 - x1) * Math.cos((((y1 + y2) / 2) * rad));
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    segLen.push(len);
    total += len;
  }
  if (!(total > 0)) return pts[0];

  let target = total / 2;
  for (let i = 0; i < segLen.length; i++) {
    if (target <= segLen[i]) {
      const t = segLen[i] === 0 ? 0 : target / segLen[i];
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
    }
    target -= segLen[i];
  }
  return pts[pts.length - 1];
}

export function getIncidentMarkerPoint(incident: Incident): IncidentMarkerPoint | null {
  const g = incident.geometry;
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

  return { id: incident.id, lng, lat, incident };
}

export function dedupeIncidentMarkers(incidents: Incident[]): IncidentMarkerPoint[] {
  const seen = new Set<string>();
  const out: IncidentMarkerPoint[] = [];
  for (const incident of incidents) {
    if (seen.has(incident.id)) continue;
    seen.add(incident.id);
    const p = getIncidentMarkerPoint(incident);
    if (p) out.push(p);
  }
  return out;
}
