import type { Metadata } from "next";
import { MapPageClient } from "./map-page-client";
import { loadIncidents, loadSourceStatus } from "@/lib/incidents";

export const metadata: Metadata = {
  title: "Mapa de tráfico",
  description:
    "Mapa interactivo del tráfico en España con capas de incidencias, cámaras y radares. Integración técnica preparada con MapLibre GL JS.",
  alternates: {
    canonical: "/mapa",
  },
  openGraph: {
    title: "Mapa de tráfico | Nomecontroles",
    description:
      "Visualiza incidencias, cámaras y radares sobre un mapa interactivo. Fase de demostración con MapLibre GL JS.",
    url: "/mapa",
  },
};

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    capa?: string;
  }>;
};

export default async function MapaPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const [incidentsData, statusData] = await Promise.all([
    loadIncidents({ limit: 100, offset: 0 }),
    loadSourceStatus(),
  ]);
  return (
    <MapPageClient
      initialLayer={params.capa ?? ""}
      incidents={incidentsData.incidents}
      mode={incidentsData.mode}
      error={incidentsData.apiError}
      sourceStatus={statusData.sources}
    />
  );
}
