import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Privacidad" };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-12 sm:px-6">
      <PageHeader eyebrow="Información legal" title="Privacidad" description="Qué datos utiliza Nomecontroles y dónde se guardan." />
      <article className="space-y-5 py-6 text-sm leading-relaxed text-text-secondary">
        <p>Nomecontroles no requiere cuenta de usuario ni registro. Las cámaras favoritas se guardan únicamente en el almacenamiento local de tu navegador; esa preferencia no se envía a una cuenta ni a un perfil de usuario.</p>
        <p>Cuando buscas una localidad, el texto de la consulta se envía al servicio de geocodificación Photon (Komoot) a través de la propia aplicación. Cuando calculas una ruta, las coordenadas de origen y destino se envían al backend de Nomecontroles, que consulta el servidor público OSRM (router.project-osrm.org). Estos proveedores pueden aplicar sus propias políticas técnicas y de privacidad.</p>
        <p>Las incidencias, cámaras y controles proceden de fuentes oficiales DGT/NAP. Las imágenes de cámaras se cargan directamente desde los servidores de la fuente cuando tu navegador las solicita; Nomecontroles no almacena esas imágenes.</p>
        <p>La aplicación no usa el almacenamiento local para analítica ni publicidad. Como ocurre al servir cualquier web, la plataforma de alojamiento y los proveedores externos pueden tratar datos técnicos imprescindibles de la conexión, como dirección IP, fecha o cabeceras del navegador, conforme a sus propias condiciones.</p>
      </article>
    </div>
  );
}
