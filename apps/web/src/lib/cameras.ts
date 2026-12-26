import { getCameras, getSourceStatus, type CamerasQuery, type CamerasResult, type StatusResult, type SourceStatus, type DataMode, SSR_TIMEOUT_MS, isTransientTimeout, withTransientTimeoutRetry } from "@/lib/api";
import { formatKilometerPoint } from "@/lib/utils";
import type { Camera } from "@/types/traffic";

/** Case-insensitive substring match over camera identity and location fields. */
export function matchesCameraQuery(camera: Camera, q: string): boolean {
  if (!q || !q.trim()) return true;
  const needle = q.trim().toLowerCase();
  const cam = camera as Camera & { roadDestination?: string | null; sourceId?: string };
  const km = cam.kilometerPoint;
  const values = [
    cam.sourceId,
    cam.id,
    cam.name,
    cam.road,
    cam.roadDestination,
    cam.province,
    cam.direction,
    km == null ? null : String(km),
    km != null && Number.isInteger(km) ? km.toFixed(1) : null,
  ];
  return values.some((value) => value != null && String(value).toLowerCase().includes(needle));
}

export interface CamerasViewData {
  cameras: Camera[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
  isEmpty: boolean;
}

export interface CameraStatusViewData {
  sources: SourceStatus[];
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
}

/** Normalize a backend camera record into the frontend Camera shape. */
function normalizeLiveCamera(item: Camera): Camera {
  return {
    ...item,
    province: item.province ?? "",
    region: item.region ?? "",
    km: formatKilometerPoint(item.kilometerPoint) ?? undefined,
    updatedAt: item.lastUpdateAt ?? item.updatedAt ?? item.observedAt ?? "",
  };
}

export interface SsrLoadOptions {
  timeoutMs?: number;
  retryTransientTimeouts?: boolean;
}

export async function loadCameras(query: CamerasQuery = {}, options: SsrLoadOptions = {}): Promise<CamerasViewData> {
  const timeoutMs = options.timeoutMs ?? query.timeoutMs ?? SSR_TIMEOUT_MS;
  const retryTransientTimeouts = options.retryTransientTimeouts ?? true;
  const run = () => getCameras({ ...query, timeoutMs });
  const result: CamerasResult = retryTransientTimeouts ? await withTransientTimeoutRetry(run, 1) : await run();

  if (result.mode === "demo-fallback") {
    return {
      cameras: [],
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
    cameras: result.items.map(normalizeLiveCamera),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
    mode: "live",
    isDemoFallback: false,
    isEmpty: result.items.length === 0,
  };
}

export async function loadCameraStatus(): Promise<CameraStatusViewData> {
  const run = () => getSourceStatus(undefined, SSR_TIMEOUT_MS);
  const result: StatusResult = await withTransientTimeoutRetry(run, 1);
  return {
    sources: result.sources,
    mode: result.mode,
    apiError: result.error,
    isDemoFallback: result.mode === "demo-fallback",
  };
}

export function pickPrimaryCameraSource(sources: SourceStatus[]): SourceStatus | undefined {
  return sources.find((s) => s.sourceKey === "dgt_cameras_v37") ?? sources[0];
}

export interface SsrLoadAllOptions {
  retryTransientTimeouts?: boolean;
  /** Global pagination budget (ms). When exceeded, stop fetching more pages and return partial. */
  budgetMs?: number;
  /** Time source for deterministic tests. */
  now?: () => number;
}

/**
 * Loads the whole camera catalog with a defensive upper bound.
 * The catalog is small (~2000 devices); callers showing counts must use
 * `total` and warn when `isTruncated` is true.
 *
 * Pages are fetched in parallel batches: the backend caps `limit` at 100,
 * so throughput comes from concurrency, not page size. Order is preserved
 * (Promise.all resolves in input order per batch). An aborted signal rejects
 * immediately without demo-fallback: cancellation is user intent, not outage.
 */
export async function loadAllCameras(maxItems = 2000, signal?: AbortSignal, options: SsrLoadAllOptions = {}): Promise<CamerasViewData & { isTruncated: boolean }> {
  const pageSize = 100;
  const concurrency = 4;
  const timeoutMs = SSR_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const deadline = typeof options.budgetMs === "number" ? now() + options.budgetMs : undefined;
  const hasBudget = (minRemainingMs = 0) => deadline === undefined || (deadline - now()) > minRemainingMs;
  const budgetExhausted = () => deadline !== undefined && (deadline - now()) <= 0;

  signal?.throwIfAborted();
  if (!hasBudget(timeoutMs)) {
    return { cameras: [], total: 0, limit: 0, offset: 0, mode: "demo-fallback", apiError: "Presupuesto de carga agotado antes de iniciar.", isDemoFallback: true, isEmpty: true, isTruncated: false };
  }
  let first = await getCameras({ limit: pageSize, offset: 0, signal, timeoutMs });

  // Single retry for transient cold-start timeout on the first page only.
  const retryTransientTimeouts = options.retryTransientTimeouts ?? true;
  if (retryTransientTimeouts && isTransientTimeout(first)) {
    signal?.throwIfAborted();
    if (hasBudget(timeoutMs)) {
      first = await getCameras({ limit: pageSize, offset: 0, signal, timeoutMs });
    }
  }

  if (first.mode === "demo-fallback") {
    return {
      cameras: [],
      total: 0,
      limit: pageSize,
      offset: 0,
      mode: "demo-fallback",
      apiError: first.error,
      isDemoFallback: true,
      isEmpty: true,
      isTruncated: false,
    };
  }

  const items = [...first.items];
  const total = first.total;
  const offsets: number[] = [];
  for (let offset = first.items.length; offset < Math.min(total, maxItems); offset += pageSize) {
    offsets.push(offset);
  }

  let done = false;
  let budgetStopped = false;
  for (let i = 0; i < offsets.length && !done; i += concurrency) {
    signal?.throwIfAborted();
    if (!hasBudget(timeoutMs)) { budgetStopped = true; break; }
    const batch = offsets.slice(i, i + concurrency);
    const pages = await Promise.all(
      batch.map((offset) => getCameras({ limit: Math.min(pageSize, maxItems - offset), offset, signal, timeoutMs })),
    );
    for (const next of pages) {
      if (next.mode !== "live") {
        return {
          cameras: items.map(normalizeLiveCamera),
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
    if (!done && budgetExhausted()) { budgetStopped = true; break; }
  }

  const truncated = items.length < total || budgetStopped;
  return {
    cameras: items.map(normalizeLiveCamera),
    total,
    limit: items.length,
    offset: 0,
    mode: "live",
    isDemoFallback: false,
    isEmpty: items.length === 0,
    isTruncated: truncated,
    ...(budgetStopped ? { apiError: "Presupuesto de carga agotado: se muestran resultados parciales." } : {}),
  };
}
