import type { Metadata } from "next";
import { SpeedControlsView } from "@/features/speed-controls/speed-controls-view";
import { loadAllSpeedControls } from "@/lib/speed-controls";
import { loadSourceStatus } from "@/lib/incidents";

export const metadata: Metadata = {
  title: "Radares y tramos de vigilancia",
  description:
    "Localizaciones de radares fijos y tramos de velocidad media publicados por la DGT. Busca por carretera, provincia o tipo.",
  alternates: {
    canonical: "/controles",
  },
  openGraph: {
    type: "website",
    locale: "es_ES",
    siteName: "Nomecontroles",
    title: "Radares y tramos de vigilancia | Nomecontroles",
    description:
      "Explora radares fijos y tramos de velocidad media publicados por la DGT por carretera, provincia y tipo.",
    url: "/controles",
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
    title: "Radares y tramos de vigilancia | Nomecontroles",
    description:
      "Explora radares fijos y tramos de velocidad media publicados por la DGT por carretera, provincia y tipo.",
  },
};

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    q?: string;
    carretera?: string;
    provincia?: string;
    tipo?: string;
    control?: string;
  }>;
};

export default async function ControlesPage({ searchParams }: PageProps) {
  const params = await searchParams;

  const [data, statusData] = await Promise.all([loadAllSpeedControls(), loadSourceStatus()]);

  const query = params.q ?? "";
  const road = params.carretera ?? "";
  const province = params.provincia ?? "";
  const kind = params.tipo ?? "";

  // The full catalogue (~740 records) is loaded once; road/province/kind
  // and text search filter client-side in the view (same pattern as /camaras).
  return (
    <SpeedControlsView
      query={query}
      road={road}
      province={province}
      kind={kind}
      selectedId={params.control ?? ""}
      controls={data.controls}
      total={data.total}
      mode={data.mode}
      error={data.apiError || statusData.apiError}
      partial={data.isPartial}
      sourceStatus={statusData.sources}
    />
  );
}
