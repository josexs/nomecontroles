import type { Metadata } from "next";
import { BuscarView } from "@/features/search/buscar-view";

export const metadata: Metadata = {
  title: "Búsqueda",
  description:
    "Busca incidencias de tráfico, cámaras DGT y controles de velocidad publicados por carretera, provincia, localidad o título.",
  alternates: {
    canonical: "/buscar",
  },
  openGraph: {
    type: "website",
    locale: "es_ES",
    siteName: "Nomecontroles",
    title: "Búsqueda | Nomecontroles",
    description:
      "Localiza incidencias, cámaras y radares y tramos de velocidad publicados con resultados agrupados y acceso a detalle y mapa.",
    url: "/buscar",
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
    title: "Búsqueda | Nomecontroles",
    description:
      "Localiza incidencias, cámaras y radares y tramos de velocidad publicados con resultados agrupados y acceso a detalle y mapa.",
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
