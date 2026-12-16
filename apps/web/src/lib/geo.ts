import { getCameraMarkerPoint } from "./camera-geo";
import { getIncidentMarkerPoint } from "./incident-geo";
import { getSpeedControlMarkerPoint } from "./speed-control-geo";
import type { Camera, Incident, SpeedControl } from "@/types/traffic";

export interface GeoPoint {
  lat: number;
  lng: number;
}

export function isValidCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

const EARTH_RADIUS_M = 6371000;

/**
 * Great-circle distance (Haversine). Returns null when either endpoint is
 * not a valid coordinate — never invent a distance.
 */
export function haversineMeters(a: GeoPoint, b: GeoPoint): number | null {
  if (!isValidCoord(a.lat, a.lng) || !isValidCoord(b.lat, b.lng)) return null;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * s2 * s2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "—";
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  return `${km.toLocaleString("es-ES", { maximumFractionDigits: 1 })} km`;
}

export interface NearbyIncident {
  incident: Incident;
  distanceM: number;
  point: { lng: number; lat: number };
}

export interface NearbyCamera {
  camera: Camera;
  distanceM: number;
  point: { lng: number; lat: number };
}

/**
 * Incidents within `radiusM` of `center`, ascending by distance.
 * Point incidents measure from their point; LineString incidents from the
 * representative midpoint computed by incident-geo (never re-derived here).
 * Records without valid geometry are excluded — no invented distances.
 */
export function nearbyIncidents(
  incidents: Incident[],
  center: GeoPoint,
  radiusM: number,
): NearbyIncident[] {
  if (!isValidCoord(center.lat, center.lng) || !(radiusM >= 0)) return [];
  const out: NearbyIncident[] = [];
  for (const incident of incidents) {
    const p = getIncidentMarkerPoint(incident);
    if (!p) continue;
    const d = haversineMeters(center, { lat: p.lat, lng: p.lng });
    if (d === null || d > radiusM) continue;
    out.push({ incident, distanceM: d, point: { lng: p.lng, lat: p.lat } });
  }
  out.sort((x, y) => x.distanceM - y.distanceM);
  return out;
}

/** Same contract as nearbyIncidents, using each speed control's real coordinates. */
export function nearbySpeedControls(controls: SpeedControl[], center: GeoPoint, radiusM: number): NearbySpeedControl[] {
  if (!isValidCoord(center.lat, center.lng) || !(radiusM >= 0)) return [];
  const out: NearbySpeedControl[] = [];
  for (const control of controls) {
    const p = getSpeedControlMarkerPoint(control);
    if (!p) continue;
    const d = haversineMeters(center, { lat: p.lat, lng: p.lng });
    if (d === null || d > radiusM) continue;
    out.push({ control, distanceM: d, point: { lng: p.lng, lat: p.lat } });
  }
  out.sort((x, y) => x.distanceM - y.distanceM);
  return out;
}

export interface NearbySpeedControl {
  control: SpeedControl;
  distanceM: number;
  point: { lng: number; lat: number };
}

/** Same contract as nearbyIncidents, using each camera's real coordinates. */
export function nearbyCameras(cameras: Camera[], center: GeoPoint, radiusM: number): NearbyCamera[] {
  if (!isValidCoord(center.lat, center.lng) || !(radiusM >= 0)) return [];
  const out: NearbyCamera[] = [];
  for (const camera of cameras) {
    const p = getCameraMarkerPoint(camera);
    if (!p) continue;
    const d = haversineMeters(center, { lat: p.lat, lng: p.lng });
    if (d === null || d > radiusM) continue;
    out.push({ camera, distanceM: d, point: { lng: p.lng, lat: p.lat } });
  }
  out.sort((x, y) => x.distanceM - y.distanceM);
  return out;
}

export interface RadiusOption {
  meters: number;
  label: string;
}

/** Fixed, honest buckets — no free-form radius input to abuse. */
export const RADIUS_OPTIONS: RadiusOption[] = [
  { meters: 1000, label: "1 km" },
  { meters: 5000, label: "5 km" },
  { meters: 10000, label: "10 km" },
  { meters: 25000, label: "25 km" },
  { meters: 50000, label: "50 km" },
];

/**
 * Approximate accuracy disc as a GeoJSON-compatible ring (lng/lat pairs,
 * closed). Equirectangular projection is plenty for small GPS accuracy
 * radii; used only for display, never for measurements.
 */
export function accuracyRing(center: GeoPoint, radiusM: number, steps = 48): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  if (!isValidCoord(center.lat, center.lng) || !(radiusM > 0)) return ring;
  const rad = Math.PI / 180;
  const latR = radiusM / 111194.9;
  const lngR = radiusM / (111194.9 * Math.max(0.2, Math.cos(center.lat * rad)));
  const n = Math.max(8, Math.floor(steps));
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([center.lng + lngR * Math.cos(a), center.lat + latR * Math.sin(a)]);
  }
  ring.push(ring[0]);
  return ring;
}

export interface ZoneCenter {
  lat: number;
  lng: number;
  count: number;
}

/**
 * Reference center for manual "my zone" mode: the mean of real camera
 * positions in the province. Explicitly approximate (labeled as such in the
 * UI): a fallback for users who refuse GPS permission, not a confirmed
 * locality — no geocoding involved, no invented coordinates.
 */
export function zoneCenterFromCameras(cameras: Camera[], province: string): ZoneCenter | null {
  const want = province.trim().toLowerCase();
  if (!want) return null;
  let sumLat = 0;
  let sumLng = 0;
  let count = 0;
  for (const camera of cameras) {
    if ((camera.province ?? "").toLowerCase() !== want) continue;
    const p = getCameraMarkerPoint(camera);
    if (!p) continue;
    sumLat += p.lat;
    sumLng += p.lng;
    count += 1;
  }
  if (count === 0) return null;
  return { lat: sumLat / count, lng: sumLng / count, count };
}
