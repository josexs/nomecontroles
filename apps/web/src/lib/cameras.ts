import { getCameras, getSourceStatus, type CamerasQuery, type CamerasResult, type StatusResult, type SourceStatus, type DataMode, SSR_TIMEOUT_MS, isTransientTimeout, withTransientTimeoutRetry } from "@/lib/api";
import { formatCameraDirection, formatKilometerPoint } from "@/lib/utils";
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

/** Human-readable source location details used to distinguish nearby camera records. */
export function cameraPositionDetails(camera: Camera): string[] {
  const km = camera.km?.trim() || formatKilometerPoint(camera.kilometerPoint);
  const direction = camera.direction?.trim();
  const details = [
    km,
    direction && !["unknown", "undefined"].includes(direction.toLowerCase())
      ? formatCameraDirection(direction)
      : null,
  ].filter((value): value is string => Boolean(value));
  const sourceId = typeof camera.sourceId === "string" && camera.sourceId.trim() ? camera.sourceId.trim() : null;
  if (details.length > 0) return sourceId ? [...details, `Código DGT ${sourceId}`] : details;

  const coordinates = camera.geometry?.type === "Point" ? camera.geometry.coordinates : null;
  if (Array.isArray(coordinates) && coordinates.length >= 2) {
    const [longitude, latitude] = coordinates;
    if (typeof longitude === "number" && Number.isFinite(longitude) && typeof latitude === "number" && Number.isFinite(latitude)) {
      return [`Coordenadas ${latitude.toFixed(4)}, ${longitude.toFixed(4)}`];
    }
  }
  return camera.sourceId ? [`Código DGT ${camera.sourceId}`] : [];
}

/** Removes repeated copies caused by overlapping pagination or aliased camera identifiers. */
export function dedupeCameraRecords(items: Camera[]): Camera[] {
  const seenIds = new Set<string>();
  const out: Camera[] = [];
  for (const camera of items) {
    const sourceId = typeof camera.sourceId === "string" ? camera.sourceId.trim() : "";
    const ids = [camera.id, sourceId, sourceId ? `dgtcam:${sourceId}` : ""].filter(Boolean);
    if (ids.some((id) => seenIds.has(id))) continue;
    for (const id of ids) seenIds.add(id);
    out.push(camera);
  }
  return out;
}

export interface PossibleDuplicateGroup {
  key: string;
  ids: string[];
  count: number;
}

export interface PossibleDuplicatesSummary {
  groups: number;
  records: number;
  byId: Record<string, { key: string; groupSize: number }>;}

export interface CamerasViewData {
  cameras: Camera[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
  isEmpty: boolean;
  possibleDuplicates?: PossibleDuplicatesSummary;
  timedOut?: boolean;
  transient?: boolean;
}

export interface CameraStatusViewData {
  sources: SourceStatus[];
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
}

/** Normalize a backend camera record into the frontend Camera shape. */
export function normalizeLiveCamera(item: Camera): Camera {
  return {
    ...item,
    province: item.province ?? "",
    region: item.region ?? "",
    km: formatKilometerPoint(item.kilometerPoint) ?? undefined,
    updatedAt: item.lastUpdateAt ?? item.updatedAt ?? item.observedAt ?? "",
  };
}

function normalizeKeyText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function hasCoords(camera: Camera): boolean {
  const rec = camera as unknown as Record<string, unknown>;
  const latRaw = rec.lat;
  const lonRaw = rec.lon;
  if (typeof latRaw === "number" && typeof lonRaw === "number" && Number.isFinite(latRaw) && Number.isFinite(lonRaw)) {
    if (latRaw >= -90 && latRaw <= 90 && lonRaw >= -180 && lonRaw <= 180) return true;
  }
  const geom = rec.geometry as { type?: unknown; coordinates?: unknown } | undefined;
  const coords = geom?.coordinates;
  const isValidPair = (pair: unknown): boolean => {
    if (!Array.isArray(pair) || pair.length < 2) return false;
    const lon = Number(pair[0]);
    const lat = Number(pair[1]);
    return Number.isFinite(lon) && Number.isFinite(lat) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  };
  if (geom?.type === "Point") {
    return isValidPair(coords);
  }
  if (geom?.type === "LineString") {
    if (!Array.isArray(coords) || coords.length < 2) return false;
    return coords.some((pair) => isValidPair(pair));
  }
  // Fallback defensivo para geometrías sin type pero con forma reconocible.
  if (Array.isArray(coords) && coords.length >= 2 && typeof coords[0] === "number" && typeof coords[1] === "number") {
    return isValidPair(coords);
  }
  if (Array.isArray(coords) && coords.length >= 1 && Array.isArray(coords[0])) {
    return coords.some((pair) => isValidPair(pair));
  }
  return false;
}

function cameraDuplicateGroupKey(camera: Camera): string | null {
  // Solo candidatos sin coordenadas. Con coords no hay señal textual suficiente.
  if (hasCoords(camera)) return null;
  const road = normalizeKeyText(camera.road);
  const name = normalizeKeyText(camera.name);
  const source = normalizeKeyText(camera.source?.name ?? "");
  return ["no-coords", source, road, name].join("|");
}

export function detectPossibleCameraDuplicates(items: Camera[]): PossibleDuplicatesSummary {
  const groups = new Map<string, string[]>();
  for (const item of items) {
    const key = cameraDuplicateGroupKey(item);
    if (!key) continue;
    const recId = item as unknown as Record<string, unknown>;
    const stableId = (typeof recId.id === "string" && recId.id) || (typeof recId.sourceId === "string" && recId.sourceId) || "";
    if (!stableId) continue;
    const arr = groups.get(key) ?? [];
    if (!arr.includes(stableId)) arr.push(stableId);
    groups.set(key, arr);
  }
  const byId: Record<string, { key: string; groupSize: number }> = {};
  let groupCount = 0;
  let recordCount = 0;
  for (const [key, ids] of groups.entries()) {
    if (ids.length < 2) continue;
    groupCount += 1;
    recordCount += ids.length;
    for (const id of ids) byId[id] = { key, groupSize: ids.length };
  }
  return { groups: groupCount, records: recordCount, byId };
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
      timedOut: result.timedOut,
      transient: result.transient,
    };
  }

  const cameras = dedupeCameraRecords(result.items.map(normalizeLiveCamera));
  return {
    cameras,
    total: result.total,
    limit: result.limit,
    offset: result.offset,
    mode: "live",
    isDemoFallback: false,
    isEmpty: result.items.length === 0,
    possibleDuplicates: detectPossibleCameraDuplicates(cameras),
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
      timedOut: first.timedOut,
      transient: first.transient,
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
        const cameras = dedupeCameraRecords(items.map(normalizeLiveCamera));
        return {
          cameras,
          total,
          limit: cameras.length,
          offset: 0,
          mode: "live",
          apiError: next.error ?? "La carga paginada se interrumpió.",
          isDemoFallback: false,
          isEmpty: cameras.length === 0,
          isTruncated: true,
          possibleDuplicates: detectPossibleCameraDuplicates(cameras),
          timedOut: next.timedOut,
          transient: next.transient,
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

  const cameras = dedupeCameraRecords(items.map(normalizeLiveCamera));  return {
    cameras,
    total,
    limit: cameras.length,
    offset: 0,
    mode: "live",
    isDemoFallback: false,
    isEmpty: cameras.length === 0,
    isTruncated: items.length < total || budgetStopped,
    possibleDuplicates: detectPossibleCameraDuplicates(cameras),
    ...(budgetStopped ? { apiError: "Presupuesto de carga agotado: se muestran resultados parciales." } : {}),  };
}
