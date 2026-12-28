import type { Metadata } from "next";
import { StatsView } from "@/features/stats/stats-view";
import { loadAllIncidentsForMap, loadSourceStatusWarmup } from "@/lib/incidents";
import { loadAllCameras } from "@/lib/cameras";
import { loadAllSpeedControls } from "@/lib/speed-controls";
import { SSR_PAGINATION_BUDGET_MS } from "@/lib/api";
import { computeTrafficStats, type StatsDatasetMeta } from "@/lib/stats";
import type { StatsMapPoint } from "@/features/stats/stats-map";

export const metadata: Metadata = {
  title: "Estadísticas del tráfico",
  description:
    "Estadísticas de incidencias, cámaras, radares fijos y tramos de velocidad media en las carreteras de España a partir de datos oficiales publicados por la DGT.",
  alternates: { canonical: "/estadisticas" },
  openGraph: {
    type: "website",
    locale: "es_ES",
    siteName: "Nomecontroles",
    title: "Estadísticas del tráfico | Nomecontroles",
    description:
      "Estadísticas de incidencias, cámaras, radares fijos y tramos de velocidad media en las carreteras de España a partir de datos oficiales publicados por la DGT.",
    url: "/estadisticas",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Nomecontroles — Información de tráfico en España",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og-image.png"],
    title: "Estadísticas del tráfico | Nomecontroles",
    description:
      "Estadísticas de incidencias, cámaras, radares fijos y tramos de velocidad media en las carreteras de España a partir de datos oficiales publicados por la DGT.",
  },
};

export const dynamic = "force-dynamic";

function metaFromIncidents(d: Awaited<ReturnType<typeof loadAllIncidentsForMap>>): StatsDatasetMeta {
  return {
    total: d.total,
    loaded: d.incidents.length,
    isComplete: d.mode === "live" && !d.isTruncated && !d.apiError,
    isPartial: d.mode === "demo-fallback" || d.isTruncated || Boolean(d.apiError && d.incidents.length > 0 && d.isTruncated),
    isTruncated: d.isTruncated,
    mode: d.mode,
    error: d.apiError,
  };
}

function metaFromCameras(d: Awaited<ReturnType<typeof loadAllCameras>>): StatsDatasetMeta {
  return {
    total: d.total,
    loaded: d.cameras.length,
    isComplete: d.mode === "live" && !d.isTruncated && !d.apiError,
    isPartial: d.mode === "demo-fallback" || d.isTruncated || Boolean(d.apiError && d.cameras.length > 0 && d.isTruncated),
    isTruncated: d.isTruncated,
    mode: d.mode,
    error: d.apiError,
  };
}

function metaFromControls(d: Awaited<ReturnType<typeof loadAllSpeedControls>>): StatsDatasetMeta {
  return {
    total: d.total,
    loaded: d.controls.length,
    isComplete: d.mode === "live" && !d.isTruncated && !d.isPartial && !d.apiError,
    isPartial: d.mode === "demo-fallback" || d.isTruncated || d.isPartial,
    isTruncated: d.isTruncated,
    mode: d.mode,
    error: d.apiError,
  };
}

function pointFromGeometry(geometry: { type?: string; coordinates?: unknown } | null | undefined): { lng: number; lat: number } | null {
  if (!geometry || !geometry.type || !geometry.coordinates) return null;
  if (geometry.type === "Point" && Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2) {
    const [lng, lat] = geometry.coordinates as unknown[];
    if (typeof lng === "number" && typeof lat === "number" && isFinite(lng) && isFinite(lat)) return { lng, lat };
  }
  if (geometry.type === "LineString" && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0) {
    const first = geometry.coordinates[0] as unknown;
    if (Array.isArray(first) && first.length >= 2 && typeof first[0] === "number" && typeof first[1] === "number") {
      return { lng: first[0] as number, lat: first[1] as number };
    }
  }
  return null;
}

export default async function EstadisticasPage() {
  // Warmup secuencial: despierta Render antes del fan-out (evita tormenta en cold start).
  const statusData = await loadSourceStatusWarmup();
  const retry = statusData.mode === "live";
  const [incidentsData, camerasData, controlsData] = await Promise.all([
    loadAllIncidentsForMap(1500, undefined, { retryTransientTimeouts: retry, budgetMs: SSR_PAGINATION_BUDGET_MS }),
    loadAllCameras(2000, undefined, { retryTransientTimeouts: retry, budgetMs: SSR_PAGINATION_BUDGET_MS }),
    loadAllSpeedControls(2000, undefined, { retryTransientTimeouts: retry, budgetMs: SSR_PAGINATION_BUDGET_MS }),
  ]);

  const stats = computeTrafficStats({
    incidents: incidentsData.incidents,
    incidentsMeta: metaFromIncidents(incidentsData),
    cameras: camerasData.cameras,
    camerasMeta: metaFromCameras(camerasData),
    controls: controlsData.controls,
    controlsMeta: metaFromControls(controlsData),
  });

  const mapPoints: StatsMapPoint[] = [];
  for (const c of camerasData.cameras) {
    const p = pointFromGeometry(c.geometry);
    if (p) mapPoints.push({ id: c.id, kind: "cameras", lng: p.lng, lat: p.lat, label: c.name || c.road || "Cámara", province: c.province, road: c.road });
  }
  for (const c of controlsData.controls) {
    const p = pointFromGeometry(c.geometry);
    if (!p) continue;
    mapPoints.push({
      id: c.id,
      kind: c.kind === "section" ? "radar_section" : "radar_fixed",
      lng: p.lng,
      lat: p.lat,
      label: c.name || c.road || (c.kind === "section" ? "Tramo de velocidad media" : "Radar fijo"),
      province: c.province,
      road: c.road,
    });
  }
  for (const i of incidentsData.incidents) {
    const p = pointFromGeometry(i.geometry);
    if (p) mapPoints.push({ id: i.id, kind: "incidents", lng: p.lng, lat: p.lat, label: i.road || i.title || "Incidencia", province: i.province, road: i.road });
  }

  const waking = [incidentsData, camerasData, controlsData, statusData].some(
    (r) => r.mode === "demo-fallback" && ((r as { transient?: boolean }).transient === true || (r as { timedOut?: boolean }).timedOut === true),
  );

  return (
    <StatsView
      stats={stats}
      generatedAt={new Date().toISOString()}
      sourceStatus={statusData.sources}
      sourceStatusError={statusData.apiError}
      mapPoints={mapPoints}
      waking={waking}
    />
  );
}
