import { useEffect, useState } from "react";

import { getCameras, getIncidents, getSpeedControls, isAbortError, type DataMode } from "./api";
import type { Camera, Incident, SpeedControl } from "@/types/traffic";

export type SearchCategory = "incidents" | "cameras" | "speedControls";

export interface CategoryResult<T> {
  items: T[];
  total: number;
  mode: DataMode;
  error?: string;
}

export interface GlobalSearchResults {
  incidents: CategoryResult<Incident>;
  cameras: CategoryResult<Camera>;
  speedControls: CategoryResult<SpeedControl>;
}

/**
 * Search the three official catalogues for free text. Each category is an
 * independent backend request sharing one AbortSignal: a failure in one
 * category never hides the others (partial availability is explicit per
 * category). An aborted signal rejects outright — cancellation is user
 * intent, never an outage state.
 */
function norm(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

function isRoadQuery(q: string): boolean {
  return /^[a-z]{1,3}-?\d{1,4}[a-z]?$/i.test(q.trim());
}

function roadMatchRank(road: string | null | undefined, q: string): number {
  const r = norm(road ?? "");
  const nq = norm(q).replace(/\s+/g, "");
  if (!r) return 9;
  const rNoSpace = r.replace(/\s+/g, "");
  if (rNoSpace === nq) return 0; // exact
  // exact road token (A-6 but not A-66)
  const boundary = new RegExp(`(^|[^a-z0-9])${nq.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])([^a-z0-9]|$)`, "i");
  if (boundary.test(rNoSpace) || boundary.test(r)) return 1;
  if (rNoSpace.includes(nq) || r.includes(nq)) return 2;
  return 3;
}

function rankItems<T extends { road?: string | null; title?: string | null; name?: string | null }>(items: T[], q: string): T[] {
  const roadLike = isRoadQuery(q);
  return [...items].sort((a, b) => {
    const ra = roadMatchRank(a.road, q);
    const rb = roadMatchRank(b.road, q);
    if (ra !== rb) return ra - rb;
    if (roadLike) {
      // for road query, keep road-matched items ahead of incidental text matches
      const aRoady = ra <= 1 ? 0 : 1;
      const bRoady = rb <= 1 ? 0 : 1;
      if (aRoady !== bRoady) return aRoady - bRoady;
    }
    return 0;
  });
}

export async function searchAll(
  query: string,
  signal?: AbortSignal,
  limitPerCategory = 10,
): Promise<GlobalSearchResults> {
  const q = query.trim();
  signal?.throwIfAborted();
  const [incidents, cameras, speedControls] = await Promise.all([
    getIncidents({ q, limit: limitPerCategory, offset: 0, signal }).then(
      (r) => ({ items: rankItems(r.items, q), total: r.total, mode: r.mode, error: r.error }) as CategoryResult<Incident>,
    ),
    getCameras({ q, limit: limitPerCategory, offset: 0, signal }).then(
      (r) => ({ items: rankItems(r.items, q), total: r.total, mode: r.mode, error: r.error }) as CategoryResult<Camera>,
    ),
    getSpeedControls({ q, limit: limitPerCategory, offset: 0, signal }).then(
      (r) => ({ items: rankItems(r.items, q), total: r.total, mode: r.mode, error: r.error }) as CategoryResult<SpeedControl>,
    ),
  ]).catch((err) => {
    // Only aborts collapse the whole search; anything else is impossible
    // here because each getter already converts failures to results.
    if (isAbortError(err) || signal?.aborted) throw err;
    throw err;
  });
  return { incidents, cameras, speedControls };
}

/** Detail URL for a result — each category keeps its own detail surface. */
export function resultDetailHref(category: SearchCategory, id: string): string {
  if (category === "incidents") return `/incidencias/${encodeURIComponent(id)}`;
  if (category === "cameras") return `/camaras?camara=${encodeURIComponent(id)}`;
  return `/controles?control=${encodeURIComponent(id)}`;
}

/** Map URL centering on a result (only meaningful with valid geometry). */
export function resultMapHref(id: string): string {
  return `/mapa?centrar=${encodeURIComponent(id)}`;
}

type WithGeometry = { geometry?: { type: string; coordinates: unknown } | null };

/** True when the record carries plottable geometry (Point or non-empty LineString). */
export function hasSearchGeometry(item: WithGeometry): boolean {
  const g = item.geometry;
  if (!g || (g.type !== "Point" && g.type !== "LineString")) return false;
  const coords = g.coordinates as unknown;
  if (!Array.isArray(coords) || coords.length === 0) return false;
  if (g.type === "Point") return coords.length >= 2 && coords.slice(0, 2).every((n) => typeof n === "number" && Number.isFinite(n));
  return coords.every(
    (pt) => Array.isArray(pt) && pt.length >= 2 && pt.slice(0, 2).every((n) => typeof n === "number" && Number.isFinite(n)),
  );
}

/** Debounce a fast-changing input value (search-as-you-type without request spam). */
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), Math.max(0, delayMs));
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
