import type { Camera } from "@/types/traffic";

export interface CameraMarkerPoint {
  id: string;
  lng: number;
  lat: number;
  camera: Camera;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Marker position for a traffic camera (Point geometry only, validated). */
export function getCameraMarkerPoint(camera: Camera): CameraMarkerPoint | null {
  const g = camera.geometry;
  if (!g || g.type !== "Point") return null;
  const coords = g.coordinates as unknown;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const [lng, lat] = coords as unknown[];
  if (!isFiniteNumber(lng) || !isFiniteNumber(lat)) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return { id: camera.id, lng, lat, camera };
}

export function dedupeCameraMarkers(cameras: Camera[]): CameraMarkerPoint[] {
  const seen = new Set<string>();
  const out: CameraMarkerPoint[] = [];
  for (const camera of cameras) {
    if (seen.has(camera.id)) continue;
    seen.add(camera.id);
    const p = getCameraMarkerPoint(camera);
    if (p) out.push(p);
  }
  return out;
}
