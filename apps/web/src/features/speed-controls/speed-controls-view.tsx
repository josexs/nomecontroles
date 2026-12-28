import Link from "next/link";
import { Filter, Gauge, MapPin, AlertTriangle, ChevronRight, Info, ShieldCheck, Route, Clock } from "lucide-react";
import { EmptyState } from "@/components/ui/panel";
import { FreshnessLabel } from "@/components/ui/status";
import { cn, filterValuesEqual, formatCameraDirection, formatKilometerPoint, formatKilometerText, formatSpeedLimit, matchingFilterOption, uniqueFilterOptions } from "@/lib/utils";
import { formatSpeedControlKind, getRadarsSource, describeRadarsFreshness, buildSpeedControlsHref } from "@/lib/speed-controls";
import { speedControlMatchesId } from "@/lib/traffic-dedupe";
import { describeSourceFreshness, formatFreshnessDate } from "@/lib/freshness";
import { formatDateTime } from "@/lib/date";
import type { SpeedControl } from "@/types/traffic";
import type { DataMode, SourceStatus } from "@/lib/api";
import { SpeedControlsMap } from "./speed-controls-map";

type SpeedControlsViewProps = {
  query: string;
  road: string;
  province: string;
  kind: string;
  selectedId: string;
  visibleLimit?: number;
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

function KindIcon({ kind, className }: { kind: SpeedControl["kind"]; className?: string }) {
  return kind === "section" ? <Route className={className} aria-hidden="true" /> : <Gauge className={className} aria-hidden="true" />;
}

function kindTone(kind: SpeedControl["kind"]) {
  return kind === "section"
    ? { text: "text-[#2DD4B6]", bg: "bg-[#2DD4B6]/10", border: "border-[#2DD4B6]/25", dot: "bg-[#2DD4B6]", soft: "bg-[#2DD4B6]/[0.08]" }
    : { text: "text-[#A78BFA]", bg: "bg-[#A78BFA]/10", border: "border-[#A78BFA]/25", dot: "bg-[#A78BFA]", soft: "bg-[#A78BFA]/[0.08]" };
}

function KindBadge({ kind }: { kind: SpeedControl["kind"] }) {
  const t = kindTone(kind);
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium", t.border, t.bg, t.text)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", t.dot)} aria-hidden="true" />
      {formatSpeedControlKind(kind)}
    </span>
  );
}

