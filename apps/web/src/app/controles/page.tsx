import type { Metadata } from "next";
import { SpeedControlsView } from "@/features/speed-controls/speed-controls-view";
import { loadAllSpeedControls } from "@/lib/speed-controls";
import { SSR_PAGINATION_BUDGET_MS } from "@/lib/api";
import { loadSourceStatusWarmup } from "@/lib/incidents";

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
    mostrar?: string;
  }>;
};

export default async function ControlesPage({ searchParams }: PageProps) {
  const params = await searchParams;

  // Warmup secuencial: despierta Render antes del fan-out (evita tormenta en cold start).
  const statusData = await loadSourceStatusWarmup();
  const data = await loadAllSpeedControls(2000, undefined, { retryTransientTimeouts: statusData.mode === "live", budgetMs: SSR_PAGINATION_BUDGET_MS });

  const query = params.q ?? "";
  const road = params.carretera ?? "";
  const province = params.provincia ?? "";
  const kind = params.tipo ?? "";
  const requestedVisible = Number.parseInt(params.mostrar ?? "", 10);
  const visibleLimit = Number.isFinite(requestedVisible) ? Math.min(2000, Math.max(100, requestedVisible)) : 100;

  // The full catalogue (~740 records) is loaded once; road/province/kind
  // and text search filter client-side in the view (same pattern as /camaras).
  return (
    <SpeedControlsView
      query={query}
      road={road}
      province={province}
      kind={kind}
      selectedId={params.control ?? ""}
      visibleLimit={visibleLimit}
      controls={data.controls}
      total={data.total}
      loadedCount={data.controls.length}
      possibleDuplicateRecords={data.possibleDuplicates?.records ?? 0}
      mode={data.mode}
      error={data.apiError || statusData.apiError}
      partial={data.isPartial}
      sourceStatus={statusData.sources}
    />
  );
}
