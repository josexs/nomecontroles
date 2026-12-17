export const siteConfig = {
  name: "Nomecontroles",
  shortName: "Nomecontroles",
  description:
    "Centro de control del tráfico en España. Consulta incidencias, cámaras, rutas y radares/tramos de vigilancia publicados oficialmente con contexto claro sobre fuentes y actualización.",
  locale: "es_ES",
  language: "es",
  // Use APP_PUBLIC_BASE_URL in deployment. Local default keeps metadata valid in development.
  url: process.env.APP_PUBLIC_BASE_URL || "http://localhost:3000",
} as const;

export const navItems = [
  { href: "/", label: "Inicio", shortLabel: "Inicio" },
  { href: "/mapa", label: "Mapa", shortLabel: "Mapa" },
  { href: "/camaras", label: "Cámaras", shortLabel: "Cámaras" },
  { href: "/rutas", label: "Rutas", shortLabel: "Rutas" },
  { href: "/nome-ai", label: "Nome AI", shortLabel: "Nome AI" },
] as const;
