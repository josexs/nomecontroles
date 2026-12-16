import type { Metadata } from "next";
import { RoutesView } from "@/features/routes/routes-view";

export const metadata: Metadata = {
  title: "Rutas y trayectos",
  description:
    "Calcula rutas por carretera entre localidades y consulta incidencias, cámaras y controles oficiales próximos al trazado.",
  alternates: {
    canonical: "/rutas",
  },
  openGraph: {
    title: "Rutas y trayectos | Nomecontroles",
    description:
      "Planifica un trayecto con trazado real y contexto de tráfico oficial: incidencias, cámaras y controles próximos.",
    url: "/rutas",
  },
};

type PageProps = {
  searchParams: Promise<{
    origen?: string;
    destino?: string;
  }>;
};

export default async function RutasPage({ searchParams }: PageProps) {
  const params = await searchParams;
  return <RoutesView origin={params.origen ?? ""} destination={params.destino ?? ""} />;
}
