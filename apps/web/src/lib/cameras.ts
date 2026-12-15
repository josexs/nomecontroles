import { cameras as demoCameras } from "@/data/demo";
import { getCameras, getSourceStatus, type CamerasQuery, type CamerasResult, type StatusResult, type SourceStatus, type DataMode } from "@/lib/api";
import { formatKilometerPoint } from "@/lib/utils";
import type { Camera } from "@/types/traffic";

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

export async function loadCameras(query: CamerasQuery = {}): Promise<CamerasViewData> {
  const result: CamerasResult = await getCameras(query);

  if (result.mode === "demo-fallback") {
    // Keep demo fixtures searchable so filters still feel functional offline.
    let items = [...demoCameras];
    if (query.road) {
      const r = query.road.toLowerCase();
      items = items.filter((c) => c.road.toLowerCase().includes(r));
    }
    if (query.province) {
      const p = query.province.toLowerCase();
      items = items.filter((c) => (c.province || "").toLowerCase() === p);
    }
    const total = items.length;
    const offset = query.offset ?? 0;
    const limit = query.limit ?? 50;
    items = items.slice(offset, offset + limit);
    return {
      cameras: items,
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
  const result: StatusResult = await getSourceStatus();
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
export async function loadAllCameras(maxItems = 2000, signal?: AbortSignal): Promise<CamerasViewData & { isTruncated: boolean }> {
  const pageSize = 100;
  const concurrency = 10;
  signal?.throwIfAborted();
  const first = await getCameras({ limit: pageSize, offset: 0, signal });

  if (first.mode === "demo-fallback") {
    const demo = await loadCameras({ limit: maxItems, offset: 0 });
    return { ...demo, isTruncated: demo.total > demo.cameras.length };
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
      batch.map((offset) => getCameras({ limit: Math.min(pageSize, maxItems - offset), offset, signal })),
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
  }

  return {
    cameras: items.map(normalizeLiveCamera),
    total,
    limit: items.length,
    offset: 0,
    mode: "live",
    isDemoFallback: false,
    isEmpty: items.length === 0,
    isTruncated: items.length < total,
  };
}
