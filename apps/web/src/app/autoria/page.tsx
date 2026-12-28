import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Autoría" };

export default function AuthorshipPage() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 sm:px-6">
      <PageHeader eyebrow="Proyecto" title="Autoría" description="Información de autoría pendiente de confirmación por Jose." />
      <article className="space-y-5 py-6 text-sm leading-relaxed text-text-secondary">
        <p>Nomecontroles es una aplicación de información de tráfico en España. La atribución individual y los créditos definitivos se completarán tras la revisión de Jose.</p>
        <p>Los datos de tráfico proceden de fuentes oficiales publicadas; el mapa muestra la atribución cartográfica correspondiente.</p>
      </article>
    </div>
  );
}
