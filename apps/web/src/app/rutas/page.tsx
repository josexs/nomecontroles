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
    type: "website",
    locale: "es_ES",
    siteName: "Nomecontroles",
    title: "Rutas y trayectos | Nomecontroles",
    description:
      "Planifica un trayecto por carretera y consulta incidencias, cámaras y controles oficiales próximos al trazado.",
    url: "/rutas",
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
    title: "Rutas y trayectos | Nomecontroles",
    description:
      "Planifica un trayecto por carretera y consulta incidencias, cámaras y controles oficiales próximos al trazado.",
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
