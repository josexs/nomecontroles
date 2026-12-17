"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Map,
  Camera,
  Route,
  Gauge,
  AlertTriangle,
  BarChart3,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useReportLinkPending } from "@/components/navigation/navigation-progress";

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
  { href: "/controles", label: "Radares", icon: Gauge },
  { href: "/rutas", label: "Rutas", icon: Route },
  { href: "/estadisticas", label: "Estadísticas", icon: BarChart3 },
];

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function SidebarLinkContent({ item, active }: { item: NavItem; active: boolean }) {
  const { pending } = useLinkStatus();
  useReportLinkPending(`sidebar:${item.href}`);
  const Icon = item.icon;
  const showActive = active || pending;
  return (
    <>
      <Icon
        className={cn(
          "h-[18px] w-[18px] shrink-0",
          showActive ? "text-brand" : "text-text-secondary group-hover:text-text-primary",
          pending && !active && "opacity-80",
        )}
        aria-hidden="true"
      />
      <span className={cn(pending && !active && "text-text-primary")}>{item.label}</span>
      {active ? (
        <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
      ) : pending ? (
        <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brand/70 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
      ) : null}
      {pending && <span className="sr-only">Cargando…</span>}
    </>
  );
}

function BottomLinkContent({ item, active }: { item: NavItem; active: boolean }) {
  const { pending } = useLinkStatus();
  useReportLinkPending(`bottom:${item.href}`);
  const Icon = item.icon;
  const showActive = active || pending;
  return (
    <>
      <Icon
        className={cn("h-5 w-5", showActive ? "text-brand" : "", pending && !active && "opacity-80")}
        aria-hidden="true"
        strokeWidth={showActive ? 2.2 : 1.8}
      />
      <span className={cn("leading-none", pending && !active && "text-text-primary")}>{item.label}</span>
      {pending && <span className="sr-only">Cargando…</span>}
    </>
  );
}

export function SidebarNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Navegación principal" className="flex flex-1 flex-col gap-1 px-3 py-4">
      {navItems.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
              active
                ? "bg-brand/12 text-brand"
                : "text-text-secondary hover:bg-surface-raised hover:text-text-primary",
            )}
          >
            <SidebarLinkContent item={item} active={active} />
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
      <div className="mx-auto grid max-w-lg grid-cols-7 px-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] pt-2">
        {navItems.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-md px-1 text-[11px] font-medium transition-colors",
                active ? "text-brand" : "text-text-secondary hover:text-text-primary",
              )}
            >
              <BottomLinkContent item={item} active={active} />
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
