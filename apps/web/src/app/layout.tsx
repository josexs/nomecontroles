import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { AppShell } from "@/components/layout/app-shell";
import { siteConfig } from "@/lib/site";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: "Nomecontroles | Centro de control del tráfico en España",
    template: "%s | Nomecontroles",
  },
  description: siteConfig.description,
  applicationName: siteConfig.name,
  keywords: [
    "tráfico España",
    "incidencias de tráfico",
    "cámaras de tráfico",
    "radares DGT","tramos de velocidad media DGT",
    "estado de carreteras",
    "Nomecontroles",
  ],
  authors: [{ name: "Nomecontroles" }],
  creator: "Nomecontroles",
  openGraph: {
    type: "website",
    locale: siteConfig.locale,
    url: "/",
    siteName: siteConfig.name,
    title: "Nomecontroles | Centro de control del tráfico en España",
    description: siteConfig.description,
  },
  twitter: {
    card: "summary_large_image",
    title: "Nomecontroles | Centro de control del tráfico en España",
    description: siteConfig.description,
  },
  robots: {
    index: true,
    follow: true,
  },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icon.svg",
    shortcut: "/icon.svg",
    apple: "/icon.svg",
  },
  category: "transportation",
};

export const viewport: Viewport = {
  themeColor: "#0B0E12",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className={`${inter.variable} ${spaceGrotesk.variable}`}>
      <body className="antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
