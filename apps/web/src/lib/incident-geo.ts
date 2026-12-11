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
    const coords = g.coordinates as unknown;
    if (Array.isArray(coords) && coords.length > 0) {
      const pts = coords.filter(
        (p): p is [number, number] => Array.isArray(p) && p.length >= 2 && isFiniteNumber(p[0]) && isFiniteNumber(p[1]),
      );
      if (pts.length > 0) {
        const mid = pts[Math.floor(pts.length / 2)];
        lng = mid[0];
        lat = mid[1];
      }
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
