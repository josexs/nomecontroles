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