export function SpeedControlsView({ query, road, province, kind, selectedId, visibleLimit = 100, controls, total, loadedCount, possibleDuplicateRecords = 0, mode, error, partial, sourceStatus }: SpeedControlsViewProps) {
  const isDemo = mode === "demo-fallback";
  const primarySource = getRadarsSource(sourceStatus);
  const radarsFreshness = describeRadarsFreshness(primarySource);
  const sourceFreshness = describeSourceFreshness(primarySource?.freshness);
  const lastCorrect = formatFreshnessDate(primarySource?.lastSuccessAt);
  const roads = uniqueFilterOptions(controls.map((c) => c.road), "road");
  const provinces = uniqueFilterOptions(controls.map((c) => c.province));
  const selectedRoad = matchingFilterOption(roads, road);
  const selectedProvince = matchingFilterOption(provinces, province);

  const filtered = controls.filter((control) => {
    if (!matchesQuery(control, query)) return false;
    if (road && !filterValuesEqual(control.road, road)) return false;
    if (province && !filterValuesEqual(control.province, province)) return false;
    if (kind && control.kind !== kind) return false;
    return true;
  });

  const fixedCount = filtered.filter((c) => c.kind === "fixed").length;
  const sectionCount = filtered.filter((c) => c.kind === "section").length;
  const selected = controls.find((c) => speedControlMatchesId(c, selectedId)) ?? filtered[0] ?? controls[0];
  const hasFilters = !!(query || road || province || kind);

  const listLimit = Math.min(2000, Math.max(100, visibleLimit));
  const visible = filtered.slice(0, listLimit);

  const buildHref = (overrides: Record<string, string | undefined>) =>
    buildSpeedControlsHref({ q: query, road: selectedRoad, province: selectedProvince, kind, selectedId, mostrar: String(listLimit) }, overrides);

  return (
    <div className="mx-auto max-w-[1600px] space-y-6 px-4 py-5 sm:px-6 sm:py-6">
      {/* HERO */}
      <section className="relative overflow-hidden rounded-[28px] border border-white/[0.08] bg-[#0A1017]">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_70%_at_0%_0%,rgba(167,139,250,0.14),transparent_55%),radial-gradient(ellipse_45%_55%_at_100%_20%,rgba(45,212,182,0.10),transparent_55%),radial-gradient(ellipse_30%_40%_at_50%_100%,rgba(255,107,53,0.08),transparent_60%)]" aria-hidden />
        <div className="pointer-events-none absolute inset-0 opacity-[0.08]" style={{backgroundImage:'linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px)', backgroundSize:'48px 48px'}} aria-hidden />
        <div className="relative grid gap-6 px-5 py-7 sm:px-7 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">
              <span className="h-px w-5 bg-brand/70" aria-hidden />
              Radares y control de velocidad
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-text-primary sm:text-5xl">
              El control de velocidad, <span className="text-text-secondary">en el mapa</span>
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
              Consulta las localizaciones publicadas por la DGT: radares fijos en un punto concreto y tramos de velocidad media entre dos puntos. Información oficial, sin afirmar actividad operativa.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3 text-xs text-text-secondary">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5">
                <Clock className="h-3.5 w-3.5" aria-hidden />
                {isDemo ? "Catálogo no disponible" : lastCorrect ? <>Última lectura: <span className="text-text-primary/80">{lastCorrect}</span></> : <>Fuente: sin lectura correcta registrada</>}
              </span>
              {!isDemo && (
                <span className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1.5",
                  radarsFreshness.stale ? "border-warning/20 bg-warning/[0.06] text-warning" :
                  radarsFreshness.live ? "border-success/20 bg-success/[0.06] text-success" :
                  "border-white/[0.08] bg-white/[0.03] text-text-secondary")}>
                  <span className={cn("h-1.5 w-1.5 rounded-full", radarsFreshness.stale ? "bg-warning" : radarsFreshness.live ? "bg-success" : "bg-text-secondary")} aria-hidden />
                  {radarsFreshness.label}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4 backdrop-blur-sm">
              <p className="text-[10px] uppercase tracking-[0.16em] text-text-secondary">Catálogo</p>
              <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-text-primary">{isDemo ? "—" : total}</p>
              <p className="mt-1 text-[11px] text-text-secondary">Controles publicados</p>
            </div>
            <div className="rounded-2xl border border-[#A78BFA]/15 bg-[#A78BFA]/[0.05] p-4 backdrop-blur-sm">
              <p className="flex items-center gap-2 text-[10px] uppercase tracking-[0.16em] text-text-secondary"><span className="h-1.5 w-1.5 rounded-full bg-[#A78BFA]" aria-hidden />Radares fijos</p>
              <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-text-primary">{isDemo ? "—" : fixedCount}</p>
              <p className="mt-1 text-[11px] text-text-secondary">{hasFilters ? "En la vista filtrada" : "Punto concreto"}</p>
            </div>
            <div className="rounded-2xl border border-[#2DD4B6]/15 bg-[#2DD4B6]/[0.05] p-4 backdrop-blur-sm">
              <p className="flex items-center gap-2 text-[10px] uppercase tracking-[0.16em] text-text-secondary"><span className="h-1.5 w-1.5 rounded-full bg-[#2DD4B6]" aria-hidden />Tramos</p>
              <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-text-primary">{isDemo ? "—" : sectionCount}</p>
              <p className="mt-1 text-[11px] text-text-secondary">{hasFilters ? "En la vista filtrada" : "Velocidad media"}</p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-4 backdrop-blur-sm">
              <p className="text-[10px] uppercase tracking-[0.16em] text-text-secondary">En vista</p>
              <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-brand">{isDemo ? "—" : filtered.length}</p>
              <p className="mt-1 text-[11px] text-text-secondary">{hasFilters ? "Con filtros aplicados" : "Resultado actual"}</p>
            </div>
          </div>
        </div>
      </section>

      {/* STATUS */}
      {isDemo ? (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span><span className="font-medium text-text-primary">Fuente no disponible.</span> No se pudo conectar con la fuente oficial en este momento. El catálogo de controles no está disponible.</span>
        </div>
      ) : partial ? (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span><span className="font-medium text-text-primary">Carga parcial del catálogo.</span> Total publicado: {total}. Cargados: {typeof loadedCount === "number" ? loadedCount : controls.length}. Mostrados: {controls.length}. No se pudo completar la actualización.</span>
        </div>
      ) : (
        <div className={cn("flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm text-text-secondary", sourceFreshness.isStale ? "border-warning/20 bg-warning/[0.06]" : "border-white/[0.08] bg-white/[0.03]")} role="status">
          {sourceFreshness.isStale ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" /> : sourceFreshness.isUnavailable ? <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" /> : <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />}
          <span>
            {sourceFreshness.isStale ? <><span className="font-medium text-text-primary">Datos posiblemente desactualizados.</span> </> : sourceFreshness.isUnavailable ? <><span className="font-medium text-text-primary">Estado de fuente no confirmado.</span> </> : <><span className="font-medium text-text-primary">Fuente conectada.</span> </>}
            Catálogo oficial DGT ({total} publicados{filtered.length !== controls.length ? `, ${filtered.length} en vista` : ""}).
            {lastCorrect ? <> Última lectura correcta: {lastCorrect}.</> : sourceFreshness.isUnavailable ? <> No se confirma una lectura correcta reciente.</> : null}
          </span>
        </div>
      )}
      {error && !isDemo && !partial && (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>No se ha podido actualizar la fuente en este momento. Los datos mostrados pueden estar incompletos.</span>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-12">
        {/* LEFT */}
        <div className="space-y-5 xl:col-span-4">
          <div className="rounded-3xl border border-white/[0.07] bg-surface/60 backdrop-blur-sm">
            <div className="border-b border-white/[0.06] px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 text-brand" aria-hidden="true" />
                  <h2 className="font-display text-base font-semibold text-text-primary">Explorar controles</h2>
                </div>
                {hasFilters && <Link href="/controles" className="text-xs font-medium text-text-secondary hover:text-text-primary">Limpiar</Link>}
              </div>
              <p className="mt-1 text-sm text-text-secondary">Filtra por tipo, carretera o provincia.</p>
            </div>
            <div className="p-5">
              <form action="/controles" method="get" className="space-y-4">
                {selectedId && <input type="hidden" name="control" value={selectedId} />}
                <div>
                  <label htmlFor="q" className="mb-1.5 block text-sm text-text-secondary">Búsqueda</label>
                  <input id="q" name="q" type="search" defaultValue={query} placeholder="Carretera, provincia, nombre..." className="h-10 w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 text-sm text-text-primary placeholder:text-text-secondary/60 focus:border-brand/50 focus:outline-none focus:ring-1 focus:ring-brand/30" autoComplete="off" />
                </div>
                <div>
                  <span className="mb-2 block text-sm text-text-secondary">Tipo de control</span>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 xl:grid-cols-1">
                    {[
                      { value: "", label: "Todos", hint: "Fijos y tramos", icon: null as null },
                      { value: "fixed", label: "Radares fijos", hint: "Punto concreto", icon: "fixed" as const },
                      { value: "section", label: "Tramos", hint: "Velocidad media", icon: "section" as const },
                    ].map((opt) => {
                      const active = kind === opt.value;
                      const t = opt.value === "section" ? kindTone("section") : opt.value === "fixed" ? kindTone("fixed") : null;
                      return (
                        <label key={opt.value || "all"} className={cn("flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors", active ? (t ? `${t.border} ${t.soft}` : "border-brand/30 bg-brand/[0.08]") : "border-white/[0.08] bg-black/10 hover:bg-white/[0.03]")}>
                          <input type="radio" name="tipo" value={opt.value} defaultChecked={active} className="sr-only" />
                          <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border", active && t ? `${t.border} ${t.bg} ${t.text}` : active ? "border-brand/30 bg-brand/10 text-brand" : "border-white/[0.08] bg-white/[0.03] text-text-secondary")}>
                            {opt.icon === "fixed" ? <Gauge className="h-4 w-4" /> : opt.icon === "section" ? <Route className="h-4 w-4" /> : <Filter className="h-4 w-4" />}
                          </span>
                          <span className="min-w-0">
                            <span className={cn("block text-sm font-medium", active ? "text-text-primary" : "text-text-primary/90")}>{opt.label}</span>
                            <span className="block text-[11px] text-text-secondary">{opt.hint}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
                  <label className="block">
                    <span className="mb-1.5 block text-sm text-text-secondary">Carretera</span>
                    <select name="carretera" defaultValue={selectedRoad} className="h-10 w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 text-sm text-text-primary focus:border-brand/50 focus:outline-none">
                      <option value="">Todas las carreteras</option>
                      {roads.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-sm text-text-secondary">Provincia</span>
                    <select name="provincia" defaultValue={selectedProvince} className="h-10 w-full rounded-xl border border-white/[0.08] bg-black/20 px-3 text-sm text-text-primary focus:border-brand/50 focus:outline-none">
                      <option value="">Todas las provincias</option>
                      {provinces.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                </div>
                <button type="submit" className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-[#14110F] transition-colors hover:bg-brand-soft">
                  <Filter className="h-4 w-4" aria-hidden="true" />
                  Aplicar filtros
                </button>
              </form>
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

          <SpeedControlsMap controls={filtered} selectedId={selected?.id} />
        </div>

        {/* RIGHT */}
        <div className="space-y-5 xl:col-span-8">
          {selected && !isDemo && (
            <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/50 backdrop-blur-sm">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.06] px-5 py-4">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">Ficha del control</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <KindBadge kind={selected.kind} />
                    <span className="text-xs text-text-secondary">{selected.province || "Provincia no indicada"}</span>
                  </div>
                  <h2 className="mt-2 font-display text-xl font-semibold tracking-tight text-text-primary sm:text-2xl">{selected.name}</h2>
                  <p className="mt-1 text-sm text-text-secondary">
                    {selected.road}
                    {selected.kilometerPoint != null ? <> · {selected.kind === "section" && selected.kilometerPointEnd != null ? <>{formatKilometerPoint(selected.kilometerPoint)} – {formatKilometerPoint(selected.kilometerPointEnd)}</> : formatKilometerPoint(selected.kilometerPoint)}</> : null}
                  </p>
                </div>
                <Link href={`/mapa?capa=radares`} className="inline-flex items-center gap-2 rounded-xl border border-white/[0.10] bg-white/[0.03] px-3.5 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-white/[0.06]">
                  <MapPin className="h-4 w-4 text-brand" aria-hidden /> Ver en mapa
                </Link>
              </div>
              <div className="grid gap-5 px-5 py-5 md:grid-cols-2">
                <dl className="space-y-3 text-sm">
                  <div className="flex justify-between gap-3"><dt className="text-text-secondary">Tipo</dt><dd className="text-right font-medium text-text-primary">{formatSpeedControlKind(selected.kind)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-text-secondary">Límite publicado</dt><dd className="text-right text-text-primary">{formatSpeedLimit(selected.speedLimitKmh)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-text-secondary">Carretera</dt><dd className="text-right text-text-primary">{selected.road}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-text-secondary">{selected.kind === "section" ? "Tramo (km)" : "Punto kilométrico"}</dt><dd className="text-right text-text-primary">{selected.kilometerPoint != null ? (selected.kind === "section" && selected.kilometerPointEnd != null ? `${formatKilometerPoint(selected.kilometerPoint)} – ${formatKilometerPoint(selected.kilometerPointEnd)}` : formatKilometerPoint(selected.kilometerPoint)) : "—"}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-text-secondary">Provincia</dt><dd className="text-right text-text-primary">{selected.province || "—"}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-text-secondary">Sentido</dt><dd className="text-right text-text-primary">{formatCameraDirection(selected.direction)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-text-secondary">Publicación origen</dt><dd className="text-right text-text-primary">{formatDate(selected.feedPublicationTime)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-text-secondary">Observado por Nomecontroles</dt><dd className="text-right text-text-primary">{formatDate(selected.observedAt)}</dd></div>
                </dl>
                <div className="space-y-4">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-text-secondary">Fuente y frescura</p>
                    <div className="mt-2">
                      <FreshnessLabel freshness={selected.freshness} updatedAt={selected.observedAt ?? ""} sourceName="DGT (radares fijos y tramos de velocidad media)" />
                    </div>
                  </div>
                  <div className={cn("rounded-2xl border px-4 py-3 text-xs leading-relaxed", selected.kind === "section" ? "border-[#2DD4B6]/15 bg-[#2DD4B6]/[0.05] text-text-secondary" : "border-[#A78BFA]/15 bg-[#A78BFA]/[0.05] text-text-secondary")}>
                    <p className={cn("mb-1 font-medium", selected.kind === "section" ? "text-[#9BE9D8]" : "text-[#CBB7FF]")}>
                      {selected.kind === "section" ? "Tramo de velocidad media" : "Radar fijo"}
                    </p>
                    {selected.kind === "section"
                      ? "Controla la velocidad media entre dos puntos del tramo publicado por la DGT. No es un radar puntual. La publicación no confirma equipos instalados ni actividad operativa."
                      : "Localización publicada por la DGT para un punto concreto de la vía. La publicación no confirma actividad operativa ni presencia de equipo."}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/40 backdrop-blur-sm">
            <div className="border-b border-white/[0.06] px-5 py-4">
              <h2 className="font-display text-lg font-semibold tracking-tight text-text-primary">
                {isDemo ? "Catálogo no disponible" : partial ? `Carga parcial: ${controls.length} de ${total} publicados` : `Controles publicados`}
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                {isDemo ? "No hay datos disponibles para mostrar." : <>{filtered.length} resultado{filtered.length === 1 ? "" : "s"}{hasFilters ? " (filtrados)" : ""} · {fixedCount} fijos · {sectionCount} tramos</>}
              </p>
            </div>

            {isDemo ? (
              <EmptyState title="No se puede conectar con los datos oficiales" description="El catálogo de radares y tramos requiere información publicada por la DGT. No mostramos ubicaciones inventadas." />
            ) : filtered.length === 0 ? (
              <EmptyState title="Sin resultados" description="Ninguna ubicación publicada coincide con los filtros. Prueba a ampliar la búsqueda o limpiar filtros." />
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {visible.map((control) => {
                  const t = kindTone(control.kind);
                  const active = control.id === selected?.id;
                  return (
                    <Link
                      key={control.id}
                      href={buildHref({ control: control.id })}
                      className={cn("flex items-start gap-4 px-5 py-4 transition-colors hover:bg-white/[0.02]", active && "bg-white/[0.03] shadow-[inset_2px_0_0_rgba(255,107,53,0.7)]")}
                      aria-current={active ? "true" : undefined}
                    >
                      <span className={cn("mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border", t.border, t.bg, t.text)}>
                        <KindIcon kind={control.kind} className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.08em]", t.border, t.bg, t.text)}>
                            {control.kind === "section" ? "Tramo" : "Radar fijo"}
                          </span>
                          <span className="text-xs text-text-secondary">{control.road}</span>
                        </div>
                        <p className="mt-2 text-sm font-medium text-text-primary">{formatKilometerText(control.name)}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                          <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" aria-hidden />{control.province || "Provincia no indicada"}</span>
                          {control.kilometerPoint != null && (
                            <span>{control.kind === "section" && control.kilometerPointEnd != null ? `${formatKilometerPoint(control.kilometerPoint)} – ${formatKilometerPoint(control.kilometerPointEnd)}` : formatKilometerPoint(control.kilometerPoint)}</span>
                          )}
                          <span>{formatSpeedLimit(control.speedLimitKmh)}</span>
                          {control.direction && <span>{formatCameraDirection(control.direction)}</span>}
                        </div>
                      </div>
                      <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-text-secondary/70" aria-hidden="true" />
                    </Link>
                  );
                })}
              </div>
            )}
            {!isDemo && filtered.length > visible.length && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3">
                <p className="text-xs text-text-secondary">Mostrando {visible.length} de {filtered.length} coincidencias; {total} publicados en el catálogo.</p>
                <Link
                  href={buildHref({ mostrar: String(Math.min(listLimit + 100, filtered.length)) })}
                  className="rounded-lg border border-white/[0.10] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-white/[0.07]"
                >
                  Cargar más controles
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      <p className="pb-2 text-center text-xs text-text-secondary">
        Localizaciones publicadas oficialmente por la DGT (radares fijos y tramos de velocidad media). Los registros indistinguibles se muestran agrupados. No incluyen otros dispositivos ni controles operativos no publicados. Sigue siempre la señalización oficial.
      </p>
    </div>
  );
}
