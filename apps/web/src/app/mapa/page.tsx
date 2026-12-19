import type { Metadata } from "next";
import { MapPageClient } from "./map-page-client";
import { loadAllCameras } from "@/lib/cameras";
import { loadAllSpeedControls } from "@/lib/speed-controls";
import { SSR_PAGINATION_BUDGET_MS } from "@/lib/api";
import { loadAllIncidentsForMap, loadSourceStatusWarmup } from "@/lib/incidents";

export const metadata: Metadata = {
  title: "Mapa de tráfico",
  description:
    "Mapa interactivo del tráfico en España con capas de incidencias, cámaras y radares y tramos de vigilancia de velocidad.",
  alternates: {
    canonical: "/mapa",
  },
  openGraph: {
    type: "website",
    locale: "es_ES",
    siteName: "Nomecontroles",
    title: "Mapa de tráfico | Nomecontroles",
    description:
      "Visualiza incidencias, cámaras y radares y tramos de vigilancia de velocidad publicados sobre un mapa interactivo.",
    url: "/mapa",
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
    title: "Mapa de tráfico | Nomecontroles",
    description:
      "Visualiza incidencias, cámaras y radares y tramos de vigilancia de velocidad publicados sobre un mapa interactivo.",
  },
};

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    capa?: string;
    centrar?: string;
  }>;
};

export default async function MapaPage({ searchParams }: PageProps) {
  const params = await searchParams;
  // Warmup secuencial: despierta Render antes del fan-out (evita tormenta en cold start).
  const statusData = await loadSourceStatusWarmup();
  const retry = statusData.mode === "live";
  const [incidentsData, camerasData, speedControlsData] = await Promise.all([
    loadAllIncidentsForMap(1500, undefined, { retryTransientTimeouts: retry, budgetMs: SSR_PAGINATION_BUDGET_MS }),
    loadAllCameras(2000, undefined, { retryTransientTimeouts: retry, budgetMs: SSR_PAGINATION_BUDGET_MS }),
    loadAllSpeedControls(2000, undefined, { retryTransientTimeouts: retry, budgetMs: SSR_PAGINATION_BUDGET_MS }),
  ]);
  return (
    <MapPageClient
      initialLayer={params.capa ?? ""}
      focusId={params.centrar ?? ""}
      incidents={incidentsData.incidents}
      total={incidentsData.total}
      isTruncated={incidentsData.isTruncated}
      mode={incidentsData.mode}
      error={incidentsData.apiError}
      cameras={camerasData.cameras}
      camerasTotal={camerasData.total}
      camerasTruncated={camerasData.isTruncated}
      camerasMode={camerasData.mode}
      camerasError={camerasData.apiError}
      speedControls={speedControlsData.controls}
      speedControlsTotal={speedControlsData.total}
      speedControlsTruncated={speedControlsData.isTruncated}
      speedControlsMode={speedControlsData.mode}
      speedControlsError={speedControlsData.apiError}
      sourceStatus={statusData.sources}
    />
  );
}
