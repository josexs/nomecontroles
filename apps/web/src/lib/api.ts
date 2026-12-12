import type { Camera, Incident } from "@/types/traffic";

export type DataMode = "live" | "demo-fallback";

export interface SourceStatus {
  sourceKey: string;
  name: string;
  kind: "official" | "demo" | "community";
  url: string;
  enabled: boolean;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  lastRecordCount: number | null;
  lastDurationMs: number | null;
  lastRunStatus: "ok" | "error" | null;
  freshness: "live" | "stale" | "unavailable" | "demo";
  staleAfterSeconds: number;
}

interface ApiEnvelope<T> {
  data: T;
  meta: {
    generatedAt?: string;
    total?: number;
    limit?: number;
    offset?: number;
  };
}

export interface IncidentsQuery {
  road?: string;
  province?: string;
  category?: string;
  severity?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export interface IncidentsResult {
  items: Incident[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  error?: string;
}

export interface StatusResult {
  sources: SourceStatus[];
  mode: DataMode;
  error?: string;
}

const DEFAULT_API_BASE = "http://localhost:8000";

function getApiBaseUrl(): string {
  // Server-side env var. Not exposed to browser.
  const raw = process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || DEFAULT_API_BASE;
  return raw.replace(/\/+$/, "");
}

export class ApiHttpError extends Error {
  readonly status: number;
  constructor(status: number, message?: string) {
    super(message ?? `API error ${status}`);
    this.name = "ApiHttpError";
    this.status = status;
  }
}

async function fetchJson<T>(path: string, timeoutMs = 4000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${getApiBaseUrl()}${path}`, {
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      throw new ApiHttpError(res.status);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function getIncidents(query: IncidentsQuery = {}): Promise<IncidentsResult> {
  const params = new URLSearchParams();
  if (query.road) params.set("road", query.road);
  if (query.province) params.set("province", query.province);
  if (query.category) params.set("category", query.category);
  if (query.severity) params.set("severity", query.severity);
  if (query.status) params.set("status", query.status);
  params.set("limit", String(query.limit ?? 50));
  params.set("offset", String(query.offset ?? 0));
  const qs = params.toString();

  try {
    const json = await fetchJson<ApiEnvelope<Incident[]>>(`/api/v1/incidents?${qs}`);
    const items = Array.isArray(json.data) ? json.data : [];
    return {
      items,
      total: json.meta?.total ?? items.length,
      limit: json.meta?.limit ?? (query.limit ?? 50),
      offset: json.meta?.offset ?? (query.offset ?? 0),
      mode: "live",
    };
  } catch (err) {
    return {
      items: [],
      total: 0,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
      mode: "demo-fallback",
      error: err instanceof Error ? err.message : "No se pudo conectar con la API",
    };
  }
}

export async function getIncidentById(id: string): Promise<{ item: Incident | null; mode: DataMode; error?: string }> {
  try {
    const json = await fetchJson<ApiEnvelope<Incident>>(`/api/v1/incidents/${encodeURIComponent(id)}`);
    return { item: json.data ?? null, mode: "live" };
  } catch (err) {
    // A 404 means the API is up and answered "this incident does not exist".
    // It must NOT trigger the demo fallback: callers render notFound().
    if (err instanceof ApiHttpError && err.status === 404) {
      return { item: null, mode: "live" };
    }
    return {
      item: null,
      mode: "demo-fallback",
      error: err instanceof Error ? err.message : "No se pudo conectar con la API",
    };
  }
}

export async function getSourceStatus(): Promise<StatusResult> {
  try {
    const json = await fetchJson<ApiEnvelope<{ sources: SourceStatus[] }>>("/api/v1/status");
    const sources = Array.isArray(json.data?.sources) ? json.data.sources : [];
    return { sources, mode: "live" };
  } catch (err) {
    return {
      sources: [],
      mode: "demo-fallback",
      error: err instanceof Error ? err.message : "No se pudo conectar con la API",
    };
  }
}

export interface CamerasQuery {
  road?: string;
  province?: string;
  limit?: number;
  offset?: number;
}

export interface CamerasResult {
  items: Camera[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  error?: string;
}

export async function getCameras(query: CamerasQuery = {}): Promise<CamerasResult> {
  const params = new URLSearchParams();
  if (query.road) params.set("road", query.road);
  if (query.province) params.set("province", query.province);
  params.set("limit", String(query.limit ?? 50));
  params.set("offset", String(query.offset ?? 0));
  const qs = params.toString();

  try {
    const json = await fetchJson<ApiEnvelope<Camera[]>>(`/api/v1/cameras?${qs}`);
    const items = Array.isArray(json.data) ? json.data : [];
    return {
      items,
      total: json.meta?.total ?? items.length,
      limit: json.meta?.limit ?? (query.limit ?? 50),
      offset: json.meta?.offset ?? (query.offset ?? 0),
      mode: "live",
    };
  } catch (err) {
    return {
      items: [],
      total: 0,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
      mode: "demo-fallback",
      error: err instanceof Error ? err.message : "No se pudo conectar con la API",
    };
  }
}

export async function getCameraById(id: string): Promise<{ item: Camera | null; mode: DataMode; error?: string }> {
  try {
    const json = await fetchJson<ApiEnvelope<Camera>>(`/api/v1/cameras/${encodeURIComponent(id)}`);
    return { item: json.data ?? null, mode: "live" };
  } catch (err) {
    // A 404 means the API is up and answered "this camera does not exist".
    // It must NOT trigger the demo fallback.
    if (err instanceof ApiHttpError && err.status === 404) {
      return { item: null, mode: "live" };
    }
    return {
      item: null,
      mode: "demo-fallback",
      error: err instanceof Error ? err.message : "No se pudo conectar con la API",
    };
  }
}

export function getApiBaseUrlForDisplay(): string {
  return getApiBaseUrl();
}
