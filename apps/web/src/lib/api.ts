import type { Camera, Incident, SpeedControl } from "@/types/traffic";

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
  /** Operational lifecycle filter: current | unseen | resolved | historic. Absent = no filtering. */
  lifecycle?: string;
  q?: string;
  limit?: number;
  offset?: number;
  /** Cancels the underlying HTTP request (never reported as API outage). */
  signal?: AbortSignal;
  /** Per-request timeout in ms. Defaults to the short client timeout. */
  timeoutMs?: number;
}

export interface IncidentsResult {
  items: Incident[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  error?: string;
  /** True when the request failed due to our own timeout (transient/cold-start candidate). */
  timedOut?: boolean;
}

export interface StatusResult {
  sources: SourceStatus[];
  mode: DataMode;
  error?: string;
  /** True when the request failed due to our own timeout (transient/cold-start candidate). */
  timedOut?: boolean;
}

const DEFAULT_API_BASE = "http://localhost:8000";
/** Longer timeout for SSR loaders (Render Free cold start can exceed 4s). */
export const SSR_TIMEOUT_MS = 15000;

export function isTransientTimeout(result: { timedOut?: boolean; mode?: string }): boolean {
  return result.mode === "demo-fallback" && result.timedOut === true;
}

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

/** True for DOMException abort errors (user cancellation, never API outage). */
export function isAbortError(err: unknown): boolean {
  return (
    err instanceof DOMException && err.name === "AbortError" ||
    (typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError")
  );
}

async function fetchJson<T>(path: string, timeoutMs = 4000, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (signal) {
    // Fail fast on an already-aborted signal; otherwise propagate.
    signal.throwIfAborted();
    signal.addEventListener("abort", onExternalAbort, { once: true });
  }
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
    signal?.removeEventListener("abort", onExternalAbort);
  }
}

export async function getIncidents(query: IncidentsQuery = {}): Promise<IncidentsResult> {
  const params = new URLSearchParams();
  if (query.road) params.set("road", query.road);
  if (query.province) params.set("province", query.province);
  if (query.category) params.set("category", query.category);
  if (query.severity) params.set("severity", query.severity);
  if (query.status) params.set("status", query.status);
  if (query.lifecycle) params.set("lifecycle", query.lifecycle);
  if (query.q?.trim()) params.set("q", query.q.trim());
  params.set("limit", String(query.limit ?? 50));
  params.set("offset", String(query.offset ?? 0));
  const qs = params.toString();

  try {
    const json = await fetchJson<ApiEnvelope<Incident[]>>(`/api/v1/incidents?${qs}`, query.timeoutMs ?? 4000, query.signal);
    const items = Array.isArray(json.data) ? json.data : [];
    return {
      items,
      total: json.meta?.total ?? items.length,
      limit: json.meta?.limit ?? (query.limit ?? 50),
      offset: json.meta?.offset ?? (query.offset ?? 0),
      mode: "live",
    };
  } catch (err) {
    // User cancellation (external signal aborted) is intent, not an outage:
    // rethrow, never demo-fallback. Internal timeout aborts fall through.
    if (isAbortError(err) && query.signal?.aborted) throw err;
    const timedOut = isAbortError(err);
    return {
      items: [],
      total: 0,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
      mode: "demo-fallback",
      error: err instanceof Error ? err.message : "No se pudo conectar con la API",
      timedOut,
    };
  }
}

export async function getIncidentById(
  id: string,
  signal?: AbortSignal,
): Promise<{ item: Incident | null; mode: DataMode; error?: string }> {
  try {
    const json = await fetchJson<ApiEnvelope<Incident>>(`/api/v1/incidents/${encodeURIComponent(id)}`, 4000, signal);
    return { item: json.data ?? null, mode: "live" };
  } catch (err) {
    if (isAbortError(err) && signal?.aborted) throw err;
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

export async function getSourceStatus(signal?: AbortSignal, timeoutMs = 4000): Promise<StatusResult> {
  try {
    const json = await fetchJson<ApiEnvelope<{ sources: SourceStatus[] }>>("/api/v1/status", timeoutMs, signal);
    const sources = Array.isArray(json.data?.sources) ? json.data.sources : [];
    return { sources, mode: "live" };
  } catch (err) {
    if (isAbortError(err) && signal?.aborted) throw err;
    const timedOut = isAbortError(err);
    return {
      sources: [],
      mode: "demo-fallback",
      error: err instanceof Error ? err.message : "No se pudo conectar con la API",
      timedOut,
    };
  }
}

export interface CamerasQuery {
  road?: string;
  province?: string;
  q?: string;
  limit?: number;
  offset?: number;
  /** Cancels the underlying HTTP request (never reported as API outage). */
  signal?: AbortSignal;
  /** Per-request timeout in ms. Defaults to the short client timeout. */
  timeoutMs?: number;
}

export interface CamerasResult {
  items: Camera[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  error?: string;
  /** True when the request failed due to our own timeout (transient/cold-start candidate). */
  timedOut?: boolean;
}

export async function getCameras(query: CamerasQuery = {}): Promise<CamerasResult> {
  const params = new URLSearchParams();
  if (query.road) params.set("road", query.road);
  if (query.province) params.set("province", query.province);
  if (query.q?.trim()) params.set("q", query.q.trim());
  params.set("limit", String(query.limit ?? 50));
  params.set("offset", String(query.offset ?? 0));
  const qs = params.toString();

  try {
    const json = await fetchJson<ApiEnvelope<Camera[]>>(`/api/v1/cameras?${qs}`, query.timeoutMs ?? 4000, query.signal);
    const items = Array.isArray(json.data) ? json.data : [];
    return {
      items,
      total: json.meta?.total ?? items.length,
      limit: json.meta?.limit ?? (query.limit ?? 50),
      offset: json.meta?.offset ?? (query.offset ?? 0),
      mode: "live",
    };
  } catch (err) {
    if (isAbortError(err) && query.signal?.aborted) throw err;
    const timedOut = isAbortError(err);
    return {
      items: [],
      total: 0,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
      mode: "demo-fallback",
      error: err instanceof Error ? err.message : "No se pudo conectar con la API",
      timedOut,
    };
  }
}

export async function getCameraById(
  id: string,
  signal?: AbortSignal,
): Promise<{ item: Camera | null; mode: DataMode; error?: string }> {
  try {
    const json = await fetchJson<ApiEnvelope<Camera>>(`/api/v1/cameras/${encodeURIComponent(id)}`, 4000, signal);
    return { item: json.data ?? null, mode: "live" };
  } catch (err) {
    if (isAbortError(err) && signal?.aborted) throw err;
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

export interface SpeedControlsQuery {
  road?: string;
  province?: string;
  kind?: "fixed" | "section";
  q?: string;
  limit?: number;
  offset?: number;
  /** Cancels the underlying HTTP request (never reported as API outage). */
  signal?: AbortSignal;
  /** Per-request timeout in ms. Defaults to the short client timeout. */
  timeoutMs?: number;
}

export interface SpeedControlsResult {
  items: SpeedControl[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  error?: string;
  /** True when the request failed due to our own timeout (transient/cold-start candidate). */
  timedOut?: boolean;
}

export async function getSpeedControls(query: SpeedControlsQuery = {}): Promise<SpeedControlsResult> {
  const params = new URLSearchParams();
  if (query.road) params.set("road", query.road);
  if (query.province) params.set("province", query.province);
  if (query.kind) params.set("kind", query.kind);
  if (query.q?.trim()) params.set("q", query.q.trim());
  params.set("limit", String(query.limit ?? 50));
  params.set("offset", String(query.offset ?? 0));
  const qs = params.toString();

  try {
    const json = await fetchJson<ApiEnvelope<SpeedControl[]>>(`/api/v1/speed-controls?${qs}`, query.timeoutMs ?? 4000, query.signal);
    const items = Array.isArray(json.data) ? json.data : [];
    return {
      items,
      total: json.meta?.total ?? items.length,
      limit: json.meta?.limit ?? (query.limit ?? 50),
      offset: json.meta?.offset ?? (query.offset ?? 0),
      mode: "live",
    };
  } catch (err) {
    if (isAbortError(err) && query.signal?.aborted) throw err;
    const timedOut = isAbortError(err);
    return {
      items: [],
      total: 0,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
      mode: "demo-fallback",
      error: err instanceof Error ? err.message : "No se pudo conectar con la API",
      timedOut,
    };
  }
}

export async function getSpeedControlById(
  id: string,
  signal?: AbortSignal,
): Promise<{ item: SpeedControl | null; mode: DataMode; error?: string }> {
  try {
    const json = await fetchJson<ApiEnvelope<SpeedControl>>(`/api/v1/speed-controls/${encodeURIComponent(id)}`, 4000, signal);
    return { item: json.data ?? null, mode: "live" };
  } catch (err) {
    if (isAbortError(err) && signal?.aborted) throw err;
    // A 404 means the API is up and answered "this control does not exist".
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
