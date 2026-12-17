import Link from "next/link";
import { AlertTriangle, Clock, MapPin, Filter, X, ChevronLeft, ChevronRight, Info } from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { LifecycleBadge, SeverityBadge } from "@/components/ui/status";
import { formatCategory, formatStatus } from "@/lib/utils";
import { describeSourceFreshness, formatFreshnessDate } from "@/lib/freshness";
import type { Incident } from "@/types/traffic";
import type { DataMode, SourceStatus } from "@/lib/api";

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
    limit: number;
    offset: number;
  };
  sourceStatus: SourceStatus[];
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
}

function buildHref(query: Props["query"], overrides: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  const merged = { ...query, ...overrides } as Record<string, string | number | undefined>;
  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined || v === "" || v === null) continue;
    // don't include defaults unnecessarily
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
  if (incident.firstSeenAt) {
    parts.push({ label: "Detectada", value: formatDate(incident.firstSeenAt) });
  } else if (incident.reportedAt) {
    // Approximate fallback only: reportedAt is the source's report time,
    // not a confirmed first observation (D7).
    parts.push({ label: "Reporte aprox.", value: formatDate(incident.reportedAt) });
  }
  if (incident.observedAt) {
    parts.push({ label: "Última observación", value: formatDate(incident.observedAt) });
  }
  if (incident.resolvedAt) {
    parts.push({ label: "Resuelta", value: formatDate(incident.resolvedAt) });
  }
  if (parts.length === 0) return null;
  return (
    <p className="mt-1.5 text-xs tabular-nums text-text-secondary">
      {parts.map((p) => `${p.label}: ${p.value}`).join(" · ")}
    </p>
  );
}

