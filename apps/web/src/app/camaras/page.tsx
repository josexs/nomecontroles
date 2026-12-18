import type { Metadata } from "next";
import { CamerasView } from "@/features/cameras/cameras-view";
import { loadAllCameras } from "@/lib/cameras";
import { loadSourceStatus } from "@/lib/incidents";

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
    camara?: string;
    vista?: string;
  }>;
};

export default async function CamerasPage({ searchParams }: PageProps) {
  const params = await searchParams;

  const [data, statusData] = await Promise.all([loadAllCameras(), loadSourceStatus()]);

  return (
    <CamerasView
      query={params.q ?? ""}
      road={params.road ?? ""}
      province={params.province ?? ""}
      status={params.status ?? ""}
      selectedId={params.camara ?? ""}
      view={params.vista ?? "grid"}
      cameras={data.cameras}
      total={data.total}
      mode={data.mode}
      error={data.apiError || statusData.apiError}
      sourceStatus={statusData.sources}
    />
  );
}
