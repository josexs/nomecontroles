import Link from "next/link";
import {
  ArrowRight,
  Map,
  Camera,
  Route,
  Bot,
  Clock,
  MapPin,
  Radar,
  ShieldCheck,
  AlertTriangle,
  Info,
} from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { SeverityBadge, CameraStatusBadge } from "@/components/ui/status";
import { cn, formatCategory } from "@/lib/utils";
import { formatSpeedControlKind, SPEED_CONTROLS_SOURCE_KEY } from "@/lib/speed-controls";
import { describeSourceFreshness, overallFreshness } from "@/lib/freshness";
import type { Incident, SpeedControl, Camera as CameraType } from "@/types/traffic";
import type { SourceStatus, DataMode } from "@/lib/api";

interface DashboardViewProps {
  incidents: Incident[];
  total: number;
  activeTotal: number | null;
  severityTotals: { critical: number | null; moderate: number | null; minor: number | null; info: number | null };
  mode: DataMode;
  sourceStatus: SourceStatus[];
  error?: string;
  isEmpty: boolean;
  controls: SpeedControl[];
  controlsTotal: number;
  controlsMode: DataMode;
  /** Original load error (partial catalogue); shown explicitly, never hidden. */
  controlsError?: string;
  /** True when the shown controls are real but the load failed partway. */
  controlsPartial: boolean;
  cameras: CameraType[];
  camerasTotal: number | null;
  camerasMode: DataMode;
  camerasError?: string;
}

function MetricCard({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string;
  detail: string;
  tone: "neutral" | "critical" | "success" | "info" | "brand";
}) {
  const toneStyles = {
    neutral: "text-text-primary",
    critical: "text-critical",
    success: "text-success",
    info: "text-information",
    brand: "text-brand",
  } as const;
  const dotStyles = {
    neutral: "bg-text-secondary",
    critical: "bg-critical",
    success: "bg-success",
    info: "bg-information",
    brand: "bg-brand",
  } as const;

  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-text-secondary">{label}</p>
        <span className={cn("h-2 w-2 rounded-full", dotStyles[tone])} aria-hidden="true" />
      </div>
      <p className={cn("mt-3 font-display text-3xl font-semibold tracking-tight", toneStyles[tone])}>
        {value}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-text-secondary">{detail}</p>
    </div>
  );
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
}

function freshnessLabel(status: SourceStatus | undefined): { label: string; tone: string } {
  const p = describeSourceFreshness(status?.freshness);
  if (p.tone === "success") return { label: p.label, tone: "text-success" };
  if (p.tone === "warning") return { label: p.label, tone: "text-warning" };
  return { label: p.label, tone: "text-text-secondary" };
}

