import Link from "next/link";
import {
  Route,
  ArrowRight,
  Clock,
  MapPin,
  Navigation,
  CornerDownRight,
  ShieldCheck,
} from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { DemoDataBanner, SeverityBadge } from "@/components/ui/status";
import { cn, formatCategory } from "@/lib/utils";
import { incidents, routeSuggestions, demoLastUpdated } from "@/data/demo";

type RoutesViewProps = {
  origin: string;
  destination: string;
};

function normalize(s: string) {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

function findMatchingRoute(origin: string, destination: string) {
  const o = normalize(origin);
  const d = normalize(destination);
  if (!o || !d) return null;
  return (
    routeSuggestions.find(
      (r) => normalize(r.origin).includes(o) && normalize(r.destination).includes(d),
    ) ||
    routeSuggestions.find(
      (r) => normalize(r.origin).includes(o) || normalize(r.destination).includes(d),
    ) ||
    null
  );
}

function relatedIncidents(origin: string, destination: string) {
  const text = normalize(`${origin} ${destination}`);
  const tokens = text.split(/\s+/).filter((t) => t.length > 2);
  return incidents.filter((inc) => {
    const hay = normalize(`${inc.road} ${inc.location} ${inc.province} ${inc.title}`);
    return tokens.some((t) => hay.includes(t)) || (text.includes("madrid") && inc.province === "Madrid") || (text.includes("valencia") && inc.province === "Valencia");
  }).slice(0, 4);
}

export function RoutesView({ origin, destination }: RoutesViewProps) {
  const hasQuery = origin.trim().length > 0 && destination.trim().length > 0;
  const matched = hasQuery ? findMatchingRoute(origin, destination) : null;
  const related = hasQuery ? relatedIncidents(origin, destination) : [];

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Planificación</p>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
            Consulta de rutas
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
            Introduce origen y destino para ver el formato de información de tráfico asociado al recorrido.
            El cálculo real de rutas se conectará al backend en una fase posterior.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-text-secondary">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Referencia: {demoLastUpdated}</span>
        </div>
      </div>

      <DemoDataBanner message="La consulta de rutas es una demostración de interfaz. No calcula rutas reales ni usa tráfico en vivo." />

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-4">
          <Panel>
            <PanelHeader
              title="Planificar ruta"
              description="Indica origen y destino para ver el resumen de ejemplo."
            />
            <form action="/rutas" method="get" className="space-y-4 p-4 sm:p-5">
              <div>
                <label htmlFor="origen" className="mb-1.5 block text-sm font-medium text-text-primary">
                  Origen
                </label>
                <div className="relative">
                  <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                  <input
                    id="origen"
                    name="origen"
                    type="text"
                    defaultValue={origin}
                    placeholder="Ej. Madrid"
                    className="h-10 w-full rounded-lg border border-border bg-background/50 py-2 pl-9 pr-3 text-sm text-text-primary placeholder:text-text-secondary/70 focus:border-brand/60 focus:outline-none"
                    autoComplete="off"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="destino" className="mb-1.5 block text-sm font-medium text-text-primary">
                  Destino
                </label>
                <div className="relative">
                  <Navigation className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                  <input
                    id="destino"
                    name="destino"
                    type="text"
                    defaultValue={destination}
                    placeholder="Ej. Valencia"
                    className="h-10 w-full rounded-lg border border-border bg-background/50 py-2 pl-9 pr-3 text-sm text-text-primary placeholder:text-text-secondary/70 focus:border-brand/60 focus:outline-none"
                    autoComplete="off"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-[#11161C] transition-colors hover:bg-brand-soft"
              >
                <Route className="h-4 w-4" aria-hidden="true" />
                Consultar ruta
              </button>
              <p className="text-xs leading-relaxed text-text-secondary">
                Sin geocodificación ni cálculo real en esta fase. La interfaz está preparada para conectar con el backend.
              </p>
            </form>
          </Panel>

          <Panel>
            <PanelHeader title="Rutas de ejemplo" description="Prueba rápida con trayectos de demostración." />
            <div className="divide-y divide-border">
              {routeSuggestions.map((route) => (
                <Link
                  key={route.id}
                  href={`/rutas?origen=${encodeURIComponent(route.origin)}&destino=${encodeURIComponent(route.destination)}`}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-raised/50 sm:px-5"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-text-primary">
                      {route.origin} <span className="text-text-secondary">→</span> {route.destination}
                    </p>
                    <p className="mt-0.5 text-xs text-text-secondary">{route.distanceKm} km · {Math.round(route.typicalDurationMin / 60)} h {route.typicalDurationMin % 60} min (ref.)</p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
                </Link>
              ))}
            </div>
          </Panel>
        </div>

        <div className="space-y-5 xl:col-span-8">
          {!hasQuery ? (
            <Panel>
              <EmptyState
                title="Introduce un origen y un destino"
                description="Aquí verás el resumen de ruta, incidencias relacionadas y alternativas cuando la funcionalidad esté conectada."
              />
            </Panel>
          ) : (
            <>
              <Panel>
                <PanelHeader
                  title={`Resultado: ${origin} → ${destination}`}
                  description="Resumen de demostración. No representa un cálculo de ruta real."
                />
                <div className="p-4 sm:p-5">
                  {matched ? (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className={cn(
                          "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium",
                          matched.status === "clear" && "border-success/25 bg-success/10 text-success",
                          matched.status === "delays" && "border-brand/25 bg-brand/10 text-brand",
                          matched.status === "disrupted" && "border-critical/25 bg-critical/10 text-critical",
                        )}>
                          <span className={cn(
                            "h-2 w-2 rounded-full",
                            matched.status === "clear" ? "bg-success" : matched.status === "delays" ? "bg-brand" : "bg-critical",
                          )} aria-hidden="true" />
                          {matched.status === "clear" ? "Sin incidencias destacadas (demo)" : matched.status === "delays" ? "Posibles demoras (demo)" : "Afectada por incidencias (demo)"}
                        </span>
                        <span className="text-sm text-text-secondary">
                          {matched.distanceKm} km · {Math.round(matched.typicalDurationMin / 60)} h {matched.typicalDurationMin % 60} min (referencia)
                        </span>
                      </div>
                      <p className="text-sm leading-relaxed text-text-secondary">{matched.summary}</p>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="rounded-lg border border-border-subtle bg-background/40 px-3 py-3">
                          <p className="text-[11px] uppercase tracking-[0.1em] text-text-secondary">Origen</p>
                          <p className="mt-1 text-sm font-medium text-text-primary">{matched.origin}</p>
                        </div>
                        <div className="rounded-lg border border-border-subtle bg-background/40 px-3 py-3">
                          <p className="text-[11px] uppercase tracking-[0.1em] text-text-secondary">Destino</p>
                          <p className="mt-1 text-sm font-medium text-text-primary">{matched.destination}</p>
                        </div>
                        <div className="rounded-lg border border-border-subtle bg-background/40 px-3 py-3">
                          <p className="text-[11px] uppercase tracking-[0.1em] text-text-secondary">Fuente</p>
                          <p className="mt-1 text-sm font-medium text-warning">Datos de demostración</p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="rounded-lg border border-border-subtle bg-background/40 px-4 py-4">
                        <p className="text-sm font-medium text-text-primary">No hay un resultado de demo para este trayecto</p>
                        <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                          La interfaz está lista para mostrar el resumen cuando el backend devuelva datos reales.
                          Por ahora puedes probar con las rutas de ejemplo (Madrid → Valencia, Madrid → Sevilla).
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs text-text-secondary">
                        <span className="inline-flex items-center gap-1.5"><CornerDownRight className="h-3.5 w-3.5" />Origen: <span className="text-text-primary">{origin}</span></span>
                        <span className="inline-flex items-center gap-1.5"><CornerDownRight className="h-3.5 w-3.5" />Destino: <span className="text-text-primary">{destination}</span></span>
                      </div>
                    </div>
                  )}
                </div>
              </Panel>

              <Panel>
                <PanelHeader
                  title="Incidencias relacionadas"
                  description="Incidencias de ejemplo que podrían afectar al recorrido."
                />
                {related.length === 0 ? (
                  <div className="px-4 py-5 sm:px-5">
                    <p className="text-sm text-text-secondary">
                      No se han encontrado incidencias de ejemplo relacionadas con esta búsqueda.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-border">
                    {related.map((inc) => (
                      <div key={inc.id} className="px-4 py-4 sm:px-5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded-md border border-border bg-surface-raised px-2 py-1 font-display text-xs font-semibold text-text-primary">{inc.road}</span>
                            <span className="text-xs text-text-secondary">{formatCategory(inc.category)}</span>
                          </div>
                          <SeverityBadge severity={inc.severity} />
                        </div>
                        <p className="mt-2 text-sm font-medium text-text-primary">{inc.title}</p>
                        <p className="mt-1 text-sm text-text-secondary">{inc.location}</p>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>

              <Panel>
                <PanelHeader
                  title="Alternativas de ruta"
                  description="Espacio preparado para comparar recorridos cuando el backend esté disponible."
                />
                <div className="px-4 py-5 sm:px-5">
                  <div className="flex items-start gap-3 rounded-lg border border-border-subtle bg-background/40 px-4 py-4">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
                    <div>
                      <p className="text-sm font-medium text-text-primary">Comparación de alternativas pendiente de integración</p>
                      <p className="mt-1 text-sm leading-relaxed text-text-secondary">
                        Aquí se mostrarán rutas alternativas con tiempo estimado, incidencias y fuente de datos cuando
                        se conecte un proveedor validado y el backend de rutas.
                      </p>
                    </div>
                  </div>
                </div>
              </Panel>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
