import type { Metadata } from "next";
import { DashboardView } from "@/features/dashboard/dashboard-view";
import { loadIncidents, loadSourceStatusWarmup } from "@/lib/incidents";
import { loadCameras } from "@/lib/cameras";
import { loadAllSpeedControls } from "@/lib/speed-controls";
import { SSR_PAGINATION_BUDGET_MS } from "@/lib/api";

export const metadata: Metadata = {
  title: {
    absolute: "Panel de tráfico en España | Nomecontroles",
  },
  description:
    "Consulta un resumen visual de incidencias, cámaras, rutas y radares y tramos de vigilancia publicados oficialmente en España.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "es_ES",
    siteName: "Nomecontroles",
    title: "Panel de tráfico en España | Nomecontroles",
    description:
      "Consulta un resumen visual de incidencias, cámaras, rutas y radares y tramos de vigilancia publicados oficialmente en España.",
    url: "/",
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
    title: "Panel de tráfico en España | Nomecontroles",
    description:
      "Consulta un resumen visual de incidencias, cámaras, rutas y radares y tramos de vigilancia publicados oficialmente en España.",
  },
};

export const dynamic = "force-dynamic";

export default async function HomePage() {
  // Warmup secuencial: despierta Render antes del fan-out (evita tormenta en cold start).
  const statusData = await loadSourceStatusWarmup();
  const retry = statusData.mode === "live";

  const [incidentsData, speedControlsData, camerasData] = await Promise.all([
    loadIncidents({ lifecycle: "current", limit: 50, offset: 0 }, { retryTransientTimeouts: retry }),
    loadAllSpeedControls(2000, undefined, { retryTransientTimeouts: retry, budgetMs: SSR_PAGINATION_BUDGET_MS }),
    loadCameras({ limit: 4, offset: 0 }, { retryTransientTimeouts: retry }),
  ]);

  // Use API totals only when the corresponding count query succeeded in live mode.
  // A fallback/error on a totals query must not produce a misleading "real total".
  const liveTotals = incidentsData.mode === "live";
  const activeTotal = liveTotals ? incidentsData.total : null;

  // Avoid 5 extra severity queries when the loaded page already contains the full active set.
  const incidentsComplete = liveTotals && incidentsData.incidents.length >= incidentsData.total;
  let severityTotals = { critical: null as number | null, moderate: null as number | null, minor: null as number | null, info: null as number | null, unknown: null as number | null };
  if (incidentsComplete) {
    const counts = { critical: 0, moderate: 0, minor: 0, info: 0, unknown: 0 };
    for (const inc of incidentsData.incidents) {
      const sev = inc.severity;
      if (sev === "critical") counts.critical += 1;
      else if (sev === "moderate") counts.moderate += 1;
      else if (sev === "minor") counts.minor += 1;
      else if (sev === "info") counts.info += 1;
      else counts.unknown += 1;
    }
    severityTotals = counts;
  } else if (incidentsData.mode === "live") {
    // Principal carga live pero incompleta: recuperar totales por severidad con política de warmup.
    const severityOpts = { retryTransientTimeouts: retry };
    const [criticalData, moderateData, minorData, infoData, unknownData] = await Promise.all([
      loadIncidents({ lifecycle: "current", severity: "critical", limit: 1, offset: 0 }, severityOpts),
      loadIncidents({ lifecycle: "current", severity: "moderate", limit: 1, offset: 0 }, severityOpts),
      loadIncidents({ lifecycle: "current", severity: "minor", limit: 1, offset: 0 }, severityOpts),
      loadIncidents({ lifecycle: "current", severity: "info", limit: 1, offset: 0 }, severityOpts),
      loadIncidents({ lifecycle: "current", severity: "unknown", limit: 1, offset: 0 }, severityOpts),
    ]);
    const pickCount = (d: { mode: string; total: number }) => (d.mode === "live" ? d.total : null);
    severityTotals = {
      critical: pickCount(criticalData),
      moderate: pickCount(moderateData),
      minor: pickCount(minorData),
      info: pickCount(infoData),
      unknown: pickCount(unknownData),
    };
  }
  // Si la carga principal es demo-fallback, no lanzar 5 consultas extra: totales quedan null.

  const incidentsLive = incidentsData.mode === "live";
  const camerasLive = camerasData.mode === "live";
  const controlsLive = speedControlsData.mode === "live";

  const waking = [incidentsData, statusData, speedControlsData, camerasData].some(
    (r) => r.mode === "demo-fallback" && (((r as { transient?: boolean }).transient === true) || ((r as { timedOut?: boolean }).timedOut === true)),
  );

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
      controls={controlsLive ? speedControlsData.controls : []}
      controlsTotal={controlsLive ? speedControlsData.total : 0}
      controlsMode={speedControlsData.mode}
      controlsError={speedControlsData.apiError}
      controlsPartial={speedControlsData.isPartial}
      cameras={camerasLive ? camerasData.cameras : []}
      camerasTotal={camerasLive ? camerasData.total : null}
      camerasMode={camerasData.mode}
      camerasError={camerasData.apiError}
      waking={waking}
    />
  );
}
