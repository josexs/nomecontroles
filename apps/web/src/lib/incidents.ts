import { incidents as demoIncidents } from "@/data/demo";
import { getIncidents, getSourceStatus, type IncidentsQuery, type IncidentsResult, type StatusResult, type SourceStatus, type DataMode } from "@/lib/api";
import type { Incident } from "@/types/traffic";

export interface IncidentsViewData {
  incidents: Incident[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
  isEmpty: boolean;
}

export interface StatusViewData {
  sources: SourceStatus[];
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
}

export async function loadIncidents(query: IncidentsQuery = {}): Promise<IncidentsViewData> {
  const result: IncidentsResult = await getIncidents(query);

  if (result.mode === "demo-fallback") {
    // Apply client-side-like filtering to demo fixtures so filters still feel functional.
    let items = [...demoIncidents];
    if (query.road) {
      const r = query.road.toLowerCase();
      items = items.filter((i) => i.road.toLowerCase().includes(r));
    }
    if (query.province) {
      const p = query.province.toLowerCase();
      items = items.filter((i) => (i.province || "").toLowerCase() === p);
    }
    if (query.category) items = items.filter((i) => i.category === query.category);
    if (query.severity) items = items.filter((i) => i.severity === query.severity);
    if (query.status) items = items.filter((i) => i.status === query.status);
    // No lifecycle filtering on demo fixtures: they predate the lifecycle
    // contract and carry no lifecycle value. Showing all of them (labeled
    // demo) is more honest than filtering them out.
    const total = items.length;
    const offset = query.offset ?? 0;
    const limit = query.limit ?? 50;
    items = items.slice(offset, offset + limit);
    return {
      incidents: items,
      total,
      limit,
      offset,
      mode: "demo-fallback",
      apiError: result.error,
      isDemoFallback: true,
      isEmpty: items.length === 0,
    };
  }

  return {
    incidents: result.items,
    total: result.total,
    limit: result.limit,
    offset: result.offset,
    mode: "live",
    isDemoFallback: false,
    isEmpty: result.items.length === 0,
  };
}

export async function loadSourceStatus(): Promise<StatusViewData> {
  const result: StatusResult = await getSourceStatus();
  return {
    sources: result.sources,
    mode: result.mode,
    apiError: result.error,
    isDemoFallback: result.mode === "demo-fallback",
  };
}

export function pickPrimarySource(sources: SourceStatus[]): SourceStatus | undefined {
  return sources.find((s) => s.sourceKey === "dgt_incidents_v37") ?? sources[0];
}


/**
 * Loads every incident page for the map, with a defensive upper bound.
 * If the source contains more than the cap, the caller receives isTruncated=true
 * and must communicate that the map is showing a partial set.
 *
 * Pages are fetched in parallel batches: the backend caps `limit` at 100,
 * so throughput comes from concurrency, not page size. Order is preserved
 * (Promise.all resolves in input order per batch). An aborted signal rejects
 * immediately without demo-fallback: cancellation is user intent, not outage.
 */
export async function loadAllIncidentsForMap(maxItems = 1500, signal?: AbortSignal): Promise<IncidentsViewData & { isTruncated: boolean }> {
  const pageSize = 100;
  const concurrency = 10;
  signal?.throwIfAborted();
  const first = await getIncidents({ limit: pageSize, offset: 0, signal });

  if (first.mode === "demo-fallback") {
    const demo = await loadIncidents({ limit: maxItems, offset: 0 });
    return { ...demo, isTruncated: demo.total > demo.incidents.length };
  }

  const items = [...first.items];
  const total = first.total;
  const offsets: number[] = [];
  for (let offset = first.items.length; offset < Math.min(total, maxItems); offset += pageSize) {
    offsets.push(offset);
  }

  let done = false;
  for (let i = 0; i < offsets.length && !done; i += concurrency) {
    signal?.throwIfAborted();
    const batch = offsets.slice(i, i + concurrency);
    const pages = await Promise.all(
      batch.map((offset) => getIncidents({ limit: Math.min(pageSize, maxItems - offset), offset, signal })),
    );
    for (const next of pages) {
      if (next.mode !== "live") {
        return {
          incidents: items,
          total,
          limit: items.length,
          offset: 0,
          mode: "live",
          apiError: next.error ?? "La carga paginada se interrumpió.",
          isDemoFallback: false,
          isEmpty: items.length === 0,
          isTruncated: true,
        };
      }
      if (next.items.length === 0) {
        done = true;
        break;
      }
      items.push(...next.items);
    }
  }

  return {
    incidents: items,
    total,
    limit: items.length,
    offset: 0,
    mode: "live",
    isDemoFallback: false,
    isEmpty: items.length === 0,
    isTruncated: items.length < total,
  };
}
