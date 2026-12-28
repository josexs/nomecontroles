import { isAbortError, type DataMode, type SourceStatus } from "./api";
import type { CamerasViewData } from "./cameras";
import type { IncidentsViewData } from "./incidents";
import type { Camera, Incident } from "@/types/traffic";

export const INCIDENTS_SOURCE_KEY = "dgt_incidents_v37";
export const CAMERAS_SOURCE_KEY = "dgt_cameras_v37";

/**
 * Central refresh cadence for the live map (single source of truth).
 * Mirrors the backend polling loops: incidents every ~90 s, cameras hourly.
 * Each tick costs a single /status request; sources reload only when their
 * `lastSuccessAt` moved since the last load.
 */
export const MAP_REFRESH_INTERVALS = {
  incidentsMs: 90_000,
  camerasMs: 3_600_000,
  statusMs: 90_000,
} as const;

export interface RefreshKnown {
  incidents: string | null;
  cameras: string | null;
}

export interface CyclePatch {
  incidents?: Incident[];
  total?: number;
  isTruncated?: boolean;
  mode?: DataMode;
  error?: string;
  cameras?: Camera[];
  camerasTotal?: number;
  camerasTruncated?: boolean;
  camerasMode?: DataMode;
  camerasError?: string;
  sourceStatus?: SourceStatus[];
  statusError?: string;
  lastUpdated?: string;
}

export interface CycleResult {
  completed: boolean;
  aborted: boolean;
  skipped: boolean;
}

export interface CycleDeps {
  signal: AbortSignal;
  isAlive: () => boolean;
  /** Returns false when another cycle is already running (skip, don't queue). */
  tryAcquire: () => boolean;
  release: () => void;
  /** Last seen `lastSuccessAt` per source; mutated on successful reload. */
  known: RefreshKnown;
  getStatus: (signal: AbortSignal) => Promise<{ sources: SourceStatus[]; mode: DataMode; error?: string }>;
  loadIncidents: (signal: AbortSignal) => Promise<IncidentsViewData & { isTruncated: boolean }>;
  loadCameras: (signal: AbortSignal) => Promise<CamerasViewData & { isTruncated: boolean }>;
  onPatch: (patch: CyclePatch) => void;
}

export function lastSuccessOf(sources: SourceStatus[], key: string): string | null {
  return sources.find((s) => s.sourceKey === key)?.lastSuccessAt ?? null;
}

export function latestSourceSuccessAt(sources: SourceStatus[], sourceKeys?: readonly string[]): string | null {
  let latest: { value: string; timestamp: number } | null = null;
  for (const source of sources) {
    if (sourceKeys && !sourceKeys.includes(source.sourceKey)) continue;
    const value = source.lastSuccessAt;
    if (!value) continue;
    const timestamp = Date.parse(value);
    if (Number.isFinite(timestamp) && (!latest || timestamp > latest.timestamp)) latest = { value, timestamp };
  }
  return latest?.value ?? null;
}

/**
 * One refresh cycle: single `/status` request, then per-source reload only
 * when that source's `lastSuccessAt` moved since the last load.
 *
 * Cooperative cancellation: an aborted signal rejects immediately and the
 * cycle returns `{ aborted: true }` WITHOUT patching state and WITHOUT
 * falling back to demo data — cancellation is user intent, not an outage.
 * `onPatch` fires only while `isAlive()` (no updates after unmount).
 * Overlap is prevented by `tryAcquire`/`release`.
 */
export async function runRefreshCycle(deps: CycleDeps): Promise<CycleResult> {
  if (!deps.tryAcquire()) return { completed: false, aborted: false, skipped: true };
  try {
    try {
      deps.signal.throwIfAborted();
    } catch {
      return { completed: false, aborted: true, skipped: false };
    }
    let status: { sources: SourceStatus[]; mode: DataMode; error?: string };
    try {
      status = await deps.getStatus(deps.signal);
    } catch (err) {
      if (isAbortError(err)) return { completed: false, aborted: true, skipped: false };
      throw err;
    }
    if (!deps.isAlive()) return { completed: false, aborted: false, skipped: false };

    const nextIncidents = status.mode === "live" ? lastSuccessOf(status.sources, INCIDENTS_SOURCE_KEY) : null;
    const nextCameras = status.mode === "live" ? lastSuccessOf(status.sources, CAMERAS_SOURCE_KEY) : null;
    const wantIncidents = nextIncidents !== null && nextIncidents !== deps.known.incidents;
    const wantCameras = nextCameras !== null && nextCameras !== deps.known.cameras;

    const patch: CyclePatch = { statusError: status.error };
    if (status.mode === "live") {
      patch.sourceStatus = status.sources;
    }

    if (wantIncidents || wantCameras) {
      let inc: (IncidentsViewData & { isTruncated: boolean }) | null = null;
      let cam: (CamerasViewData & { isTruncated: boolean }) | null = null;
      try {
        [inc, cam] = await Promise.all([
          wantIncidents ? deps.loadIncidents(deps.signal) : Promise.resolve(null),
          wantCameras ? deps.loadCameras(deps.signal) : Promise.resolve(null),
        ]);
      } catch (err) {
        if (isAbortError(err) || deps.signal.aborted) return { completed: false, aborted: true, skipped: false };
        throw err;
      }
      if (!deps.isAlive()) return { completed: false, aborted: false, skipped: false };
      if (deps.signal.aborted) return { completed: false, aborted: true, skipped: false };

      const now = new Date().toISOString();
      if (inc && inc.mode !== "demo-fallback") {
        deps.known.incidents = nextIncidents;
        patch.incidents = inc.incidents;
        patch.total = inc.total;
        patch.isTruncated = inc.isTruncated;
        patch.mode = inc.mode;
        patch.error = inc.apiError;
        patch.lastUpdated = now;
      } else if (inc) {
        patch.error = inc.apiError ?? "Backend no disponible; se conservan los últimos datos.";
      }
      if (cam && cam.mode !== "demo-fallback") {
        deps.known.cameras = nextCameras;
        patch.cameras = cam.cameras;
        patch.camerasTotal = cam.total;
        patch.camerasTruncated = cam.isTruncated;
        patch.camerasMode = cam.mode;
        patch.camerasError = cam.apiError;
        patch.lastUpdated = now;
      } else if (cam) {
        patch.camerasError = cam.apiError ?? "Backend no disponible; se conservan los últimos datos.";
      }
    } else if (status.mode !== "live") {
      patch.statusError = status.error ?? "No se pudo contactar con la API; se conservan los últimos datos.";
    }

    if (!deps.isAlive()) return { completed: false, aborted: false, skipped: false };
    deps.onPatch(patch);
    return { completed: true, aborted: false, skipped: false };
  } finally {
    deps.release();
  }
}
