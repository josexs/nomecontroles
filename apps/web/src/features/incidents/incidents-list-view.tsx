import Link from "next/link";
import { AlertTriangle, Clock, MapPin, Filter, X, ChevronLeft, ChevronRight, Info, ArrowUpRight, Search } from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { LifecycleBadge, SeverityBadge } from "@/components/ui/status";
import { cn, formatCategory, formatKilometerText, formatSeverity, formatSourceName, formatStatus, humanizeIncidentDescription } from "@/lib/utils";
import { describeSourceFreshness, formatFreshnessDate } from "@/lib/freshness";
import type { Incident } from "@/types/traffic";
import type { DataMode, SourceStatus } from "@/lib/api";
import { formatDateTime } from "@/lib/date";

interface Props {
  incidents: Incident[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  isEmpty: boolean;
  error?: string;
  query: {
    road?: string;
    province?: string;
    category?: string;
    severity?: string;
    status?: string;
    lifecycle?: string;
    q?: string;
    limit: number;
    offset: number;
  };
  sourceStatus: SourceStatus[];
}

function formatDate(value: string | null | undefined): string {
  return formatDateTime(value);
}

function buildHref(query: Props["query"], overrides: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  const merged = { ...query, ...overrides } as Record<string, string | number | undefined>;
  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined || v === "" || v === null) continue;
    if (k === "offset" && Number(v) === 0) continue;
    if (k === "limit" && Number(v) === 20) continue;
    if (k === "lifecycle" && v === "current") continue;
    params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `/incidencias?${qs}` : "/incidencias";
}

const categoryOptions = ["", "accident", "works", "congestion", "closure", "weather", "restriction", "obstruction", "other", "unknown"];
const severityOptions = ["", "critical", "moderate", "minor", "info", "unknown"];
const statusOptions = ["", "active", "cleared", "scheduled", "unknown"];
const lifecycleOptions = [
  { value: "current", label: "Vigentes (actuales)" },
  { value: "unseen", label: "No observadas recientemente" },
  { value: "resolved", label: "Resueltas (retención 48h)" },
];

function ObservationLine({ incident }: { incident: Incident }) {
  const parts: Array<{ label: string; value: string }> = [];
  if (incident.firstSeenAt) parts.push({ label: "Detectada", value: formatDate(incident.firstSeenAt) });
  else if (incident.reportedAt) parts.push({ label: "Reporte aprox.", value: formatDate(incident.reportedAt) });
  if (incident.observedAt) parts.push({ label: "Última observación", value: formatDate(incident.observedAt) });
  if (incident.resolvedAt) parts.push({ label: "Resuelta", value: formatDate(incident.resolvedAt) });
  if (parts.length === 0) return null;
  return <p className="mt-2 text-[11px] tabular-nums text-text-secondary/80">{parts.map((p) => `${p.label}: ${p.value}`).join(" · ")}</p>;
}

function severityDot(severity: string | undefined) {
  if (severity === "critical") return "bg-critical";
  if (severity === "moderate") return "bg-brand";
  if (severity === "minor") return "bg-warning";
  if (severity === "info") return "bg-information";
  return "bg-text-secondary/60";
}

