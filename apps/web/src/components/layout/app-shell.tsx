import Link from "next/link";
import { Radio, CircleDot } from "lucide-react";
import { SidebarNav, BottomNav } from "@/components/navigation/nav-links";
import { GlobalSearch } from "@/components/layout/global-search";
import { NavigationProgressProvider } from "@/components/navigation/navigation-progress";

function BrandMark() {
  return (
    <Link href="/" className="flex items-center gap-3" aria-label="Nomecontroles inicio">
      <span className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-brand/30 bg-brand/10 text-brand">
        <CircleDot className="h-5 w-5" aria-hidden="true" />
        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-brand" aria-hidden="true" />
      </span>
      <span className="flex flex-col leading-none">
        <span className="font-display text-[17px] font-semibold tracking-tight text-text-primary">
          Nomecontroles
        </span>
        <span className="mt-1 text-[10px] font-medium uppercase tracking-[0.18em] text-text-secondary">
          Tráfico en España
        </span>
      </span>
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <NavigationProgressProvider>
    <div className="min-h-screen bg-background text-text-primary">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[260px] flex-col border-r border-border bg-[#0F141A] md:flex">
        <div className="flex h-16 items-center border-b border-border px-5">
          <BrandMark />
        </div>
        <SidebarNav />
        <div className="border-t border-border px-5 py-4">
          <div className="rounded-lg border border-border-subtle bg-surface/60 px-3 py-3">
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-text-secondary">
              Estado de la fuente
            </p>
            <div className="mt-2 flex items-center gap-2 text-sm text-text-primary">
              <Radio className="h-4 w-4 text-success" aria-hidden="true" />
              <span>Fuente oficial DGT/NAP</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
              Datos cargados desde fuentes oficiales a través de la API de Nomecontroles.
            </p>
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="md:pl-[260px]">
        {/* Top header */}
        <header className="sticky top-0 z-30 border-b border-border/80 bg-background/90 backdrop-blur-md">
          <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
            <div className="flex items-center gap-3 md:hidden">
              <Link href="/" className="flex items-center gap-2" aria-label="Nomecontroles inicio">
                <span className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-brand/30 bg-brand/10 text-brand">
                  <CircleDot className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="font-display text-base font-semibold tracking-tight text-text-primary">
                  Nomecontroles
                </span>
              </Link>
            </div>

            <div className="hidden flex-1 md:block">
              <GlobalSearch />
            </div>

            <div className="ml-auto flex items-center gap-2 sm:gap-3">
              <div className="hidden items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-text-secondary sm:flex">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                <span>DGT/NAP</span>
              </div>
              <div className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-text-secondary">
                <span className="font-medium text-text-primary">ES</span>
                <span className="hidden text-text-secondary sm:inline">Red nacional</span>
              </div>
            </div>
          </div>
          {/* Mobile search row */}
          <div className="border-t border-border/60 px-4 py-2 md:hidden">
            <GlobalSearch />
          </div>
        </header>

        <main id="contenido" className="min-h-[calc(100vh-4rem)] pb-24 md:pb-8">
          {children}
        </main>
      </div>

      <BottomNav />
    </div>
    </NavigationProgressProvider>
  );
}