export function IncidentsListView({ incidents, total, limit, offset, mode, isEmpty, error, query, sourceStatus }: Props) {
  const isUnavailable = mode === "demo-fallback";
  const primary = sourceStatus.find((s) => s.sourceKey === "dgt_incidents_v37") ?? sourceStatus[0];
  const sourceFreshness = describeSourceFreshness(primary?.freshness);
  const lastCorrect = formatFreshnessDate(primary?.lastSuccessAt);
  const hasFilters = !!(query.road || query.province || query.category || query.severity || query.status || (query.lifecycle && query.lifecycle !== "current"));
  const page = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const prevOffset = Math.max(0, offset - limit);
  const nextOffset = offset + limit;

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Incidencias</p>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
            Incidencias de tráfico
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary">
Datos normalizados desde DGT DATEX2 v3.7 (vía backend).
          </p>
        </div>
        <div className="text-xs text-text-secondary">
          {lastCorrect ? <span>Última lectura correcta: {lastCorrect}</span> : <span>Estado de fuente: {isUnavailable ? "no disponible" : "sin lectura correcta registrada"}</span>}
          {!isUnavailable && <span className={sourceFreshness.tone === "warning" ? " text-warning" : sourceFreshness.tone === "success" ? " text-success" : ""}> · {sourceFreshness.label}</span>}
        </div>
      </div>

      {isUnavailable && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>No se pudieron cargar las incidencias desde la API en este momento.</span>
        </div>
      )}
      {!isUnavailable && sourceFreshness.isStale && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>
            Los datos de incidencias pueden estar desactualizados.
            {lastCorrect ? ` Última lectura correcta: ${lastCorrect}.` : " No hay hora de última lectura correcta."}
          </span>
        </div>
      )}
      {!isUnavailable && sourceFreshness.isUnavailable && !error && (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <span>No se confirma una lectura correcta reciente de incidencias.</span>
        </div>
      )}
      {error && !isUnavailable && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>Aviso de fuente: {error}</span>
        </div>
      )}

      <Panel>
        <div className="border-b border-border px-4 py-4 sm:px-5">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-text-primary">Filtros</h2>
          </div>
          <p className="mt-1 text-sm text-text-secondary">Filtra por carretera, provincia, categoría, severidad o estado.</p>
        </div>
        <form method="GET" action="/incidencias" className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
          <label className="block text-sm">
            <span className="mb-1 block text-text-secondary">Carretera</span>
            <input name="road" defaultValue={query.road ?? ""} placeholder="A-6" className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary placeholder:text-text-secondary/60" />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-text-secondary">Provincia</span>
            <input name="province" defaultValue={query.province ?? ""} placeholder="Madrid" className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary placeholder:text-text-secondary/60" />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-text-secondary">Categoría</span>
            <select name="category" defaultValue={query.category ?? ""} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary">
              {categoryOptions.map((v) => <option key={v || "all"} value={v}>{v ? formatCategory(v) : "Todas"}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-text-secondary">Severidad</span>
            <select name="severity" defaultValue={query.severity ?? ""} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary">
              {severityOptions.map((v) => <option key={v || "all"} value={v}>{v ? (v === "critical" ? "Crítica" : v === "moderate" ? "Moderada" : v === "minor" ? "Leve" : v === "info" ? "Informativa" : "Sin datos") : "Todas"}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-text-secondary">Estado</span>
            <select name="status" defaultValue={query.status ?? ""} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary">
              {statusOptions.map((v) => <option key={v || "all"} value={v}>{v ? formatStatus(v) : "Todos"}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-text-secondary">Vista operativa</span>
            <select name="lifecycle" defaultValue={query.lifecycle ?? "current"} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary">
              {lifecycleOptions.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
          </label>
          <div className="flex items-end gap-2">
            <button type="submit" className="inline-flex rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-[#11161C] hover:bg-brand-soft">Aplicar</button>
            {hasFilters && (
              <Link href="/incidencias" className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-sm text-text-secondary hover:bg-surface-raised">
                <X className="h-4 w-4" aria-hidden="true" /> Limpiar
              </Link>
            )}
          </div>
        </form>
      </Panel>

      <Panel>
        <PanelHeader
          title="Resultados"
          description={`${total} incidencia${total === 1 ? "" : "s"}${hasFilters ? " (filtradas)" : ""}. Página ${page} de ${totalPages}.`}
          action={{ label: "Ver mapa", href: "/mapa" }}
        />
        {query.lifecycle && query.lifecycle !== "current" ? (
          <div className="border-b border-border px-4 py-3 text-xs text-text-secondary sm:px-5">
            Vista secundaria: no se muestran como incidencias vigentes. Las incidencias no observadas/resueltas se conservan temporalmente y se depuran automáticamente.
          </div>
        ) : null}
        <div className="divide-y divide-border">
          {isEmpty ? (
            <EmptyState
              title={hasFilters ? "No hay incidencias con esos filtros" : "No hay incidencias para mostrar"}
              description={hasFilters ? "Prueba a quitar algún filtro o ampliar la búsqueda." : (isUnavailable ? "No se pudieron cargar incidencias desde la API." : "La fuente no ha devuelto incidencias o la ingesta aún no se ha ejecutado.")}
            />
          ) : (
            incidents.map((incident) => (
              <article key={incident.id} className="px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex rounded-md border border-border bg-surface-raised px-2 py-1 font-display text-xs font-semibold text-text-primary">
                      {incident.road}
                    </span>
                    <span className="text-xs text-text-secondary">{formatCategory(incident.category)}</span>
                    <span className="text-xs text-text-secondary">· {formatStatus(incident.status)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {incident.lifecycle ? <LifecycleBadge lifecycle={incident.lifecycle} /> : null}
                    <SeverityBadge severity={incident.severity} />
                  </div>
                </div>
                <h3 className="mt-2 text-sm font-medium text-text-primary">
                  <Link href={`/incidencias/${encodeURIComponent(incident.id)}`} className="hover:text-brand">
                    {incident.title}
                  </Link>
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-text-secondary">{incident.description || "Sin descripción adicional."}</p>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
                  <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" aria-hidden="true" />{incident.location || incident.province || "Ubicación no disponible"}</span>
                  <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" aria-hidden="true" />{formatDate(incident.updatedAt)}</span>
                  {incident.source?.name && <span className="text-text-secondary/80">Fuente: {incident.source.name}</span>}
                </div>
                <ObservationLine incident={incident} />
              </article>
            ))
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 sm:px-5">
          <p className="text-xs text-text-secondary">
            Mostrando {incidents.length} de {total}. <span>Fuente DGT.</span>
          </p>
          <div className="flex items-center gap-2">
            {offset <= 0 ? (
              <span
                aria-disabled="true"
                className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm opacity-50 text-text-secondary"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Anterior
              </span>
            ) : (
              <Link
                href={buildHref(query, { offset: prevOffset })}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm text-text-primary hover:bg-surface-raised"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Anterior
              </Link>
            )}
            {nextOffset >= total ? (
              <span
                aria-disabled="true"
                className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm opacity-50 text-text-secondary"
              >
                Siguiente <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </span>
            ) : (
              <Link
                href={buildHref(query, { offset: nextOffset })}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm text-text-primary hover:bg-surface-raised"
              >
                Siguiente <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
      </Panel>
    </div>
  );
}
