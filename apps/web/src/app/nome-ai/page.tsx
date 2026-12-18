import type { Metadata } from "next";
import { NomeAiView } from "@/features/nome-ai/nome-ai-view";

export const metadata: Metadata = {
  title: "Nome AI",
  description:
    "Asistente conversacional de Nomecontroles para consultar información de tráfico. En desarrollo.",
  alternates: {
    canonical: "/nome-ai",
  },
  openGraph: {
    type: "website",
    locale: "es_ES",
    siteName: "Nomecontroles",
    title: "Nome AI | Nomecontroles",
    description:
      "Asistente conversacional de Nomecontroles para consultar información de tráfico. En desarrollo.",
    url: "/nome-ai",
  },
  twitter: {
    card: "summary",
    title: "Nome AI | Nomecontroles",
    description:
      "Asistente conversacional de Nomecontroles para consultar información de tráfico. En desarrollo.",
  },
  robots: {
    index: false,
    follow: true,
  },
};

export default function NomeAiPage() {
  return <NomeAiView />;
}
