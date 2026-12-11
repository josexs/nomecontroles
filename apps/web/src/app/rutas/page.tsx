import type { Metadata } from "next";
import { RoutesView } from "@/features/routes/routes-view";

export const metadata: Metadata = {
  title: "Rutas y trayectos",
  description:
    "Consulta rutas y contexto de tráfico por trayecto. Interfaz preparada para conectar con el backend y fuentes validadas.",
  alternates: {
    canonical: "/rutas",
  },
  openGraph: {
    title: "Rutas y trayectos | Nomecontroles",
    description:
      "Planifica un trayecto y consulta incidencias relacionadas. Fase de demostración sin cálculo real de rutas.",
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
