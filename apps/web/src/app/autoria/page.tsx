import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Autoría" };

export default function AuthorshipPage() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 sm:px-6">
      <PageHeader eyebrow="Proyecto" title="Autoría" description="Información sobre el proyecto y sus fuentes." />
      <article className="space-y-5 py-6 text-sm leading-relaxed text-text-secondary">
        <p>Jose M. Gomez es el autor del proyecto Nomecontroles, una aplicación de información de tráfico en España.</p>
        <p>Los datos de tráfico proceden de fuentes oficiales DGT/NAP. La búsqueda de localidades usa Photon (Komoot), el cálculo de rutas usa OSRM y el mapa conserva la atribución cartográfica correspondiente a sus proveedores.</p>
        <p>El código y la documentación del proyecto están disponibles en <a className="text-information hover:text-information/80" href="https://github.com/josexs/nomecontroles" target="_blank" rel="noreferrer noopener">github.com/josexs/nomecontroles</a>.</p>
      </article>
    </div>
  );
}