export function IncidentsListView({ incidents, total, limit, offset, mode, isEmpty, error, query, sourceStatus }: Props) {
  const isUnavailable = mode === "demo-fallback";
  const primary = sourceStatus.find((s) => s.sourceKey === "dgt_incidents_v37") ?? sourceStatus[0];
  const sourceFreshness = describeSourceFreshness(primary?.freshness);
  const lastCorrect = formatFreshnessDate(primary?.lastSuccessAt);
  const hasFilters = !!(query.road || query.province || query.category || query.severity || query.status || query.q || (query.lifecycle && query.lifecycle !== "current"));
  const page = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const prevOffset = Math.max(0, offset - limit);
  const nextOffset = offset + limit;

  const severityCounts = {
    critical: incidents.filter((i) => i.severity === "critical").length,
    moderate: incidents.filter((i) => i.severity === "moderate").length,
    minor: incidents.filter((i) => i.severity === "minor").length,
    info: incidents.filter((i) => i.severity === "info" || i.severity === "unknown").length,
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-6 px-4 py-5 sm:px-6 sm:py-6">
      {/* HERO */}
      <section className="relative overflow-hidden rounded-[28px] border border-white/[0.08] bg-[#0A1017]">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_80%_at_0%_0%,rgba(239,68,68,0.12),transparent_55%),radial-gradient(ellipse_40%_50%_at_90%_20%,rgba(255,107,53,0.10),transparent_60%)]" aria-hidden />
        <div className="pointer-events-none absolute inset-0 opacity-[0.10]" style={{backgroundImage:'linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px)', backgroundSize:'44px 44px'}} aria-hidden />
        <div className="relative grid gap-6 px-5 py-7 sm:px-7 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">
              <span className="h-px w-5 bg-brand/70" aria-hidden />
              Red en tiempo real
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-text-primary sm:text-5xl">
              Incidencias <span className="text-text-secondary">de tráfico</span>
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
              Eventos activos y resueltos de la red viaria española, normalizados desde fuentes oficiales DGT. Filtra por carretera, provincia, severidad o tipo.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3 text-xs text-text-secondary">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5">
                <Clock className="h-3.5 w-3.5" aria-hidden />
                {lastCorrect ? <>Última lectura: <span className="text-text-primary/80">{lastCorrect}</span></> : <>Fuente: {isUnavailable ? "no disponible" : "sin lectura correcta"}</>}
              </span>
              {!isUnavailable && (
                <span className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1.5", sourceFreshness.tone === "warning" ? "border-warning/20 bg-warning/[0.06] text-warning" : sourceFreshness.tone === "success" ? "border-success/20 bg-success/[0.06] text-success" : "border-white/[0.08] bg-white/[0.03] text-text-secondary")}>
                  <span className={cn("h-1.5 w-1.5 rounded-full", sourceFreshness.tone === "warning" ? "bg-warning" : sourceFreshness.tone === "success" ? "bg-success" : "bg-text-secondary")} aria-hidden />
                  {sourceFreshness.label}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 lg:border-l lg:border-white/[0.08] lg:pl-8">
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-[0.16em] text-text-secondary">Resultados</p>
              <p className="mt-2 font-display text-4xl font-semibold tracking-tight text-text-primary">{isUnavailable ? "—" : total}</p>
              <p className="mt-1.5 text-xs text-text-secondary">{hasFilters ? "Filtrados" : "En la vista actual"}</p>
            </div>
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[11px] uppercase tracking-[0.16em] text-text-secondary"><span className="h-1.5 w-1.5 rounded-full bg-critical" aria-hidden />Críticas</p>
              <p className="mt-2 font-display text-4xl font-semibold tracking-tight text-text-primary">{isUnavailable ? "—" : severityCounts.critical}</p>
              <p className="mt-1.5 text-xs text-text-secondary">En esta página</p>
            </div>
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[11px] uppercase tracking-[0.16em] text-text-secondary"><span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden />Moderadas</p>
              <p className="mt-2 font-display text-4xl font-semibold tracking-tight text-text-primary">{isUnavailable ? "—" : severityCounts.moderate}</p>
              <p className="mt-1.5 text-xs text-text-secondary">En esta página</p>
            </div>
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[11px] uppercase tracking-[0.16em] text-text-secondary"><span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden />Leves, información y sin dato</p>
              <p className="mt-2 font-display text-4xl font-semibold tracking-tight text-text-primary">{isUnavailable ? "—" : severityCounts.minor + severityCounts.info}</p>
              <p className="mt-1.5 text-xs text-text-secondary">En esta página</p>
            </div>
          </div>
        </div>
      </section>

      {/* STATUS */}
      {isUnavailable && (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span><span className="font-medium text-text-primary">Fuente no disponible.</span> No se pudieron cargar las incidencias desde la API en este momento.</span>
        </div>
      )}
      {!isUnavailable && sourceFreshness.isStale && (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span><span className="font-medium text-text-primary">Datos posiblemente desactualizados.</span>{lastCorrect ? ` Última lectura correcta: ${lastCorrect}.` : " No hay hora de última lectura correcta."}</span>
        </div>
      )}
      {!isUnavailable && sourceFreshness.isUnavailable && !error && (
        <div className="flex items-start gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden />
          <span>No se confirma una lectura correcta reciente de incidencias.</span>
        </div>
      )}
      {error && !isUnavailable && (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span>No se ha podido actualizar la fuente en este momento. Los datos mostrados pueden estar incompletos.</span>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-12">
        {/* FILTERS */}
        <div className="xl:col-span-4 2xl:col-span-3">
          <div className="rounded-3xl border border-white/[0.07] bg-surface/60 backdrop-blur-sm xl:sticky xl:top-[88px]">
            <div className="border-b border-white/[0.06] px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 text-brand" aria-hidden />
                  <h2 className="font-display text-base font-semibold text-text-primary">Filtros</h2>
                </div>
                {hasFilters && (
                  <Link href="/incidencias" className="inline-flex items-center gap-1 text-xs font-medium text-text-secondary hover:text-text-primary">
                    <X className="h-3.5 w-3.5" aria-hidden /> Limpiar
                  </Link>
                )}
              </div>
              <p className="mt-1 text-sm text-text-secondary">Afina el listado por ubicación, tipo y estado.</p>
            </div>
            <form method="GET" action="/incidencias" className="space-y-4 p-5">
              <label className="block text-sm">
                <span className="mb-1.5 block text-text-secondary">Búsqueda</span>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" aria-hidden />
                  <input name="q" defaultValue={query.q ?? ""} placeholder="Carretera, provincia, descripción..." className="w-full rounded-xl border border-white/[0.08] bg-black/20 py-2.5 pl-9 pr-3 text-sm text-text-primary placeholder:text-text-secondary/60 focus:border-brand/50 focus:outline-none focus:ring-1 focus:ring-brand/30" />
                </div>
              </label>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
                <label className="block text-sm">
                  <span className="mb-1.5 block text-text-secondary">Carretera</span>
                  <input name="road" defaultValue={query.road ?? ""} placeholder="A-6, M-30..." className="w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 py-2.5 text-sm text-text-primary placeholder:text-text-secondary/60 focus:border-brand/50 focus:outline-none focus:ring-1 focus:ring-brand/30" />
                </label>
                <label className="block text-sm">
                  <span className="mb-1.5 block text-text-secondary">Provincia</span>
                  <input name="province" defaultValue={query.province ?? ""} placeholder="Madrid, Valencia..." className="w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 py-2.5 text-sm text-text-primary placeholder:text-text-secondary/60 focus:border-brand/50 focus:outline-none focus:ring-1 focus:ring-brand/30" />
                </label>
                <label className="block text-sm">
                  <span className="mb-1.5 block text-text-secondary">Categoría</span>
                  <select name="category" defaultValue={query.category ?? ""} className="w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 py-2.5 text-sm text-text-primary focus:border-brand/50 focus:outline-none">
                    {categoryOptions.map((v) => <option key={v || "all"} value={v}>{v ? formatCategory(v) : "Todas las categorías"}</option>)}
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="mb-1.5 block text-text-secondary">Severidad</span>
                  <select name="severity" defaultValue={query.severity ?? ""} className="w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 py-2.5 text-sm text-text-primary focus:border-brand/50 focus:outline-none">
                    {severityOptions.map((v) => <option key={v || "all"} value={v}>{v ? formatSeverity(v) : "Todas las severidades"}</option>)}
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="mb-1.5 block text-text-secondary">Estado</span>
                  <select name="status" defaultValue={query.status ?? ""} className="w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 py-2.5 text-sm text-text-primary focus:border-brand/50 focus:outline-none">
                    {statusOptions.map((v) => <option key={v || "all"} value={v}>{v ? formatStatus(v) : "Todos los estados"}</option>)}
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="mb-1.5 block text-text-secondary">Vista operativa</span>
                  <select name="lifecycle" defaultValue={query.lifecycle ?? "current"} className="w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 py-2.5 text-sm text-text-primary focus:border-brand/50 focus:outline-none">
                    {lifecycleOptions.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                </label>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button type="submit" className="inline-flex flex-1 items-center justify-center rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-[#14110F] transition-colors hover:bg-brand-soft">
                  Aplicar filtros
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* RESULTS */}
        <div className="xl:col-span-8 2xl:col-span-9">
          <div className="rounded-3xl border border-white/[0.07] bg-surface/40 backdrop-blur-sm">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.06] px-5 py-4">
              <div>
                <h2 className="font-display text-lg font-semibold tracking-tight text-text-primary">Resultados</h2>
                <p className="mt-1 text-sm text-text-secondary">
                  {isUnavailable ? "Sin datos disponibles." : <>{total} incidencia{total === 1 ? "" : "s"}{hasFilters ? " (filtradas)" : ""} · Página {page} de {totalPages}. La DGT puede publicar varios registros de una misma situación; mapa y estadísticas los consolidan.</>}
                </p>
              </div>
              <Link href="/mapa" className="inline-flex items-center gap-2 rounded-xl border border-white/[0.10] bg-white/[0.03] px-3.5 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-white/[0.06]">
                <MapPin className="h-4 w-4 text-brand" aria-hidden /> Ver en mapa
              </Link>
            </div>

            {query.lifecycle && query.lifecycle !== "current" ? (
              <div className="border-b border-white/[0.06] bg-white/[0.02] px-5 py-3 text-xs text-text-secondary">
                Vista secundaria: incidencias no observadas/resueltas. Se conservan temporalmente y se depuran automáticamente.
              </div>
            ) : null}

            <div className="divide-y divide-white/[0.06]">
              {isEmpty ? (
                <EmptyState
                  title={hasFilters ? "No hay incidencias con esos filtros" : "No hay incidencias para mostrar"}
                  description={hasFilters ? "Prueba a quitar algún filtro o ampliar la búsqueda." : (isUnavailable ? "No se pudieron cargar incidencias desde la API." : "La fuente no ha devuelto incidencias en este momento.")}
                />
              ) : (
                incidents.map((incident) => (
                  <article key={incident.id} className="group px-5 py-5 transition-colors hover:bg-white/[0.02]">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn("h-2 w-2 shrink-0 rounded-full", severityDot(incident.severity))} aria-hidden />
                          <span className="inline-flex rounded-md border border-brand/20 bg-brand/[0.08] px-2.5 py-1 font-display text-xs font-semibold text-brand">
                            {incident.road}
                          </span>
                          <span className="text-xs text-text-secondary">{formatCategory(incident.category)}</span>
                          <span className="text-xs text-text-secondary/60">·</span>
                          <span className="text-xs text-text-secondary">{formatStatus(incident.status)}</span>
                        </div>
                        <h3 className="mt-3 text-base font-medium text-text-primary">
                          <Link href={`/incidencias/${encodeURIComponent(incident.id)}`} className="transition-colors hover:text-brand">
                            {humanizeIncidentDescription(incident.title)}
                          </Link>
                        </h3>
                        <p className="mt-1.5 text-sm leading-relaxed text-text-secondary line-clamp-2">{humanizeIncidentDescription(incident.description) || "Sin descripción adicional."}</p>
                        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-text-secondary">
                          <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" aria-hidden />{formatKilometerText(incident.location || incident.province || "Ubicación no disponible")}</span>
                          <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" aria-hidden />{formatDate(incident.updatedAt)}</span>
                          {incident.source?.name && <span className="text-text-secondary/70">Fuente: {formatSourceName(incident.source.name)}</span>}
                        </div>
                        <ObservationLine incident={incident} />
                      </div>
                      <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end sm:gap-3">
                        {incident.lifecycle ? <LifecycleBadge lifecycle={incident.lifecycle} /> : null}
                        <SeverityBadge severity={incident.severity} />
                        <Link href={`/incidencias/${encodeURIComponent(incident.id)}`} className="hidden items-center gap-1 text-xs font-medium text-text-secondary transition-colors group-hover:text-brand sm:inline-flex">
                          Detalle <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      </div>
                    </div>
                  </article>
                ))
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-4">
              <p className="text-xs text-text-secondary">
                Mostrando {incidents.length} de {total}. <span className="text-text-secondary/70">Fuente DGT.</span>
              </p>
              <div className="flex items-center gap-2">
                {offset <= 0 ? (
                  <span aria-disabled="true" className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] px-3 py-2 text-sm text-text-secondary opacity-40">
                    <ChevronLeft className="h-4 w-4" aria-hidden /> Anterior
                  </span>
                ) : (
                  <Link href={buildHref(query, { offset: prevOffset })} className="inline-flex items-center gap-1 rounded-xl border border-white/[0.10] bg-white/[0.03] px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-white/[0.06] hover:text-text-primary">
                    <ChevronLeft className="h-4 w-4" aria-hidden /> Anterior
                  </Link>
                )}
                <span className="px-2 text-xs text-text-secondary">{page} / {totalPages}</span>
                {nextOffset >= total ? (
                  <span aria-disabled="true" className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] px-3 py-2 text-sm text-text-secondary opacity-40">
                    Siguiente <ChevronRight className="h-4 w-4" aria-hidden />
                  </span>
                ) : (
                  <Link href={buildHref(query, { offset: nextOffset })} className="inline-flex items-center gap-1 rounded-xl border border-white/[0.10] bg-white/[0.03] px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-white/[0.06] hover:text-text-primary">
                    Siguiente <ChevronRight className="h-4 w-4" aria-hidden />
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
