import Link from "next/link";
import { Filter, Gauge, MapPin, Clock, ShieldCheck, AlertTriangle, ChevronRight, Info } from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { FreshnessLabel } from "@/components/ui/status";
import { cn, formatCameraDirection, formatKilometerPoint } from "@/lib/utils";
import { formatSpeedControlKind, getRadarsSource, describeRadarsFreshness, buildSpeedControlsHref } from "@/lib/speed-controls";
import { describeSourceFreshness, formatFreshnessDate } from "@/lib/freshness";
import type { SpeedControl } from "@/types/traffic";
import type { DataMode, SourceStatus } from "@/lib/api";
import { formatDateTime } from "@/lib/date";

type SpeedControlsViewProps = {
  query: string;
  road: string;
  province: string;
  kind: string;
  selectedId: string;
  controls: SpeedControl[];
  total: number;
  loadedCount?: number;
  possibleDuplicateRecords?: number;
  mode: DataMode;
  error?: string;
  /** True when the shown records are real but the paged load failed partway. */
  partial: boolean;
  sourceStatus: SourceStatus[];
};

function matchesQuery(control: SpeedControl, q: string) {
  if (!q) return true;
  const hay = `${control.name} ${control.road} ${control.province ?? ""} ${control.direction ?? ""}`.toLowerCase();
  return hay.includes(q.toLowerCase());
}

function formatDate(value: string | null | undefined): string {
  return formatDateTime(value);
}

