import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Privacidad" };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 sm:px-6">
      <PageHeader eyebrow="Información legal" title="Privacidad" description="Borrador informativo pendiente de revisión por Jose." />
      <article className="space-y-5 py-6 text-sm leading-relaxed text-text-secondary">
        <p>Nomecontroles no requiere una cuenta. Las cámaras favoritas se guardan en el almacenamiento local de tu navegador.</p>
        <p>La búsqueda de localidades y el cálculo de rutas consultan proveedores externos. Este borrador no detalla todavía los registros técnicos, las cookies ni los plazos de conservación; Jose debe revisarlos y completarlos antes de publicar.</p>
      </article>
    </div>
  );
}
