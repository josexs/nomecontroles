import Image from "next/image";
import Link from "next/link";
import { Radio } from "lucide-react";
import { TopNav, MobileMenu } from "@/components/navigation/nav-links";
import { GlobalSearch } from "@/components/layout/global-search";
import { NavigationProgressProvider } from "@/components/navigation/navigation-progress";

function BrandMark() {
  return (
    <Link href="/" className="group flex items-center gap-3" aria-label="Nomecontroles inicio">
      <span className="relative">
        <span className="absolute -inset-1 rounded-xl bg-brand/20 blur-md opacity-0 transition-opacity duration-300 group-hover:opacity-100" aria-hidden="true" />
        <Image
          src="/icon-192.png"
          alt=""
          width={38}
          height={38}
          className="relative h-9 w-9 rounded-xl ring-1 ring-white/10"
          priority
        />
      </span>
      <span className="flex flex-col leading-none">
        <span className="font-display text-[18px] font-semibold tracking-tight text-text-primary">
          Nomecontroles
        </span>
        <span className="mt-1 hidden text-[10px] font-medium uppercase tracking-[0.22em] text-text-secondary sm:block">
          Inteligencia de tráfico
        </span>
      </span>
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <NavigationProgressProvider>
      <div className="min-h-screen bg-background text-text-primary">
        <header className="sticky top-0 z-50 border-b border-white/[0.06] bg-[#070b10]/78 backdrop-blur-xl">
          <div className="mx-auto flex h-[72px] max-w-[1680px] items-center gap-4 px-4 sm:px-6">
            <BrandMark />

            <div className="hidden flex-1 items-center justify-center xl:flex">
              <TopNav />
            </div>

            <div className="ml-auto hidden items-center gap-3 md:flex">
              <div className="w-[240px] lg:w-[280px] xl:w-[320px]">
                <GlobalSearch />
              </div>
              <div className="hidden items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs text-text-secondary 2xl:flex">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success/60 motion-reduce:hidden" aria-hidden="true" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-success" aria-hidden="true" />
                </span>
                <span className="font-medium text-text-primary/90">DGT</span>
                <span className="text-white/20">|</span>
                <span>Red nacional</span>
              </div>
            </div>

            <div className="ml-auto flex items-center gap-2 md:hidden">
              <div className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-text-secondary">
                <Radio className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                <span>DGT</span>
              </div>
              <MobileMenu />
            </div>
          </div>

          {/* Tablet / small-desktop nav */}
          <div className="hidden border-t border-white/[0.05] md:block xl:hidden">
            <div className="mx-auto max-w-[1680px] px-4 sm:px-6">
              <TopNav compact />
            </div>
          </div>

          {/* Mobile search */}
          <div className="border-t border-white/[0.05] px-4 py-2.5 md:hidden">
            <GlobalSearch />
          </div>
        </header>

        <main id="contenido" className="min-h-[calc(100vh-72px)] pb-10">
          {children}
        </main>

        <footer className="border-t border-white/[0.06]">
          <div className="mx-auto flex max-w-[1680px] flex-col gap-4 px-4 py-6 text-sm text-text-secondary sm:px-6">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex items-center gap-3">
                <Image src="/icon-192.png" alt="" width={22} height={22} className="h-5 w-5 rounded-md" />
                <span className="font-display font-medium text-text-primary/90">Nomecontroles</span>
                <span className="text-white/20">·</span>
                <span>Información de tráfico en España</span>
              </div>
              <p className="text-xs text-text-secondary/80">
                Datos de fuentes oficiales publicadas (DGT/NAP). La disponibilidad depende de cada fuente.
              </p>
            </div>
            <nav aria-label="Información y contacto" className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
              <Link href="/privacidad" className="hover:text-text-primary">Privacidad</Link>
              <Link href="/terminos" className="hover:text-text-primary">Términos</Link>
              <Link href="/contacto" className="hover:text-text-primary">Contacto</Link>
              <Link href="/autoria" className="hover:text-text-primary">Autoría</Link>
            </nav>
          </div>
        </footer>

      </div>
    </NavigationProgressProvider>
  );
}
