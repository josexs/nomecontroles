import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Contacto" };

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 sm:px-6">
      <PageHeader eyebrow="Contacto" title="Contacto" description="Canal público para incidencias y sugerencias del proyecto." />
      <article className="space-y-5 py-6 text-sm leading-relaxed text-text-secondary">
        <p>Puedes contactar con el proyecto a través de su repositorio público en GitHub: <a className="text-information hover:text-information/80" href="https://github.com/josexs/nomecontroles" target="_blank" rel="noreferrer noopener">github.com/josexs/nomecontroles</a>.</p>
        <p>Usa ese canal para informar de errores, proponer mejoras o consultar el estado del desarrollo. No incluyas datos personales sensibles en las incidencias públicas.</p>
      </article>
    </div>
  );
}