export function DashboardView({ incidents, total, activeTotal, severityTotals, mode, sourceStatus, error, isEmpty, controls, controlsTotal, controlsMode, controlsError, controlsPartial, cameras, camerasTotal, camerasMode, camerasError }: DashboardViewProps) {
  const incidentsLive = mode === "live";
  const primarySource = sourceStatus.find((s) => s.sourceKey === "dgt_incidents_v37") ?? sourceStatus[0];
  const camerasSource = sourceStatus.find((s) => s.sourceKey === "dgt_cameras_v37");
  const controlsSource = sourceStatus.find((s) => s.sourceKey === SPEED_CONTROLS_SOURCE_KEY);
  const freshness = freshnessLabel(primarySource);
  const controlsFreshness = freshnessLabel(controlsSource);
  const camerasFreshness = freshnessLabel(camerasSource);
  const controlsLive = controlsMode !== "demo-fallback";

  const roadsAffected = new Set(incidents.map((i) => i.road)).size;
  const camerasLive = camerasMode !== "demo-fallback";

  const lastUpdated = primarySource?.lastSuccessAt
    ? formatDate(primarySource.lastSuccessAt)
    : (incidents[0]?.updatedAt ? formatDate(incidents[0].updatedAt) : "Sin datos");

  const overall = overallFreshness([primarySource, camerasSource, controlsSource]);
  const staleSources: string[] = [];
  if (describeSourceFreshness(primarySource?.freshness).isStale) staleSources.push("incidencias");
  if (describeSourceFreshness(camerasSource?.freshness).isStale) staleSources.push("cámaras");
  if (describeSourceFreshness(controlsSource?.freshness).isStale) staleSources.push("radares y tramos de velocidad");
  const unavailableSources: string[] = [];
  if (!incidentsLive || describeSourceFreshness(primarySource?.freshness).isUnavailable) unavailableSources.push("incidencias");
  if (!camerasLive || describeSourceFreshness(camerasSource?.freshness).isUnavailable) unavailableSources.push("cámaras");
  if (!controlsLive || describeSourceFreshness(controlsSource?.freshness).isUnavailable) unavailableSources.push("radares y tramos de velocidad");

  const metrics = [
    {
      id: "active-incidents",
      label: "Incidencias activas",
      value: activeTotal === null ? "—" : String(activeTotal),
      detail: !incidentsLive ? "Datos no disponibles" : activeTotal === null ? `${total} incidencias totales en catálogo (total activo no disponible)` : `${total} incidencias totales en catálogo`,
      tone: (activeTotal ?? 0) > 0 ? "critical" : "success",
    },
    {
      id: "roads",
      label: "Carreteras (muestra)",
      value: String(roadsAffected),
      detail: !incidentsLive ? "Datos no disponibles" : `Calculado sobre ${incidents.length} incidencias recientes cargadas`,
      tone: "brand",
    },
    {
      id: "cameras-available",
      label: "Cámaras",
      value: camerasLive && camerasTotal !== null ? String(camerasTotal) : "—",
      detail: camerasLive ? "Cámaras en catálogo DGT" : "Fuente de cámaras no conectada",
      tone: camerasLive && camerasTotal !== null ? "info" : "neutral",
    },
    {
      id: "radars-published",
      label: "Radares y tramos",
      value: controlsLive ? String(controlsTotal) : "—",
      detail: !controlsLive
        ? "Fuente oficial pendiente de integrar y validar"
        : controlsPartial
          ? `${controls.length} de ${controlsTotal} cargadas (carga parcial)`
          : `${controls.filter((c) => c.kind === "fixed").length} radares fijos · ${controls.filter((c) => c.kind === "section").length} tramos de velocidad media publicados`,
      tone: controlsLive ? "brand" : "neutral",
    },
  ] as const;

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">
            Panel de control
          </p>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
            Situación del tráfico en España
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
            Vista general de incidencias, cámaras y radares/tramos de vigilancia publicados con datos de fuentes oficiales conectadas.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-text-secondary">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Última actualización: {lastUpdated}</span>
        </div>
      </div>

      <div
        className={cn(
          "flex items-start gap-3 rounded-lg border px-4 py-3",
          overall === "live" ? "border-border bg-surface" : "border-warning/20 bg-warning/[0.06]",
        )}
        role="status"
      >
        {overall === "live" ? (
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
        ) : overall === "unavailable" ? (
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
        ) : (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        )}
        <div className="text-sm text-text-secondary">
          <span className="font-medium text-text-primary">
            {overall === "live"
              ? "Fuentes actualizadas:"
              : overall === "mixed"
                ? "Estado mixto de fuentes:"
                : overall === "stale"
                  ? "Datos pueden estar desactualizados:"
                  : "Estado de fuentes no disponible:"}
          </span>{" "}
          incidencias (<span className={freshness.tone}>{freshness.label}</span>), cámaras (<span className={camerasFreshness.tone}>{camerasFreshness.label}</span>) y radares/tramos (<span className={controlsFreshness.tone}>{controlsFreshness.label}</span>).
          {staleSources.length > 0 && (
            <span> Puede haber datos desactualizados en {staleSources.join(", ")}.</span>
          )}
          {primarySource?.lastSuccessAt && <span> Última lectura correcta (incidencias): {formatDate(primarySource.lastSuccessAt)}.</span>}
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>Aviso de fuente: {error}</span>
        </div>
      )}

      <Panel className="overflow-hidden">
        <div className="border-b border-border px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">
                Estado general
              </p>
              <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-text-primary sm:text-2xl">
                {!incidentsLive ? "Datos no disponibles" : activeTotal === null ? "Incidencias en la red" : activeTotal > 0 ? "Incidencias activas en la red" : "Sin incidencias activas"}
              </h2>
            </div>
            <div className={cn(
              "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium",
              !incidentsLive
                ? "border-warning/25 bg-warning/10 text-warning"
                : describeSourceFreshness(primarySource?.freshness).isStale
                  ? "border-warning/25 bg-warning/10 text-warning"
                  : describeSourceFreshness(primarySource?.freshness).isUnavailable
                    ? "border-border bg-surface-raised text-text-secondary"
                    : "border-success/25 bg-success/10 text-success",
            )}>
              <span className={cn(
                "h-2 w-2 rounded-full",
                !incidentsLive || describeSourceFreshness(primarySource?.freshness).isStale ? "bg-warning"
                  : describeSourceFreshness(primarySource?.freshness).isUnavailable ? "bg-text-secondary"
                  : "bg-success",
              )} aria-hidden="true" />
              {!incidentsLive
                ? "Fuente no disponible"
                : describeSourceFreshness(primarySource?.freshness).isStale
                  ? "Datos desactualizados"
                  : describeSourceFreshness(primarySource?.freshness).isUnavailable
                    ? "Estado no disponible"
                    : "Fuente DGT conectada"}
            </div>
          </div>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-text-secondary">
            {incidentsLive
              ? "Totales calculados desde la API (incidencias, cámaras y controles). La lista inferior muestra incidencias recientes como muestra. La cobertura DGT NAP excluye Cataluña y País Vasco."
              : "No se pudieron cargar los datos de incidencias en este momento. Inténtalo de nuevo más tarde."}
          </p>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-text-secondary">
            <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" aria-hidden="true" />Última actualización: {lastUpdated}</span>
            <span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Fuente: {incidentsLive ? "DGT (NAP DATEX2 v3.7)" : "No disponible"}</span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
          {[
            { label: "Críticas (total)", value: severityTotals.critical === null ? "—" : String(severityTotals.critical), color: "text-critical" },
            { label: "Moderadas (total)", value: severityTotals.moderate === null ? "—" : String(severityTotals.moderate), color: "text-brand" },
            { label: "Leves (total)", value: severityTotals.minor === null ? "—" : String(severityTotals.minor), color: "text-warning" },
            { label: "Info/sin clasificar (total)", value: severityTotals.info === null ? "—" : String(severityTotals.info), color: "text-information" },
          ].map((item) => (
            <div key={item.label} className="bg-surface px-4 py-3 sm:px-5">
              <p className="text-xs text-text-secondary">{item.label}</p>
              <p className={cn("mt-1 font-display text-2xl font-semibold", item.color)}>{item.value}</p>
            </div>
          ))}
        </div>
      </Panel>

      <section aria-label="Indicadores resumidos" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {metrics.map((metric) => (
          <MetricCard key={metric.id} {...metric} />
        ))}
      </section>

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-7">
          <Panel className="flex h-full flex-col">
            <PanelHeader
              title="Incidencias relevantes"
              description={!incidentsLive ? "No se pudieron cargar incidencias." : `Muestra de ${incidents.length} incidencias recientes; total en catálogo: ${total}.` }
              action={{ label: "Ver mapa", href: "/mapa" }}
            />
            <div className="flex-1 divide-y divide-border">
              {isEmpty ? (
                <EmptyState title="No hay incidencias para mostrar" description={!incidentsLive ? "No se pudieron cargar incidencias desde la API." : "La fuente no ha devuelto incidencias o todavía no se ha ejecutado la ingesta."} />
              ) : (
                incidents.slice(0, 6).map((incident) => (
                  <article key={incident.id} className="px-4 py-4 sm:px-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex rounded-md border border-border bg-surface-raised px-2 py-1 font-display text-xs font-semibold text-text-primary">
                          {incident.road}
                        </span>
                        <span className="text-xs text-text-secondary">{formatCategory(incident.category)}</span>
                      </div>
                      <SeverityBadge severity={incident.severity} />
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
                    </div>
                  </article>
                ))
              )}
            </div>
            <div className="border-t border-border px-4 py-3 sm:px-5">
              <p className="text-xs text-text-secondary">
                Mostrando {Math.min(incidents.length, 6)} incidencias recientes de {total} totales.{" "}
                <span className="text-text-secondary">Fuente: DGT.</span>
              </p>
            </div>
          </Panel>
        </div>
        <div className="space-y-5 xl:col-span-5">
          <Panel className="overflow-hidden">
            <PanelHeader title="Mapa de la red" description="Mapa interactivo con incidencias reales cuando el backend está disponible." action={{ label: "Abrir mapa", href: "/mapa" }} />
            <div className="p-4 sm:p-5">
              <div className="rounded-lg border border-border-subtle bg-background/40 p-4">
                <p className="text-sm font-medium text-text-primary">Ir al mapa interactivo</p>
                <p className="mt-1 text-sm text-text-secondary">
                  El mapa muestra incidencias, cámaras y radares/tramos publicados con datos reales de la API.
                </p>
                <Link href="/mapa" className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-[#11161C] transition-colors hover:bg-brand-soft">
                  Abrir mapa <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </Panel>
          <Panel>
            <PanelHeader title="Accesos rápidos" description="Ve directo a la vista que necesitas." />
            <div className="grid grid-cols-2 gap-2 p-3 sm:p-4">
              {[
                { href: "/mapa", label: "Mapa", description: "Ver red y capas", icon: Map, color: "text-information", bg: "bg-information/10" },
                { href: "/camaras", label: "Cámaras", description: "Catálogo DGT", icon: Camera, color: "text-brand", bg: "bg-brand/10" },
                { href: "/rutas", label: "Rutas", description: "Planificar ruta", icon: Route, color: "text-success", bg: "bg-success/10" },
                { href: "/nome-ai", label: "Nome AI", description: "Asistente", icon: Bot, color: "text-text-primary", bg: "bg-surface-raised" },
              ].map((action) => {
                const Icon = action.icon;
                return (
                  <Link key={action.href} href={action.href} className="group flex items-center gap-3 rounded-lg border border-border-subtle bg-background/40 px-3 py-3 transition-colors hover:border-border hover:bg-surface-raised">
                    <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", action.bg, action.color)}><Icon className="h-4.5 w-4.5" aria-hidden="true" /></span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-text-primary">{action.label}</span>
                      <span className="block truncate text-xs text-text-secondary">{action.description}</span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </Panel>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2 xl:grid-cols-12">
        <div className="xl:col-span-7">
          <Panel className="flex h-full flex-col">
            <PanelHeader title="Cámaras destacadas" description={camerasLive ? `Cámaras del catálogo DGT (${camerasTotal ?? cameras.length} en total).` : "No se pudieron cargar cámaras."} action={{ label: "Ver todas", href: "/camaras" }} />
            {cameras.length === 0 ? (
              <div className="p-4 sm:p-5">
                <EmptyState title="No hay cámaras para mostrar" description={camerasLive ? "No hay cámaras disponibles en este momento." : (camerasError ? `No se pudieron cargar cámaras (${camerasError}).` : "No se pudieron cargar cámaras desde la API.")} />
              </div>
            ) : (
            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-5">
              {cameras.slice(0, 4).map((camera) => (
                <Link key={camera.id} href={`/camaras?camara=${encodeURIComponent(camera.id)}`} className="group rounded-lg border border-border-subtle bg-background/30 p-3 transition-colors hover:border-border hover:bg-surface-raised/40">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary group-hover:text-brand">{camera.name}</p>
                      <p className="mt-0.5 text-xs text-text-secondary">{camera.road}{camera.province ? ` · ${camera.province}` : ""}</p>
                    </div>
                    <span className="shrink-0 rounded border border-border bg-surface-raised px-1.5 py-0.5 font-display text-[10px] font-semibold text-text-secondary">{camera.road}</span>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <CameraStatusBadge status={camera.status} />
                    <span className="text-[11px] text-text-secondary">{camera.updatedAt ?? ""}</span>
                  </div>
                </Link>
              ))}
            </div>
            )}
            <div className="mt-auto border-t border-border px-4 py-3 sm:px-5">
              <p className="text-xs text-text-secondary">Fuente: DGT (catálogo de cámaras). Imágenes en directo al abrir cada cámara.</p>
            </div>
          </Panel>
        </div>
        <div className="space-y-5 xl:col-span-5">
          <Panel className="flex h-full flex-col">
            <PanelHeader title="Radares y tramos de velocidad" description={controlsLive ? `DGT · ${controlsTotal} elementos publicados.` : "Formato previsto. Sin integración oficial en esta fase."} action={{ label: "Ver catálogo", href: "/controles" }} />
            <div className="divide-y divide-border">
              {(controlsLive ? controls.slice(0, 3) : []).map((control) => (
                <div key={control.id} className="px-4 py-4 sm:px-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Radar className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                        <p className="truncate text-sm font-medium text-text-primary">{control.name}</p>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-text-secondary">{control.road} · {control.province || "Provincia no indicada"}</p>
                    </div>
                    <span className="shrink-0 rounded-md border border-border bg-surface-raised px-2 py-1 text-[11px] text-text-secondary">{formatSpeedControlKind(control.kind)}</span>
                  </div>
                </div>
              ))}
              {!controlsLive && (
                <div className="px-4 py-4 sm:px-5">
                  <p className="text-sm text-text-secondary">Catálogo no disponible sin backend.</p>
                </div>
              )}
            </div>
            <div className="mt-auto border-t border-border px-4 py-3 sm:px-5">
              <p className="text-xs leading-relaxed text-text-secondary">
                {controlsLive && controlsPartial ? (
                  <><span className="font-medium text-warning">Carga parcial:</span> {controls.length} de {controlsTotal} ubicaciones ({controlsError ?? "fallo de carga"}). No es el catálogo completo.</>
                ) : controlsLive ? (
                  <>Fuente: DGT (NAP DATEX2) · frescura <span className={controlsFreshness.tone}>{controlsFreshness.label}</span>. Radares fijos y tramos de velocidad media publicados.</>
                ) : (
                  <><span className="font-medium text-warning">Aviso:</span> sin datos oficiales en esta fase.</>
                )}
              </p>
            </div>
          </Panel>
        </div>
      </div>

      <p className="pb-2 text-center text-xs text-text-secondary">
        Nomecontroles — proyecto independiente. No afiliado con la DGT ni con otros organismos. Sigue siempre la señalización oficial.
      </p>
    </div>
  );
}
