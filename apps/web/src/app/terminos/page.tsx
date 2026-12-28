import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Términos" };

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 sm:px-6">
      <PageHeader eyebrow="Información legal" title="Términos de uso" description="Alcance y límites de la información mostrada." />
      <article className="space-y-5 py-6 text-sm leading-relaxed text-text-secondary">
        <p>Nomecontroles ofrece información orientativa de tráfico en España a partir de datos publicados por fuentes oficiales DGT/NAP y de proveedores externos de geocodificación y rutas.</p>
        <p>La información puede faltar, llegar con retraso, contener errores de la fuente o no reflejar la situación actual de la vía. La cobertura depende de cada fuente; en particular, Cataluña y País Vasco pueden quedar fuera de algunos datos.</p>
        <p>Esta información no sustituye la señalización viaria, los límites señalizados, las instrucciones de las autoridades ni la valoración del conductor. Comprueba siempre las condiciones reales antes y durante la circulación.</p>
        <p>El servicio se ofrece sin garantía de disponibilidad continua. Las fuentes o proveedores externos pueden cambiar, interrumpirse o retrasarse, y algunas funciones pueden dejar de estar disponibles temporalmente.</p>
      </article>
    </div>
  );
}
