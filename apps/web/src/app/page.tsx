import type { Metadata } from "next";
import { DashboardView } from "@/features/dashboard/dashboard-view";
import { loadIncidents, loadSourceStatus } from "@/lib/incidents";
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
  const [incidentsData, statusData, speedControlsData] = await Promise.all([
    loadIncidents({ limit: 50, offset: 0 }),
    loadSourceStatus(),
    loadAllSpeedControls(),
  ]);

  return (
    <DashboardView
      incidents={incidentsData.incidents}
      total={incidentsData.total}
      mode={incidentsData.mode}
      sourceStatus={statusData.sources}
      error={incidentsData.apiError || statusData.apiError}
      isEmpty={incidentsData.isEmpty}
      controls={speedControlsData.controls}
      controlsTotal={speedControlsData.total}
      controlsMode={speedControlsData.mode}
      controlsError={speedControlsData.apiError}
      controlsPartial={speedControlsData.isPartial}
    />
  );
}
