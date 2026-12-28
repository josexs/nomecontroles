"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSourceStatus, type DataMode, type SourceStatus } from "./api";
import { loadAllCameras } from "./cameras";
import { loadAllIncidentsForMap } from "./incidents";
import { MAP_REFRESH_INTERVALS, lastSuccessOf, latestSourceSuccessAt, runRefreshCycle, INCIDENTS_SOURCE_KEY, CAMERAS_SOURCE_KEY } from "./live-refresh";
import type { Camera, Incident, SpeedControl } from "@/types/traffic";

export interface LiveMapSnapshot {
  incidents: Incident[];
  total: number;
  isTruncated: boolean;
  mode: DataMode;
  error?: string;
  cameras: Camera[];
  camerasTotal: number;
  camerasTruncated: boolean;
  camerasMode: DataMode;
  camerasError?: string;
  /** Published speed controls (static catalogue: loaded once, no live refresh). */
  speedControls: SpeedControl[];
  speedControlsTotal: number;
  speedControlsTruncated: boolean;
  speedControlsMode: DataMode;
  speedControlsError?: string;
  sourceStatus: SourceStatus[];
  statusError?: string;
}

export interface LiveMapState extends LiveMapSnapshot {
  /** ISO timestamp of the last successful data reload (any source). */
  lastUpdated: string | null;
  /** A reload cycle is currently running (prevents overlaps). */
  refreshing: boolean;
}

/**
 * Keeps the SSR-loaded map data fresh from the browser.
 *
 * Delegates each tick to `runRefreshCycle` (single `/status` request, then
 * per-source reload only when `lastSuccessAt` moved). The hook only owns
 * React state, the overlap guard, the interval, the visibility listener and
 * the per-tick AbortController — all decision logic is unit-tested in
 * `live-refresh.ts`. Unmount aborts the in-flight cycle; late results are
 * never applied and never reported as an outage.
 */
export function useLiveMapData(initial: LiveMapSnapshot): LiveMapState & { refreshNow: () => void } {
  const [state, setState] = useState<LiveMapState>(() => ({
    ...initial,
    lastUpdated: latestSourceSuccessAt(initial.sourceStatus, [INCIDENTS_SOURCE_KEY, CAMERAS_SOURCE_KEY, "dgt_radars_v1"]),
    refreshing: false,
  }));
  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const ctrlRef = useRef<AbortController | null>(null);
  const knownRef = useRef({
    incidents: lastSuccessOf(initial.sourceStatus, INCIDENTS_SOURCE_KEY),
    cameras: lastSuccessOf(initial.sourceStatus, CAMERAS_SOURCE_KEY),
  });

  const tick = useCallback(async () => {
    if (!aliveRef.current || busyRef.current) return;
    if (typeof document !== "undefined" && document.hidden) return;
    busyRef.current = true;
    if (aliveRef.current) {
      setState((s) => ({ ...s, refreshing: true }));
    }
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    try {
      await runRefreshCycle({
        signal: ctrl.signal,
        isAlive: () => aliveRef.current,
        tryAcquire: () => true,
        release: () => {
          busyRef.current = false;
        },
        known: knownRef.current,
        getStatus: (signal) => getSourceStatus(signal),
        loadIncidents: (signal) => loadAllIncidentsForMap(5000, signal),
        loadCameras: (signal) => loadAllCameras(2000, signal),
        onPatch: (patch) => {
          if (aliveRef.current) setState((s) => ({ ...s, ...patch, refreshing: false }));
        },
      });
    } catch {
      if (aliveRef.current) {
        setState((s) => ({ ...s, refreshing: false, statusError: "Error de red; se conservan los últimos datos." }));
      }
    } finally {
      busyRef.current = false;
      if (ctrlRef.current === ctrl) ctrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    const id = setInterval(() => void tick(), MAP_REFRESH_INTERVALS.statusMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      aliveRef.current = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      ctrlRef.current?.abort();
      ctrlRef.current = null;
    };
  }, [tick]);

  return { ...state, refreshNow: () => void tick() };
}
