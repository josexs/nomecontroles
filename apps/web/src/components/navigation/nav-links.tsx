"use client";

import * as React from "react";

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

function TopLinkContent({ item, active }: { item: NavItem; active: boolean }) {
  const { pending } = useLinkStatus();
  useReportLinkPending(`top:${item.href}`);
  const showActive = active || pending;
  return (
    <>
      <span className={cn("relative z-10", showActive ? "text-text-primary" : "")}>{item.label}</span>
      {pending && <span className="ml-1.5 h-1 w-1 rounded-full bg-brand animate-pulse motion-reduce:animate-none" aria-hidden="true" />}
      {pending && <span className="sr-only">Cargando…</span>}
    </>
  );
}

export function TopNav({ compact = false }: { compact?: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Navegación principal" className={cn("flex items-center", compact ? "gap-1 overflow-x-auto py-2 scrollbar-thin" : "gap-0.5")}>
      {navItems.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative whitespace-nowrap rounded-lg px-3 py-2 text-[13px] font-medium transition-colors duration-200",
              active
                ? "text-text-primary"
                : "text-text-secondary hover:text-text-primary",
            )}
          >
            <TopLinkContent item={item} active={active} />
            <span
              className={cn(
                "absolute inset-x-3 bottom-0 h-[2px] rounded-full transition-all",
                active ? "bg-brand" : "bg-transparent",
              )}
              aria-hidden="true"
            />
          </Link>
        );
      })}
    </nav>
  );
}

/* Kept for compatibility */
export function SidebarNav() {
  return <TopNav />;
}

function BottomLinkContent({ item, active }: { item: NavItem; active: boolean }) {
  const { pending } = useLinkStatus();
  useReportLinkPending(`bottom:${item.href}`);
  const Icon = item.icon;
  const showActive = active || pending;
  return (
    <>
      <Icon
        className={cn("h-5 w-5 transition-colors", showActive ? "text-brand" : "text-text-secondary", pending && !active && "opacity-80")}
        aria-hidden="true"
        strokeWidth={showActive ? 2.1 : 1.7}
      />
      <span className={cn("leading-none", showActive ? "text-text-primary" : "text-text-secondary")}>{item.label}</span>
      {pending && <span className="sr-only">Cargando…</span>}
    </>
  );
}

export function MobileMenu() {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const panelId = "mobile-nav-panel";

  React.useEffect(() => { setOpen(false); }, [pathname]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="relative md:hidden">
      <button
        type="button"
        aria-label={open ? "Cerrar menú" : "Abrir menú"}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.10] bg-white/[0.03] text-text-primary transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
      >
        <span className="relative block h-4 w-4" aria-hidden="true">
          <span className={cn("absolute left-0 top-0.5 block h-[1.5px] w-4 rounded bg-current transition-transform", open && "translate-y-[5px] rotate-45")} />
          <span className={cn("absolute left-0 top-[7px] block h-[1.5px] w-4 rounded bg-current transition-opacity", open && "opacity-0")} />
          <span className={cn("absolute left-0 top-[13px] block h-[1.5px] w-4 rounded bg-current transition-transform", open && "-translate-y-[6px] -rotate-45")} />
        </span>
      </button>

      {open && (
        <>
          <button type="button" aria-label="Cerrar menú" className="fixed inset-0 top-[72px] z-40 bg-black/30" onClick={() => setOpen(false)} />
          <nav
            id={panelId}
            aria-label="Navegación principal"
            className="absolute right-0 top-[calc(100%+10px)] z-50 w-[min(20rem,calc(100vw-2rem))] rounded-2xl border border-white/[0.10] bg-[#0B1017]/96 p-2 shadow-2xl backdrop-blur-xl"
          >
            <ul className="space-y-1">
              {navItems.map((item) => {
                const active = isActive(pathname, item.href);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpen(false)}
                      className={cn(
                        "flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60",
                        active ? "bg-brand/[0.12] text-text-primary" : "text-text-secondary hover:bg-white/[0.04] hover:text-text-primary",
                      )}
                    >
                      <Icon className={cn("h-4 w-4 shrink-0", active ? "text-brand" : "text-text-secondary")} aria-hidden="true" />
                      <span className="min-w-0 truncate">{item.label}</span>
                      {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </>
      )}
    </div>
  );
}

export function BottomNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Navegación principal"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-white/[0.08] bg-[#090d13]/88 backdrop-blur-xl md:hidden"
    >
      <div className="mx-auto flex max-w-lg items-center justify-between overflow-x-auto px-2 pb-[max(0.35rem,env(safe-area-inset-bottom))] pt-2 scrollbar-thin">
        {navItems.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-[52px] min-w-[64px] flex-col items-center justify-center gap-1 rounded-xl px-2 text-[10px] font-medium transition-colors",
                active ? "bg-brand/[0.1]" : "hover:bg-white/[0.04]",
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
