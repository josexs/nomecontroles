import type { Metadata } from "next";
import { NomeAiView } from "@/features/nome-ai/nome-ai-view";

export const metadata: Metadata = {
  title: "Nome AI",
  description:
    "Asistente conversacional de Nomecontroles para consultar información de tráfico con fuente y hora de actualización. Fase de demostración sin IA conectada.",
  alternates: {
    canonical: "/nome-ai",
  },
  openGraph: {
    title: "Nome AI | Nomecontroles",
    description:
      "Pregunta por incidencias, cámaras y rutas. Interfaz preparada para respuestas con fuente y actualización.",
    url: "/nome-ai",
  },
};

export default function NomeAiPage() {
  return <NomeAiView />;
}
