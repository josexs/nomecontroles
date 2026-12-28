import type { Metadata } from "next";
import { CamerasView } from "@/features/cameras/cameras-view";
import { loadAllCameras, loadCameras } from "@/lib/cameras";
import { SSR_PAGINATION_BUDGET_MS } from "@/lib/api";
import { loadSourceStatusWarmup } from "@/lib/incidents";

export const metadata: Metadata = {
  title: "Cámaras de tráfico",
  description:
    "Catálogo de cámaras de tráfico en España con metadatos publicados por la DGT. Busca por carretera, provincia o estado.",
  alternates: {
    canonical: "/camaras",
  },
  openGraph: {
    type: "website",
    locale: "es_ES",
    siteName: "Nomecontroles",
    title: "Cámaras de tráfico | Nomecontroles",
    description:
      "Explora cámaras de tráfico en España por carretera y provincia a partir de datos publicados por la DGT.",
    url: "/camaras",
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
    title: "Cámaras de tráfico | Nomecontroles",
    description:
      "Explora cámaras de tráfico en España por carretera y provincia a partir de datos publicados por la DGT.",
  },
};

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    q?: string;
    road?: string;
    province?: string;
    status?: string;
    zona?: string;
    favoritas?: string;
    camara?: string;
    vista?: string;
  }>;
};

export default async function CamerasPage({ searchParams }: PageProps) {
  const params = await searchParams;

  // Warmup secuencial: despierta Render antes del fan-out (evita tormenta en cold start).
  const statusData = await loadSourceStatusWarmup();
  const favoritesOnly = params.favoritas === "1";
  const data = favoritesOnly
    ? await loadCameras({ limit: 1, offset: 0 }, { retryTransientTimeouts: statusData.mode === "live" })
    : await loadAllCameras(2000, undefined, { retryTransientTimeouts: statusData.mode === "live", budgetMs: SSR_PAGINATION_BUDGET_MS });

  return (
    <CamerasView
      query={params.q ?? ""}
      road={params.road ?? ""}
      province={params.province ?? ""}
      status={params.status ?? ""}
      zone={params.zona ?? ""}
      favoritesOnly={favoritesOnly}
      selectedId={params.camara ?? ""}
      view={params.vista ?? "grid"}
      cameras={data.cameras}
      total={data.total}
      loadedCount={data.cameras.length}
      possibleDuplicateRecords={data.possibleDuplicates?.records ?? 0}
      mode={data.mode}
      error={data.apiError || statusData.apiError}
      sourceStatus={statusData.sources}
    />
  );
}
