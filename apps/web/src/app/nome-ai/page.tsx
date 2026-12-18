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
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Nomecontroles — Información de tráfico en España",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og-image.png"],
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