export function SpeedControlsView({ query, road, province, kind, selectedId, controls, total, loadedCount, possibleDuplicateRecords = 0, mode, error, partial, sourceStatus }: SpeedControlsViewProps) {
  const isDemo = mode === "demo-fallback";
  const primarySource = getRadarsSource(sourceStatus);
  const radarsFreshness = describeRadarsFreshness(primarySource);
  const sourceFreshness = describeSourceFreshness(primarySource?.freshness);
  const lastCorrect = formatFreshnessDate(primarySource?.lastSuccessAt);
  const roads = Array.from(new Set(controls.map((c) => c.road))).sort();
  const provinces = Array.from(new Set(controls.map((c) => c.province).filter((p): p is string => !!p))).sort((a, b) =>
    a.localeCompare(b, "es"),
  );

  const filtered = controls.filter((control) => {
    if (!matchesQuery(control, query)) return false;
    if (road && control.road !== road) return false;
    if (province && control.province !== province) return false;
    if (kind && control.kind !== kind) return false;
    return true;
  });

  const fixed = filtered.filter((c) => c.kind === "fixed").length;
  const sections = filtered.filter((c) => c.kind === "section").length;
  const selected = controls.find((c) => c.id === selectedId) ?? filtered[0] ?? controls[0];

  const maxListRows = 100;
  const visible = filtered.slice(0, maxListRows);

  const buildHref = (overrides: Record<string, string | undefined>) =>
    buildSpeedControlsHref({ q: query, road, province, kind, selectedId }, overrides);

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Radares DGT</p>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
            Radares y tramos de vigilancia de velocidad
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
            Localizaciones de radares fijos y tramos de velocidad media publicados por la DGT. La fuente publica ubicación y tipo; no confirma equipos instalados, actividad operativa ni límites de velocidad.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-text-secondary">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {isDemo ? "Sin backend: catálogo no disponible" : selected?.feedPublicationTime ? <>DGT · publicación origen {formatDate(selected.feedPublicationTime)}</> : primarySource?.lastSuccessAt ? <>DGT · última lectura {formatDate(primarySource.lastSuccessAt)}</> : "Estado de fuente no disponible"}
          </span>
        </div>
      </div>

      {possibleDuplicateRecords > 0 && !isDemo && (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-information" aria-hidden="true" />
          <span>
            Se han detectado {possibleDuplicateRecords} registros candidatos a posible duplicado (misma carretera, tipo y etiqueta, sin coordenadas, con identificadores distintos). No se han eliminado.
          </span>
        </div>
      )}

      {isDemo ? (
        <div className="rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">{error ?? "No se pudo conectar con la API: el catálogo de controles no está disponible en este momento."}</div>
      ) : partial ? (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>
            Carga parcial del catálogo por un fallo de carga ({error ?? "error de red"}). Catálogo (backend): {total}. Cargados: {typeof loadedCount === "number" ? loadedCount : controls.length}. Mostrados: {filtered.length}. No es el catálogo completo.
          </span>
        </div>
      ) : (
        <div className={cn(
          "flex items-start gap-3 rounded-lg border px-4 py-3 text-sm text-text-secondary",
          sourceFreshness.isStale ? "border-warning/20 bg-warning/[0.06]" : "border-border bg-surface",
        )}>
          {sourceFreshness.isStale ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          ) : sourceFreshness.isUnavailable ? (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          ) : (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          )}
          <span>
            {sourceFreshness.isStale ? "Datos pueden estar desactualizados. " : sourceFreshness.isUnavailable ? "Estado de fuente no disponible. " : ""}
            Catálogo oficial DGT ({total} en catálogo{typeof loadedCount === "number" && loadedCount !== total ? `, ${loadedCount} cargados` : ""}; {filtered.length} mostrados: {fixed} radares fijos · {sections} tramos de velocidad media).
            Frescura: <span className={radarsFreshness.live ? "text-success" : radarsFreshness.stale ? "text-warning" : "text-text-secondary"}>{radarsFreshness.label}</span>.
            {lastCorrect ? <> Última lectura correcta: {lastCorrect}.</> : sourceFreshness.isUnavailable ? <> No se confirma una lectura correcta reciente.</> : null}
          </span>
        </div>
      )}

      {error && !isDemo && !partial && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>Aviso de fuente: {error}</span>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-4">
          <Panel>
            <PanelHeader title="Filtros" description="Busca por texto, carretera, provincia o tipo (radar fijo / tramo de velocidad media)." />
            <form action="/controles" method="get" className="space-y-3 p-4 sm:p-5">
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-text-primary">Búsqueda</span>
                <input
                  id="q"
                  name="q"
                  type="text"
                  defaultValue={query}
                  placeholder="Ej. A-2, Zaragoza…"
                  className="h-10 w-full rounded-lg border border-border bg-background/50 py-2 px-3 text-sm text-text-primary placeholder:text-text-secondary/70 focus:border-brand/60 focus:outline-none"
                  autoComplete="off"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-xs text-text-secondary">Tipo</span>
                  <select name="tipo" defaultValue={kind} className="h-10 w-full rounded-lg border border-border bg-background/50 px-2 text-xs text-text-primary focus:border-brand/60 focus:outline-none">
                    <option value="">Radares fijos y tramos de velocidad media</option>
                    <option value="fixed">Radares fijos</option>
                    <option value="section">Tramos</option>
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-text-secondary">Provincia</span>
                  <select name="provincia" defaultValue={province} className="h-10 w-full rounded-lg border border-border bg-background/50 px-2 text-xs text-text-primary focus:border-brand/60 focus:outline-none">
                    <option value="">Todas</option>
                    {provinces.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="mb-1 block text-xs text-text-secondary">Carretera</span>
                <select name="carretera" defaultValue={road} className="h-10 w-full rounded-lg border border-border bg-background/50 px-2 text-xs text-text-primary focus:border-brand/60 focus:outline-none">
                  <option value="">Todas</option>
                  {roads.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </label>
              <button type="submit" className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-[#11161C] transition-colors hover:bg-brand-soft">
                <Filter className="h-4 w-4" aria-hidden="true" />
                Aplicar filtros
              </button>
            </form>
          </Panel>

          {selected && !isDemo && (
            <Panel className="border-brand/25">
              <PanelHeader title="Ficha del elemento" description={formatSpeedControlKind(selected.kind)} />
              <div className="space-y-3 p-4 sm:p-5">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: selected.kind === "section" ? "#2DD4B6" : "#A78BFA" }}
                    aria-hidden="true"
                  />
                  <p className="text-sm font-medium text-text-primary">{selected.name}</p>
                </div>
                <dl className="space-y-1.5 text-xs">
                  <div className="flex justify-between gap-2"><dt className="text-text-secondary">Carretera</dt><dd className="text-right text-text-primary">{selected.road}</dd></div>
                  {selected.kilometerPoint != null && (
                    <div className="flex justify-between gap-2"><dt className="text-text-secondary">Punto kilométrico</dt><dd className="text-right text-text-primary">
                      {selected.kind === "section" && selected.kilometerPointEnd != null
                        ? `${formatKilometerPoint(selected.kilometerPoint)} – ${formatKilometerPoint(selected.kilometerPointEnd)}`
                        : formatKilometerPoint(selected.kilometerPoint)}
                    </dd></div>
                  )}
                  <div className="flex justify-between gap-2"><dt className="text-text-secondary">Provincia</dt><dd className="text-right text-text-primary">{selected.province || "—"}</dd></div>
                  {selected.direction && <div className="flex justify-between gap-2"><dt className="text-text-secondary">Sentido</dt><dd className="text-right text-text-primary">{formatCameraDirection(selected.direction)}</dd></div>}
                  <div className="flex justify-between gap-2"><dt className="text-text-secondary">Publicación origen</dt><dd className="text-right text-text-primary">{formatDate(selected.feedPublicationTime)}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-text-secondary">Observada por Nomecontroles</dt><dd className="text-right text-text-primary">{formatDate(selected.observedAt)}</dd></div>
                </dl>
                <FreshnessLabel freshness={selected.freshness} updatedAt={selected.observedAt ?? ""} sourceName="DGT (radares fijos y tramos de velocidad media)" />
                <p className="text-[11px] leading-relaxed text-text-secondary">
                  {selected.kind === "section"
                    ? "Tramo de velocidad media publicado por la DGT (conjunto DATEX2 CinemometrosVelocidadMedia). La publicación no confirma equipos instalados ni actividad operativa."
                    : "Localización de radar fijo publicada por la DGT. La publicación no confirma actividad operativa."}
                </p>
                <Link href={`/mapa?capa=radares`} className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:text-brand-soft">
                  Ver en el mapa <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </Panel>
          )}
        </div>

        <div className="xl:col-span-8">
          <Panel className="flex h-full flex-col">
            <PanelHeader
              title={isDemo ? "Catálogo no disponible" : partial ? `Carga parcial: ${controls.length} de ${total} publicados` : `Radares y tramos publicados (${filtered.length})`}
              description={isDemo ? "Sin backend no hay datos que mostrar." : "Fuente: DGT (NAP DATEX2). Localizaciones publicadas; sin límites de velocidad."}
            />
            {isDemo ? (
              <EmptyState title="Sin conexión con el backend" description="El catálogo de radares y tramos de velocidad solo existe con datos oficiales. No mostramos ubicaciones inventadas." />
            ) : filtered.length === 0 ? (
              <EmptyState title="Sin resultados" description="Ninguna ubicación publicada coincide con los filtros. Prueba a ampliar la búsqueda." />
            ) : (
              <div className="divide-y divide-border">
                {visible.map((control) => (
                  <Link
                    key={control.id}
                    href={buildHref({ control: control.id })}
                    className={cn(
                      "flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-raised/50 sm:px-5",
                      control.id === selected?.id && "bg-surface-raised/40",
                    )}
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium text-text-primary">
                        <Gauge className="h-4 w-4 shrink-0 text-[#A78BFA]" aria-hidden="true" />
                        <span className="truncate">{control.name}</span>
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-text-secondary">
                        <MapPin className="h-3 w-3" aria-hidden="true" />
                        {control.road} · {control.province || "Provincia no indicada"} · {formatSpeedControlKind(control.kind)}
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
                  </Link>
                ))}
              </div>
            )}
            {!isDemo && filtered.length > visible.length && (
              <div className="border-t border-border px-4 py-3 sm:px-5">
                <p className="text-xs text-text-secondary">
                  Mostrando {visible.length} de {filtered.length}. Afina los filtros para ver el resto.
                </p>
              </div>
            )}
          </Panel>
        </div>
      </div>

      <p className="pb-2 text-center text-xs text-text-secondary">
        Localizaciones publicadas oficialmente por la DGT (radares fijos y tramos de velocidad media). No incluyen otros dispositivos ni controles operativos no publicados. Sigue siempre la señalización oficial.
      </p>
    </div>
  );
}
