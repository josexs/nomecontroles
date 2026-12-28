import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Contacto" };

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 sm:px-6">
      <PageHeader eyebrow="Contacto" title="Contacto" description="El canal de contacto está pendiente de confirmación." />
      <article className="py-6 text-sm leading-relaxed text-text-secondary">
        <p>Jose debe confirmar una dirección de contacto antes de que se publique. No se muestra un correo o domicilio sin esa confirmación.</p>
      </article>
    </div>
  );
}
