import type { Metadata } from "next";
import { IncidentsListView } from "@/features/incidents/incidents-list-view";
import { loadIncidents, loadSourceStatusWarmup } from "@/lib/incidents";

export const metadata: Metadata = {
  title: "Incidencias de tráfico",
  description: "Listado de incidencias de tráfico en España con filtros por carretera, provincia, categoría, severidad y estado.",
  alternates: { canonical: "/incidencias" },
  openGraph: {
    type: "website",
    locale: "es_ES",
    siteName: "Nomecontroles",
    title: "Incidencias de tráfico | Nomecontroles",
    description: "Listado de incidencias de tráfico en España con filtros por carretera, provincia, categoría, severidad y estado.",
    url: "/incidencias",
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
    title: "Incidencias de tráfico | Nomecontroles",
    description: "Listado de incidencias de tráfico en España con filtros por carretera, provincia, categoría, severidad y estado.",
  },
};

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    road?: string;
    province?: string;
    category?: string;
    severity?: string;
    status?: string;
    lifecycle?: string;
    q?: string;
    limit?: string;
    offset?: string;
  }>;
};

export default async function IncidentsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const limit = Math.min(100, Math.max(1, Number(params.limit ?? "20") || 20));
  const offset = Math.max(0, Number(params.offset ?? "0") || 0);
  const lifecycle = params.lifecycle || "current";
  const query = {
    road: params.road || undefined,
    province: params.province || undefined,
    category: params.category || undefined,
    severity: params.severity || undefined,
    status: params.status || undefined,
    lifecycle,
    q: params.q || undefined,
    limit,
    offset,
  };

  // Warmup secuencial: despierta Render antes del fan-out (evita tormenta en cold start).
  const statusData = await loadSourceStatusWarmup();
  const data = await loadIncidents(query, { retryTransientTimeouts: statusData.mode === "live" });

  return (
    <IncidentsListView
      incidents={data.incidents}
      total={data.total}
      limit={data.limit}
      offset={data.offset}
      mode={data.mode}
      isEmpty={data.isEmpty}
      error={data.apiError}
      query={query}
      sourceStatus={statusData.sources}
    />
  );
}
