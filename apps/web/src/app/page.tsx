import type { Metadata } from "next";
import { DashboardView } from "@/features/dashboard/dashboard-view";
import { loadIncidents, loadSourceStatus } from "@/lib/incidents";
import { loadCameras } from "@/lib/cameras";
import { loadAllSpeedControls } from "@/lib/speed-controls";

export const metadata: Metadata = {
  title: "Panel de tráfico en España",
  description:
    "Consulta un resumen visual de incidencias, cámaras, rutas y radares publicados oficialmente en España. Interfaz en fase de demostración, preparada para fuentes reales validadas.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Nomecontroles | Panel de tráfico en España",
    description:
      "Centro de control del tráfico en España. Incidencias, cámaras, rutas y Nome AI en una interfaz clara y rápida.",
    url: "/",
  },
};

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [
    incidentsData,
    statusData,
    speedControlsData,
    camerasData,
    activeIncidentsData,
    criticalData,
    moderateData,
    minorData,
    infoData,
    unknownData,
  ] = await Promise.all([
    loadIncidents({ limit: 50, offset: 0 }),
    loadSourceStatus(),
    loadAllSpeedControls(),
    loadCameras({ limit: 4, offset: 0 }),
    loadIncidents({ status: "active", limit: 1, offset: 0 }),
    loadIncidents({ severity: "critical", limit: 1, offset: 0 }),
    loadIncidents({ severity: "moderate", limit: 1, offset: 0 }),
    loadIncidents({ severity: "minor", limit: 1, offset: 0 }),
    loadIncidents({ severity: "info", limit: 1, offset: 0 }),
    loadIncidents({ severity: "unknown", limit: 1, offset: 0 }),
  ]);

  // Use API totals only when the corresponding count query succeeded in live mode.
  // A fallback/error on a totals query must not produce a misleading "real total".
  const liveTotals = incidentsData.mode === "live";
  const pickCount = (d: { mode: string; total: number }) => (liveTotals && d.mode === "live") ? d.total : null;
  const activeTotal = pickCount(activeIncidentsData);
  const severityTotals = {
    critical: pickCount(criticalData),
    moderate: pickCount(moderateData),
    minor: pickCount(minorData),
    info: (liveTotals && infoData.mode === "live" && unknownData.mode === "live")
      ? infoData.total + unknownData.total
      : null,
  };

  const incidentsLive = incidentsData.mode === "live";
  const camerasLive = camerasData.mode === "live";

  return (
    <DashboardView
      incidents={incidentsLive ? incidentsData.incidents : []}
      total={incidentsLive ? incidentsData.total : 0}
      activeTotal={activeTotal}
      severityTotals={severityTotals}
      mode={incidentsData.mode}
      sourceStatus={statusData.sources}
      error={incidentsData.apiError || statusData.apiError}
      isEmpty={!incidentsLive || incidentsData.isEmpty}
      controls={speedControlsData.controls}
      controlsTotal={speedControlsData.total}
      controlsMode={speedControlsData.mode}
      controlsError={speedControlsData.apiError}
      controlsPartial={speedControlsData.isPartial}
      cameras={camerasLive ? camerasData.cameras : []}
      camerasTotal={camerasLive ? camerasData.total : null}
      camerasMode={camerasData.mode}
      camerasError={camerasData.apiError}
    />
  );
}
