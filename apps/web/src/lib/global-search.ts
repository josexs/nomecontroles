import { useEffect, useState } from "react";

import { getCameras, getIncidents, getSpeedControls, isAbortError, type DataMode } from "./api";
import type { Camera, Incident, SpeedControl } from "@/types/traffic";
import { dedupeDgtIncidentRecords, dedupePublishedSpeedControls } from "@/lib/traffic-dedupe";

export type SearchCategory = "incidents" | "cameras" | "speedControls";

export interface CategoryResult<T> {
  items: T[];
  total: number;
  mode: DataMode;
  error?: string;
  hasMore: boolean;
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

/** Canonical road identifier for road-shaped searches (A6 and A-6 both mean A-6). */
export function canonicalRoadQuery(query: string): string | null {
  const match = query.trim().match(/^([a-z]{1,3})[-\s]?(\d{1,4}[a-z]?)$/i);
  if (!match) return null;
  return `${match[1].toUpperCase()}-${match[2].toUpperCase()}`;
}

export async function searchAll(
  query: string,
  signal?: AbortSignal,
  limitPerCategory = 10,
  offset = 0,
): Promise<GlobalSearchResults> {
  const q = query.trim();
  const road = canonicalRoadQuery(q);
  const catalogQuery = road ? { road } : { q };
  signal?.throwIfAborted();
  const [incidents, cameras, speedControls] = await Promise.all([
    getIncidents({ ...catalogQuery, limit: limitPerCategory, offset, signal }).then((r) => {
      const items = rankItems(dedupeDgtIncidentRecords(r.items), q);
      return { items, total: offset === 0 && r.items.length >= r.total ? items.length : r.total, mode: r.mode, error: r.error, hasMore: offset + r.items.length < r.total } as CategoryResult<Incident>;
    }),
    getCameras({ ...catalogQuery, limit: limitPerCategory, offset, signal }).then(
      (r) => ({ items: rankItems(dedupeById(r.items), q), total: offset === 0 && r.items.length >= r.total ? dedupeById(r.items).length : r.total, mode: r.mode, error: r.error, hasMore: offset + r.items.length < r.total }) as CategoryResult<Camera>,
    ),
    getSpeedControls({ ...catalogQuery, limit: limitPerCategory, offset, signal }).then((r) => {
      const items = rankItems(dedupePublishedSpeedControls(r.items), q);
      return { items, total: offset === 0 && r.items.length >= r.total ? items.length : r.total, mode: r.mode, error: r.error, hasMore: offset + r.items.length < r.total } as CategoryResult<SpeedControl>;
    }),
  ]).catch((err) => {
    // Only aborts collapse the whole search; anything else is impossible
    // here because each getter already converts failures to results.
    if (isAbortError(err) || signal?.aborted) throw err;
    throw err;
  });
  return { incidents, cameras, speedControls };
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

export function mergeSearchResults(previous: GlobalSearchResults, next: GlobalSearchResults, query: string): GlobalSearchResults {
  const merge = <T extends { id: string; road?: string | null; title?: string | null; name?: string | null }>(
    current: CategoryResult<T>,
    incoming: CategoryResult<T>,
    dedupe: (items: T[]) => T[],
  ): CategoryResult<T> => {
    if (incoming.mode !== "live") return current;
    const combined = [...current.items, ...incoming.items];
    const items = rankItems(dedupe(combined), query);
    return { ...incoming, items, total: incoming.hasMore ? incoming.total : items.length };
  };

  return {
    incidents: merge(previous.incidents, next.incidents, dedupeDgtIncidentRecords),
    cameras: merge(previous.cameras, next.cameras, dedupeById),
    speedControls: merge(previous.speedControls, next.speedControls, dedupePublishedSpeedControls),
  };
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
