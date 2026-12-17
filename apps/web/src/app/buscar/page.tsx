import type { Metadata } from "next";
import { BuscarView } from "@/features/search/buscar-view";

export const metadata: Metadata = {
  title: "Búsqueda global",
  description:
    "Busca incidencias de tráfico, cámaras DGT y controles de velocidad publicados por texto: carretera, provincia, localidad o título.",
  alternates: {
    canonical: "/buscar",
  },
  openGraph: {
    title: "Búsqueda global | Nomecontroles",
    description:
      "Localiza incidencias, cámaras y radares/tramos de velocidad publicados con resultados agrupados y acceso a detalle y mapa.",
    url: "/buscar",
  },
};

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    q?: string;
  }>;
};

export default async function BuscarPage({ searchParams }: PageProps) {
  const params = await searchParams;
  return <BuscarView initialQuery={params.q ?? ""} />;
}
