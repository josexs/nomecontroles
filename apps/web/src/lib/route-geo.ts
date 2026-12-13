import type { GeoPoint } from "./geo";
import type { DataMode } from "./api";

export interface CorridorMatch<T> {
  item: T;
  /** Meters from the item's marker point to the closest route segment. */
  distanceM: number;
  point: { lng: number; lat: number };
}

type LonLat = [number, number];

/**
 * Default corridor half-width: items within 5 km of the route geometry are
 * shown as "near the route". Explicitly a proximity estimate, never proof
 * that an item sits on the carriageway or blocks it.
 */
export const ROUTE_CORRIDOR_M = 5000;

/** Bounding box of a polyline, padded by `padM` meters (for cheap prefiltering). */
export function routeBoundingBox(coords: LonLat[], padM: number): { minLng: number; minLat: number; maxLng: number; maxLat: number } | null {
  const valid = coords.filter(
    ([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat) && lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90,
  );
  if (valid.length === 0) return null;
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const [lng, lat] of valid) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  // ~1 degree latitude ≈ 111 km; longitude scaled by cos(mean latitude).
  const meanLat = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const padLat = padM / 111000;
  const padLng = padM / (111000 * Math.max(0.2, Math.cos(meanLat)));
  return { minLng: minLng - padLng, minLat: minLat - padLat, maxLng: maxLng + padLng, maxLat: maxLat + padLat };
}

/**
 * Distance from a point to a segment (equirectangular projection, adequate
 * for short road segments; same approximation family as incident-geo).
 * Returns null on any invalid input.
 */
export function pointToSegmentDistanceM(p: GeoPoint, a: LonLat, b: LonLat): number | null {
  const [ax, ay] = a;
  const [bx, by] = b;
  if (
    !Number.isFinite(p.lng) || !Number.isFinite(p.lat) ||
    !Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)
  ) {
    return null;
  }
  const rad = Math.PI / 180;
  const kx = Math.cos((((p.lat + ay + by) / 3) * rad));
  const px = p.lng * kx;
  const py = p.lat;
  const vax = ax * kx;
  const vay = ay;
  const vbx = bx * kx;
  const vby = by;
  const dx = vbx - vax;
  const dy = vby - vay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - vax) * dx + (py - vay) * dy) / len2;
  t = Math.min(1, Math.max(0, t));
  const cx = vax + t * dx;
  const cy = vay + t * dy;
  const dDeg = Math.hypot(px - cx, py - cy);
  return dDeg * (Math.PI / 180) * 6371000;
}

/** Minimum distance from a point to a polyline. Null when not computable. */
export function distanceToRouteM(point: GeoPoint, coords: LonLat[]): number | null {
  if (coords.length < 2) return null;
  let best: number | null = null;
  for (let i = 1; i < coords.length; i++) {
    const d = pointToSegmentDistanceM(point, coords[i - 1], coords[i]);
    if (d === null) continue;
    if (best === null || d < best) best = d;
  }
  return best;
}

function inBox(box: { minLng: number; minLat: number; maxLng: number; maxLat: number }, lng: number, lat: number): boolean {
  return lng >= box.minLng && lng <= box.maxLng && lat >= box.minLat && lat <= box.maxLat;
}

/**
 * Items whose marker point falls within `radiusM` of the route geometry,
 * ascending by distance. Records without valid coordinates are excluded —
 * no invented positions, no false positives from province matching.
 */
export function corridorMatches<T>(
  items: T[],
  getPoint: (item: T) => { lng: number; lat: number } | null,
  routeCoords: LonLat[],
  radiusM: number = ROUTE_CORRIDOR_M,
): Array<CorridorMatch<T>> {
  if (!(radiusM >= 0) || routeCoords.length < 2) return [];
  const box = routeBoundingBox(routeCoords, radiusM);
  if (!box) return [];
  const out: Array<CorridorMatch<T>> = [];
  for (const item of items) {
    const p = getPoint(item);
    if (!p || !inBox(box, p.lng, p.lat)) continue;
    const d = distanceToRouteM({ lat: p.lat, lng: p.lng }, routeCoords);
    if (d === null || d > radiusM) continue;
    out.push({ item, distanceM: d, point: { lng: p.lng, lat: p.lat } });
  }
  out.sort((x, y) => x.distanceM - y.distanceM);
  return out;
}

/** Midpoint of a polyline by vertex count (display helper for section markers). */
export function polylineMidpoint(coords: LonLat[]): { lng: number; lat: number } | null {
  if (coords.length === 0) return null;
  const mid = coords[Math.floor(coords.length / 2)];
  if (!Array.isArray(mid) || !Number.isFinite(mid[0]) || !Number.isFinite(mid[1])) return null;
  return { lng: mid[0], lat: mid[1] };
}

export interface CorridorLoad<T> {
  items: T[];
  mode: DataMode;
  isDemoFallback: boolean;
  isPartial?: boolean;
  isTruncated?: boolean;
  apiError?: string;
  total: number;
}

export interface CorridorAvailability {
  /** Live records usable as official corridor context. Never true on demo-fallback. */
  available: boolean;
  /** Available but incomplete: truncated by cap or failed pagination. */
  partial: boolean;
  /** The catalogue hit its loading cap (a form of incompleteness). */
  truncated: boolean;
  error?: string;
  total: number;
}

/**
 * Single decision point for corridor catalogue states. Demo fixtures are
 * never usable as official context (available: false, no matches), a failed
 * API is reported as unavailable (never as an empty proof of nothing), and
 * any truncation — by safety cap or by paged failure — marks the catalogue
 * as partial, never complete.
 */
export function corridorAvailability<T>(load: CorridorLoad<T>): CorridorAvailability {
  if (load.mode !== "live" || load.isDemoFallback) {
    return {
      available: false,
      partial: false,
      truncated: false,
      error: load.apiError ?? "Catálogo no disponible",
      total: 0,
    };
  }
  const truncated = load.isTruncated === true;
  const partial = load.isPartial === true || truncated;
  return { available: true, partial, truncated, error: load.apiError, total: load.total };
}

export interface CorridorResult<T> {
  matches: Array<CorridorMatch<T>>;
  availability: CorridorAvailability;
}

/**
 * Build one corridor category: matches only from live API records. On
 * demo-fallback (fixtures) or any outage the result carries zero matches and
 * the unavailability — fixtures never appear as official route context.
 */
export function buildCorridor<T>(
  load: CorridorLoad<T>,
  coords: LonLat[],
  getPoint: (item: T) => { lng: number; lat: number } | null,
  radiusM: number = ROUTE_CORRIDOR_M,
): CorridorResult<T> {
  const availability = corridorAvailability(load);
  if (!availability.available) return { matches: [], availability };
  return { matches: corridorMatches(load.items, getPoint, coords, radiusM), availability };
}
