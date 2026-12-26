import { Search } from "lucide-react";

type GlobalSearchProps = {
  className?: string;
  placeholder?: string;
};

export function GlobalSearch({
  className = "",
  placeholder = "Buscar carreteras, cámaras, controles…",
}: GlobalSearchProps) {
  return (
    <form action="/buscar" method="get" role="search" className={className}>
      <label htmlFor="global-search" className="sr-only">
        Buscar en Nomecontroles
      </label>
      <div className="relative group">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary transition-colors group-focus-within:text-brand"
          aria-hidden="true"
        />
        <input
          id="global-search"
          name="q"
          type="search"
          placeholder={placeholder}
          className="h-10 w-full rounded-xl border border-white/[0.08] bg-white/[0.04] py-2 pl-10 pr-3 text-sm text-text-primary placeholder:text-text-secondary/70 transition-all hover:border-white/[0.16] hover:bg-white/[0.06] focus:border-brand/50 focus:bg-[#0f151d] focus:outline-none focus:ring-1 focus:ring-brand/30"
        />
      </div>
    </form>
  );
}
