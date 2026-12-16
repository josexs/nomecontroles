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
    return {
      incidents: [],
      total: 0,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
      mode: "demo-fallback",
      apiError: result.error,
      isDemoFallback: true,
      isEmpty: true,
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
  // Operational map shows current incidents only (backend-filtered).
  const base = { lifecycle: "current" as const };
  const first = await getIncidents({ ...base, limit: pageSize, offset: 0, signal });

  if (first.mode === "demo-fallback") {
    const demo = await loadIncidents({ ...base, limit: maxItems, offset: 0 });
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
      batch.map((offset) => getIncidents({ ...base, limit: Math.min(pageSize, maxItems - offset), offset, signal })),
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
