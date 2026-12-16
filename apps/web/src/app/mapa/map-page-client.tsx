"use client";

import dynamic from "next/dynamic";
import type { Camera, Incident, SpeedControl } from "@/types/traffic";
import type { DataMode, SourceStatus } from "@/lib/api";

const MapView = dynamic(() => import("@/features/map/map-view").then((m) => m.MapView), {
  ssr: false,
  loading: () => (
    <div className="mx-auto max-w-[1800px] px-4 py-5 sm:px-6 sm:py-6">
      <div className="rounded-xl border border-border bg-surface p-8 text-center text-sm text-text-secondary">
        Cargando mapa...
      </div>
    </div>
  ),
});

export function MapPageClient({
  initialLayer,
  focusId,
  incidents,
  total,
  isTruncated,
  mode,
  error,
  cameras,
  camerasTotal,
  camerasTruncated,
  camerasMode,
  camerasError,
  speedControls,
  speedControlsTotal,
  speedControlsTruncated,
  speedControlsMode,
  speedControlsError,
  sourceStatus,
}: {
  initialLayer: string;
  focusId: string;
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
  speedControls: SpeedControl[];
  speedControlsTotal: number;
  speedControlsTruncated: boolean;
  speedControlsMode: DataMode;
  speedControlsError?: string;
  sourceStatus: SourceStatus[];
}) {
  return <MapView initialLayer={initialLayer} focusId={focusId} incidents={incidents} total={total} isTruncated={isTruncated} mode={mode} error={error} cameras={cameras} camerasTotal={camerasTotal} camerasTruncated={camerasTruncated} camerasMode={camerasMode} camerasError={camerasError} speedControls={speedControls} speedControlsTotal={speedControlsTotal} speedControlsTruncated={speedControlsTruncated} speedControlsMode={speedControlsMode} speedControlsError={speedControlsError} sourceStatus={sourceStatus} />;
}
