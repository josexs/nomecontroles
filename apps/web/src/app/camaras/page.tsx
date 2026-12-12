import type { Metadata } from "next";
import { CamerasView } from "@/features/cameras/cameras-view";
import { loadAllCameras, loadCameraStatus } from "@/lib/cameras";

export const metadata: Metadata = {
  title: "Cámaras de tráfico",
  description:
    "Catálogo de cámaras de tráfico en España con metadatos normalizados desde DGT (sin imágenes). Busca por carretera, provincia o estado.",
  alternates: {
    canonical: "/camaras",
  },
  openGraph: {
    title: "Cámaras de tráfico | Nomecontroles",
    description:
      "Explora cámaras de tráfico por carretera y provincia. Metadatos reales DGT cuando el backend está disponible; imágenes desactivadas.",
    url: "/camaras",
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

  const [data, statusData] = await Promise.all([loadAllCameras(), loadCameraStatus()]);

  return (
    <CamerasView
      query={params.q ?? ""}
      road={params.road ?? ""}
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
