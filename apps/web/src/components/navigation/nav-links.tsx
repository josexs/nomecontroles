"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Map,
  Camera,
  Route,
  Gauge,
  AlertTriangle,
  type LucideIcon,
} from "lucide-react";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

export const navItems: NavItem[] = [
  { href: "/", label: "Inicio", icon: LayoutDashboard },
  { href: "/incidencias", label: "Incidencias", icon: AlertTriangle },
  { href: "/mapa", label: "Mapa", icon: Map },
  { href: "/camaras", label: "Cámaras", icon: Camera },
  { href: "/controles", label: "Controles", icon: Gauge },
  { href: "/rutas", label: "Rutas", icon: Route },
];

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SidebarNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Navegación principal" className="flex flex-1 flex-col gap-1 px-3 py-4">
      {navItems.map((item) => {
        const active = isActive(pathname, item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={[
              "group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
              active
                ? "bg-brand/12 text-brand"
                : "text-text-secondary hover:bg-surface-raised hover:text-text-primary",
            ].join(" ")}
          >
            <Icon
              className={[
                "h-[18px] w-[18px] shrink-0",
                active ? "text-brand" : "text-text-secondary group-hover:text-text-primary",
              ].join(" ")}
              aria-hidden="true"
            />
            <span>{item.label}</span>
            {active && (
              <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Navegación principal"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-[#0F141A]/95 backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid max-w-lg grid-cols-6 px-2 pb-[max(0.35rem,env(safe-area-inset-bottom))] pt-2">
        {navItems.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={[
                "flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-md px-1 text-[11px] font-medium transition-colors",
                active ? "text-brand" : "text-text-secondary hover:text-text-primary",
              ].join(" ")}
            >
              <Icon
                className={["h-5 w-5", active ? "text-brand" : ""].join(" ")}
                aria-hidden="true"
                strokeWidth={active ? 2.2 : 1.8}
              />
              <span className="leading-none">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
