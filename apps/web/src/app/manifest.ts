import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Nomecontroles",
    short_name: "Nomecontroles",
    description:
      "Centro de control del tráfico en España. Incidencias, cámaras, rutas y radares.",
    start_url: "/",
    display: "standalone",
    background_color: "#0B0E12",
    theme_color: "#0B0E12",
    lang: "es",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
