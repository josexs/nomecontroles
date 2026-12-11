import { Search } from "lucide-react";

type GlobalSearchProps = {
  className?: string;
  placeholder?: string;
};

export function GlobalSearch({
  className = "",
  placeholder = "Buscar cámara, carretera o provincia...",
}: GlobalSearchProps) {
  return (
    <form action="/camaras" method="get" role="search" className={className}>
      <label htmlFor="global-search" className="sr-only">
        Buscar en Nomecontroles
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary"
          aria-hidden="true"
        />
        <input
          id="global-search"
          name="q"
          type="search"
          placeholder={placeholder}
          className="h-10 w-full rounded-lg border border-border bg-surface/70 py-2 pl-9 pr-3 text-sm text-text-primary placeholder:text-text-secondary/80 transition-colors hover:border-[#3a4552] focus:border-brand/60 focus:bg-surface focus:outline-none md:max-w-md"
        />
      </div>
    </form>
  );
}
