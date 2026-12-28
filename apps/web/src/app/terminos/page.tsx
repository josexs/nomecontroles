import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Términos" };

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 sm:px-6">
      <PageHeader eyebrow="Información legal" title="Términos" description="Borrador informativo pendiente de revisión por Jose." />
      <article className="space-y-5 py-6 text-sm leading-relaxed text-text-secondary">
        <p>Nomecontroles presenta información de tráfico publicada por fuentes oficiales. Puede faltar, retrasarse o no reflejar la situación en carretera en ese momento.</p>
        <p>Consulta siempre la señalización y las instrucciones de las autoridades. Este borrador no define todavía condiciones legales, limitaciones ni jurisdicción; Jose debe revisarlo antes de publicar.</p>
      </article>
    </div>
  );
}
