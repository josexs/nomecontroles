import type { Metadata } from "next";
import { CamerasView } from "@/features/cameras/cameras-view";

export const metadata: Metadata = {
  title: "Cámaras de tráfico",
  description:
    "Catálogo de cámaras de tráfico en España. Busca por carretera, provincia o disponibilidad. Fase de demostración sin imágenes reales.",
  alternates: {
    canonical: "/camaras",
  },
  openGraph: {
    title: "Cámaras de tráfico | Nomecontroles",
    description:
      "Explora cámaras de tráfico por carretera y provincia. Interfaz preparada para fuentes oficiales validadas.",
    url: "/camaras",
  },
};

type PageProps = {
  searchParams: Promise<{
    q?: string;
    road?: string;
    status?: string;
    camara?: string;
    vista?: string;
  }>;
};

export default async function CamerasPage({ searchParams }: PageProps) {
  const params = await searchParams;
  return (
    <CamerasView
      query={params.q ?? ""}
      road={params.road ?? ""}
      status={params.status ?? ""}
      selectedId={params.camara ?? ""}
      view={params.vista ?? "grid"}
    />
  );
}
