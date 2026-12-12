"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSourceStatus, type DataMode, type SourceStatus } from "./api";
import { loadAllCameras } from "./cameras";
import { loadAllIncidentsForMap } from "./incidents";
import { MAP_REFRESH_INTERVALS } from "./map-data";
import type { Camera, Incident } from "@/types/traffic";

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
  sourceStatus: SourceStatus[];
  statusError?: string;
}

export interface LiveMapState extends LiveMapSnapshot {
  /** ISO timestamp of the last successful data reload (any source). */
  lastUpdated: string | null;
  /** A reload cycle is currently running (prevents overlaps). */
  refreshing: boolean;
}

function successOf(sources: SourceStatus[], key: string): string | null {
  return sources.find((s) => s.sourceKey === key)?.lastSuccessAt ?? null;
}

/**
 * Keeps the SSR-loaded map data fresh from the browser.
 *
 * Strategy (compatible with the existing API, no new endpoints):
 * every `statusMs` the hook fetches `/status` (one cheap request) and only
 * reloads a source whose `lastSuccessAt` moved since the last load. This
 * yields ~90 s incident refresh and hourly camera refresh without
 * re-downloading the catalogues on every tick.
 *
 * Guarantees: never overlapping cycles, no updates after unmount, paused
 * while the tab is hidden (immediate refresh on return), last-good data
 * kept on network errors, selection-agnostic (callers re-match by id).
 */
export function useLiveMapData(initial: LiveMapSnapshot): LiveMapState & { refreshNow: () => void } {
  const [state, setState] = useState<LiveMapState>(() => ({
    ...initial,
    lastUpdated: new Date().toISOString(),
    refreshing: false,
  }));
  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const knownRef = useRef({
    incidents: successOf(initial.sourceStatus, "dgt_incidents_v37"),
    cameras: successOf(initial.sourceStatus, "dgt_cameras_v37"),
  });

  const tick = useCallback(async () => {
    if (!aliveRef.current || busyRef.current) return;
    if (typeof document !== "undefined" && document.hidden) return;
    busyRef.current = true;
    if (aliveRef.current) {
      setState((s) => ({ ...s, refreshing: true }));
    }
    try {
      const status = await getSourceStatus();
      if (!aliveRef.current) return;
      const nextInc = status.mode === "live" ? successOf(status.sources, "dgt_incidents_v37") : null;
      const nextCam = status.mode === "live" ? successOf(status.sources, "dgt_cameras_v37") : null;
      const wantIncidents = nextInc !== null && nextInc !== knownRef.current.incidents;
      const wantCameras = nextCam !== null && nextCam !== knownRef.current.cameras;

      let patch: Partial<LiveMapState> = { statusError: status.error };
      if (status.mode === "live") {
        patch = { ...patch, sourceStatus: status.sources };
      }
      if (wantIncidents || wantCameras) {
        const [inc, cam] = await Promise.all([
          wantIncidents ? loadAllIncidentsForMap() : Promise.resolve(null),
          wantCameras ? loadAllCameras() : Promise.resolve(null),
        ]);
        if (!aliveRef.current) return;
        const now = new Date().toISOString();
        if (inc && inc.mode !== "demo-fallback") {
          knownRef.current.incidents = nextInc;
          patch = { ...patch, incidents: inc.incidents, total: inc.total, isTruncated: inc.isTruncated, mode: inc.mode, error: inc.apiError, lastUpdated: now };
        } else if (inc) {
          patch = { ...patch, error: inc.apiError ?? "Backend no disponible; se conservan los últimos datos." };
        }
        if (cam && cam.mode !== "demo-fallback") {
          knownRef.current.cameras = nextCam;
          patch = { ...patch, cameras: cam.cameras, camerasTotal: cam.total, camerasTruncated: cam.isTruncated, camerasMode: cam.mode, camerasError: cam.apiError, lastUpdated: now };
        } else if (cam) {
          patch = { ...patch, camerasError: cam.apiError ?? "Backend no disponible; se conservan los últimos datos." };
        }
      } else if (status.mode !== "live" && aliveRef.current) {
        patch = { ...patch, statusError: status.error ?? "No se pudo contactar con la API; se conservan los últimos datos." };
      }
      if (aliveRef.current) {
        setState((s) => ({ ...s, ...patch, refreshing: false }));
      }
    } catch {
      if (aliveRef.current) {
        setState((s) => ({ ...s, refreshing: false, statusError: "Error de red; se conservan los últimos datos." }));
      }
    } finally {
      busyRef.current = false;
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
    };
  }, [tick]);

  return { ...state, refreshNow: () => void tick() };
}
