import type { Metadata } from "next";
import { SpeedControlsView } from "@/features/speed-controls/speed-controls-view";
import { loadAllSpeedControls, loadSpeedControlStatus } from "@/lib/speed-controls";

export const metadata: Metadata = {
  title: "Controles de velocidad publicados",
  description:
    "Catálogo de ubicaciones de control de velocidad publicadas oficialmente por la DGT: cabinas fijas y tramos de velocidad media. Busca por carretera, provincia o tipo.",
  alternates: {
    canonical: "/controles",
  },
  openGraph: {
    title: "Controles de velocidad | Nomecontroles",
    description:
      "Explora las ubicaciones de control de velocidad publicadas por la DGT por carretera, provincia y tipo.",
    url: "/controles",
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

  const [data, statusData] = await Promise.all([loadAllSpeedControls(), loadSpeedControlStatus()]);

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
