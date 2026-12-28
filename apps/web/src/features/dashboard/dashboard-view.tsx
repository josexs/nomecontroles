import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Map,
  Camera,
  Route,
  Bot,
  Clock,
  MapPin,
  Radar,
  AlertTriangle,
  Info,
  ChevronRight,
  Activity,
  Signal,
  Waypoints,
  ShieldCheck,
} from "lucide-react";
import { Panel, PanelHeader, EmptyState } from "@/components/ui/panel";
import { SeverityBadge } from "@/components/ui/status";
import { cn, formatCategory, formatKilometerText, formatSeverity, humanizeIncidentDescription, userFacingServiceError } from "@/lib/utils";
import { SPEED_CONTROLS_SOURCE_KEY } from "@/lib/speed-controls";
import { canPresentSourceDataAsCurrent, describeSourceFreshness, overallFreshness } from "@/lib/freshness";
import type { Incident, SpeedControl, Camera as CameraType } from "@/types/traffic";
import type { SourceStatus, DataMode } from "@/lib/api";
import { HomeHeroMapClient } from "@/features/dashboard/home-hero-map-client";
import { formatDateTime } from "@/lib/date";
import { BackendRecovery } from "@/components/system/backend-recovery";

interface DashboardViewProps {
  incidents: Incident[];
  total: number;
  activeTotal: number | null;
  severityTotals: { critical: number | null; moderate: number | null; minor: number | null; info: number | null; unknown: number | null };
  mode: DataMode;
  sourceStatus: SourceStatus[];
  error?: string;
  isEmpty: boolean;
  controls: SpeedControl[];
  controlsTotal: number;
  controlsMode: DataMode;
  controlsError?: string;
  controlsPartial: boolean;
  cameras: CameraType[];
  camerasTotal: number | null;
  camerasMode: DataMode;
  camerasError?: string;
  /** True when SSR detected a transient backend cold-start/timeout. */
  waking?: boolean;
}

function formatDate(value: string | null | undefined): string {
  return formatDateTime(value);
}

function freshnessLabel(status: SourceStatus | undefined): { label: string; tone: string } {
  const p = describeSourceFreshness(status?.freshness);
  if (p.tone === "success") return { label: p.label, tone: "text-success" };
  if (p.tone === "warning") return { label: p.label, tone: "text-warning" };
  return { label: p.label, tone: "text-text-secondary" };
}

function SourcePill({ name, label, tone }: { name: string; label: string; tone: string }) {
  return (
    <div className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[11px] backdrop-blur-sm">
      <span className={cn("h-1.5 w-1.5 rounded-full", tone === "text-success" ? "bg-success" : tone === "text-warning" ? "bg-warning" : "bg-text-secondary")} aria-hidden />
      <span className="text-text-secondary">{name}</span>
      <span className={cn("font-medium", tone)}>{label}</span>
    </div>
  );
}

export function DashboardView({ incidents, total, activeTotal, severityTotals, mode, sourceStatus, error, isEmpty, controls, controlsTotal, controlsMode, controlsError, controlsPartial, cameras, camerasTotal, camerasMode, camerasError, waking }: DashboardViewProps) {
  const incidentsLive = mode === "live";
  const primarySource = sourceStatus.find((s) => s.sourceKey === "dgt_incidents_v37") ?? sourceStatus[0];
  const camerasSource = sourceStatus.find((s) => s.sourceKey === "dgt_cameras_v37");
  const controlsSource = sourceStatus.find((s) => s.sourceKey === SPEED_CONTROLS_SOURCE_KEY);
  const freshness = freshnessLabel(primarySource);
  const controlsFreshness = freshnessLabel(controlsSource);
  const camerasFreshness = freshnessLabel(camerasSource);
  const controlsLive = controlsMode !== "demo-fallback";
  const camerasLive = camerasMode !== "demo-fallback";
  const incidentsCurrent = canPresentSourceDataAsCurrent(mode, primarySource, waking);
  const visibleIncidents = incidentsCurrent ? incidents : [];
  const roadsAffected = new Set(visibleIncidents.map((i) => i.road)).size;
  const incidentWaitDescription = primarySource?.lastSuccessAt
    ? `Esperando una lectura actualizada de incidencias. Última lectura correcta: ${formatDate(primarySource.lastSuccessAt)}.`
    : "Esperando una lectura actualizada de incidencias. Todavía no hay una hora de lectura correcta reciente.";
  const lastUpdated = primarySource?.lastSuccessAt
    ? formatDate(primarySource.lastSuccessAt)
    : (incidents[0]?.updatedAt ? formatDate(incidents[0].updatedAt) : "Sin datos");

  const overall = overallFreshness([primarySource, camerasSource, controlsSource]);
  const staleSources: string[] = [];
  if (describeSourceFreshness(primarySource?.freshness).isStale) staleSources.push("incidencias");
  if (describeSourceFreshness(camerasSource?.freshness).isStale) staleSources.push("cámaras");
  if (describeSourceFreshness(controlsSource?.freshness).isStale) staleSources.push("radares y tramos");
  const unavailableSources: string[] = [];
  if (!incidentsLive || describeSourceFreshness(primarySource?.freshness).isUnavailable) unavailableSources.push("incidencias");
  if (!camerasLive || describeSourceFreshness(camerasSource?.freshness).isUnavailable) unavailableSources.push("cámaras");
  if (!controlsLive || describeSourceFreshness(controlsSource?.freshness).isUnavailable) unavailableSources.push("radares y tramos");

  const severitySummary = [
    { label: "Críticas", value: severityTotals.critical, dot: "bg-critical", text: "text-critical" },
    { label: "Moderadas", value: severityTotals.moderate, dot: "bg-brand", text: "text-brand" },
    { label: "Leves", value: severityTotals.minor, dot: "bg-warning", text: "text-warning" },
    { label: formatSeverity("info"), value: severityTotals.info, dot: "bg-information", text: "text-information" },
    { label: formatSeverity("unknown"), value: severityTotals.unknown, dot: "bg-text-secondary", text: "text-text-secondary" },
  ];

  return (
    <div className="relative overflow-x-clip">
      <BackendRecovery enabled={!!waking} />
      {/* ambient background */}
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[900px] overflow-hidden">
        <div className="absolute -left-40 top-[-120px] h-[520px] w-[520px] rounded-full bg-brand/[0.12] blur-[120px]" />
        <div className="absolute right-[-60px] top-[120px] h-[420px] w-[420px] rounded-full bg-information/[0.08] blur-[120px]" />
        <div className="absolute left-[40%] top-[300px] h-[260px] w-[260px] rounded-full bg-brand/[0.06] blur-[100px]" />
      </div>

      <div className="mx-auto max-w-[1680px] px-4 pb-10 pt-6 sm:px-6 sm:pt-10">
        {/* HERO */}
        <section className="grid gap-6 xl:grid-cols-12 xl:gap-8">
          <div className="flex flex-col justify-center xl:col-span-5">
            <div className="inline-flex w-fit items-center gap-2 rounded-full border border-brand/20 bg-brand/[0.07] px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">
              <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden />
              Inteligencia de tráfico · España
            </div>

            <h1 className="mt-6 font-display text-[2.6rem] font-semibold leading-[0.98] tracking-tight text-text-primary sm:text-6xl lg:text-7xl">
              La red viaria,
              <span className="mt-1 block bg-gradient-to-r from-text-primary via-text-primary to-text-secondary bg-clip-text text-transparent">
                en contexto real.
              </span>
            </h1>

            <p className="mt-6 max-w-xl text-base leading-relaxed text-text-secondary sm:text-lg">
              Incidencias, cámaras, radares y rutas de la red española en una plataforma única. Datos oficiales, lectura clara y una capa cartográfica pensada para decidir antes de moverte.
            </p>
            <p className="mt-3 max-w-xl text-xs leading-relaxed text-text-secondary/80">
              Cobertura según las fuentes oficiales: Cataluña y País Vasco pueden quedar fuera de los datos publicados.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/mapa" className="group inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-3.5 text-sm font-semibold text-[#14110F] shadow-[0_10px_30px_rgba(255,107,53,0.25)] transition-all hover:bg-brand-soft hover:shadow-[0_14px_40px_rgba(255,107,53,0.32)]">
                <Map className="h-4 w-4" aria-hidden />
                Explorar mapa en vivo
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </Link>
              <Link href="/incidencias" className="inline-flex items-center gap-2 rounded-xl border border-white/[0.10] bg-white/[0.03] px-5 py-3.5 text-sm font-medium text-text-primary backdrop-blur-sm transition-colors hover:bg-white/[0.06]">
                Ver incidencias
                <ChevronRight className="h-4 w-4 text-text-secondary" aria-hidden />
              </Link>
            </div>

            <div className="mt-8 flex flex-wrap gap-2">
              <SourcePill name="Incidencias" label={freshness.label} tone={freshness.tone} />
              <SourcePill name="Cámaras" label={camerasFreshness.label} tone={camerasFreshness.tone} />
              <SourcePill name="Radares" label={controlsFreshness.label} tone={controlsFreshness.tone} />
            </div>

            <div className="mt-6 flex items-center gap-2 text-xs text-text-secondary">
              <Clock className="h-3.5 w-3.5" aria-hidden />
              <span>Última lectura de incidencias: <span className="text-text-primary/80">{lastUpdated}</span></span>
            </div>

            {/* inline national summary - not cards */}
            <div className="mt-10 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-white/[0.07] pt-7 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4">
              <div>
                <p className="text-[11px] uppercase tracking-[0.16em] text-text-secondary">Incidencias activas</p>
                <p className={cn("mt-2 font-display text-3xl font-semibold tracking-tight", (activeTotal ?? 0) > 0 ? "text-text-primary" : "text-success")}>
                  {incidentsCurrent && activeTotal !== null ? activeTotal : "—"}
                </p>
                <p className="mt-1 text-xs text-text-secondary">{incidentsCurrent ? `${total} registros publicados` : "Esperando lectura actualizada"}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-[0.16em] text-text-secondary">Vías afectadas</p>
                <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-text-primary">{incidentsCurrent ? roadsAffected : "—"}</p>
                <p className="mt-1 text-xs text-text-secondary">{incidentsCurrent ? "Sobre incidencias recientes" : "Sin lectura actual"}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-[0.16em] text-text-secondary">Cámaras DGT</p>
                <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-text-primary">{camerasLive && camerasTotal !== null ? camerasTotal : "—"}</p>
                <p className="mt-1 text-xs text-text-secondary">{camerasLive ? "Catálogo oficial" : userFacingServiceError(camerasError, "Fuente no disponible temporalmente")}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-[0.16em] text-text-secondary">Radares y tramos</p>
                <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-text-primary">{controlsLive ? controlsTotal : "—"}</p>
                <p className="mt-1 text-xs text-text-secondary">{!controlsLive ? userFacingServiceError(controlsError, "Fuente no disponible temporalmente") : controlsPartial ? `${controls.length} de ${controlsTotal} cargados` : "Publicados por DGT"}</p>
              </div>
            </div>
          </div>

          {/* MAP HERO */}
          <div className="relative xl:col-span-7">
            <div className="relative h-[460px] sm:h-[560px] xl:h-full xl:min-h-[680px]">
              <HomeHeroMapClient incidents={visibleIncidents} cameras={cameras} controls={controls} />

              {/* floating severity panel */}
              <div className="absolute left-4 top-16 z-10 hidden w-[220px] rounded-2xl border border-white/[0.08] bg-[#0c1219]/72 p-4 backdrop-blur-xl sm:block">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-text-secondary">Estado de la red</p>
                <div className="mt-3 space-y-2.5">
                  {severitySummary.map((s) => (
                    <div key={s.label} className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-2 text-xs text-text-secondary">
                        <span className={cn("h-1.5 w-1.5 rounded-full", s.dot)} aria-hidden />
                        {s.label}
                      </span>
                      <span className={cn("font-display text-sm font-semibold", s.text)}>{!incidentsCurrent || s.value === null ? "—" : s.value}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-4 border-t border-white/[0.07] pt-3">
                  <p className="text-[10px] text-text-secondary/80">Totales sobre incidencias activas.</p>
                </div>
              </div>

              {/* floating context panel */}
              <div className="absolute bottom-4 right-4 z-10 hidden max-w-[260px] rounded-2xl border border-white/[0.08] bg-[#0c1219]/72 p-4 backdrop-blur-xl lg:block xl:right-4 xl:top-16 xl:bottom-auto">
                <div className="flex items-center gap-2 text-brand">
                  <ShieldCheck className="h-4 w-4" aria-hidden />
                  <p className="text-xs font-medium">Fuente oficial</p>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-text-secondary">
                  Datos procedentes de fuentes oficiales publicadas (DGT/NAP). La disponibilidad y cobertura dependen de cada fuente.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* STATUS BANNER */}
        {(overall !== "live" || error) && (
          <div className={cn("mt-6 flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm", overall === "unavailable" ? "border-white/[0.08] bg-white/[0.03] text-text-secondary" : "border-warning/20 bg-warning/[0.05] text-text-secondary")} role="status">
            {overall === "unavailable" ? <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />}
            <div>
              <span className="font-medium text-text-primary">{overall === "unavailable" ? "Fuentes no disponibles ahora mismo." : "Algunas fuentes pueden estar desactualizadas."}</span>
              {staleSources.length > 0 && <span> Revisa: {staleSources.join(", ")}.</span>}
              {unavailableSources.length > 0 && <span> Sin datos: {unavailableSources.join(", ")}.</span>}
              {error && <span> No se ha podido actualizar alguna fuente en este momento.</span>}
            </div>
          </div>
        )}

        {/* CAPABILITIES - editorial, not 4 equal cards */}
        <section className="mt-16 sm:mt-20">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Plataforma</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-text-primary sm:text-4xl">
                Todo el contexto, en un solo lugar.
              </h2>
            </div>
            <p className="max-w-md text-sm leading-relaxed text-text-secondary">
              Explora la red por capa: incidencias, vigilancia, cámaras y rutas. Cada vista está conectada con el mapa.
            </p>
          </div>

          <div className="mt-8 grid gap-4 lg:grid-cols-12">
            <Link href="/mapa" className="group relative overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0f151d] p-6 transition-all hover:border-brand/30 lg:col-span-5 lg:p-8">
              <div className="absolute right-0 top-0 h-48 w-48 rounded-full bg-brand/[0.10] blur-[70px] transition-opacity group-hover:bg-brand/[0.16]" aria-hidden />
              <div className="relative">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand/12 text-brand ring-1 ring-brand/20">
                  <Map className="h-5 w-5" aria-hidden />
                </div>
                <p className="mt-8 font-display text-2xl font-semibold tracking-tight text-text-primary">Mapa en vivo</p>
                <p className="mt-3 max-w-sm text-sm leading-relaxed text-text-secondary">
                  Capas de incidencias, cámaras y radares sobre cartografía real. Filtra, inspecciona y entiende qué está pasando en la red.
                </p>
                <span className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-brand">
                  Abrir mapa <ArrowUpRight className="h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
                </span>
              </div>
            </Link>

            <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
              {[
                { href: "/incidencias", icon: AlertTriangle, title: "Incidencias", desc: "Listado filtrable por carretera, provincia, severidad y estado.", meta: incidentsCurrent ? `${total} registros publicados` : "Esperando lectura actualizada", color: "text-critical bg-critical/10 ring-critical/20" },
                { href: "/camaras", icon: Camera, title: "Cámaras DGT", desc: "Catálogo visual con acceso a la imagen oficial y ubicación.", meta: camerasLive && camerasTotal !== null ? `${camerasTotal} cámaras` : "Datos no disponibles", color: "text-information bg-information/10 ring-information/20" },
                { href: "/controles", icon: Radar, title: "Radares y tramos", desc: "Radares fijos y tramos de velocidad media publicados por DGT.", meta: controlsLive ? `${controlsTotal} publicados` : "Datos no disponibles", color: "text-brand bg-brand/10 ring-brand/20" },
                { href: "/rutas", icon: Route, title: "Planificador de ruta", desc: "Contexto de tráfico sobre tu trayecto antes de salir.", meta: "Abrir planificador", color: "text-success bg-success/10 ring-success/20" },
              ].map((c) => (
                <Link key={c.href} href={c.href} className="group rounded-3xl border border-white/[0.07] bg-white/[0.02] p-5 transition-all hover:border-white/[0.14] hover:bg-white/[0.04]">
                  <div className="flex items-start justify-between gap-3">
                    <span className={cn("flex h-10 w-10 items-center justify-center rounded-xl ring-1", c.color)}>
                      <c.icon className="h-4.5 w-4.5" aria-hidden />
                    </span>
                    <ArrowUpRight className="h-4 w-4 text-text-secondary/50 transition-all group-hover:text-brand group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
                  </div>
                  <p className="mt-5 font-display text-lg font-semibold tracking-tight text-text-primary">{c.title}</p>
                  <p className="mt-2 text-sm leading-relaxed text-text-secondary">{c.desc}</p>
                  <p className="mt-4 text-xs font-medium text-text-secondary/90">{c.meta}</p>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* INCIDENTS + ACTIVITY */}
        <section className="mt-16 grid gap-8 xl:grid-cols-12 sm:mt-20">
          <div className="xl:col-span-7">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Actividad</p>
                <h2 className="mt-3 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
                  Incidencias recientes
                </h2>
                <p className="mt-2 text-sm text-text-secondary">
                  {!incidentsCurrent ? "Esperando una lectura actualizada de incidencias." : `${visibleIncidents.length} mostradas · ${total} registros publicados por DGT. Mapa y estadísticas consolidan registros repetidos de una misma situación.`}
                </p>
              </div>
              <Link href="/incidencias" className="hidden items-center gap-1.5 text-sm font-medium text-brand hover:text-brand-soft sm:inline-flex">
                Ver todas <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>

            <div className="mt-6 divide-y divide-white/[0.06] border-y border-white/[0.06]">
              {!incidentsCurrent || isEmpty ? (
                <EmptyState title={incidentsCurrent ? "No hay incidencias para mostrar" : "Actualizando incidencias"} description={incidentsCurrent ? "La fuente no ha devuelto incidencias en este momento." : incidentWaitDescription} />
              ) : (
                visibleIncidents.slice(0, 6).map((incident) => (
                  <article key={incident.id} className="group py-5 transition-colors">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="inline-flex shrink-0 rounded-md border border-brand/20 bg-brand/[0.08] px-2.5 py-1 font-display text-xs font-semibold text-brand">
                          {incident.road}
                        </span>
                        <span className="truncate text-xs text-text-secondary">{formatCategory(incident.category)}</span>
                      </div>
                      <SeverityBadge severity={incident.severity} />
                    </div>
                    <h3 className="mt-3 text-base font-medium text-text-primary">
                      <Link href={`/incidencias/${encodeURIComponent(incident.id)}`} className="transition-colors hover:text-brand">
                        {humanizeIncidentDescription(incident.title)}
                      </Link>
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-text-secondary line-clamp-2">{humanizeIncidentDescription(incident.description) || "Sin descripción adicional."}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
                      <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" aria-hidden />{formatKilometerText(incident.location || incident.province || "Ubicación no disponible")}</span>
                      <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" aria-hidden />{formatDate(incident.updatedAt)}</span>
                    </div>
                  </article>
                ))
              )}
            </div>
            {incidentsCurrent && !isEmpty && (
              <Link href="/incidencias" className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:text-brand-soft sm:hidden">
                Ver todas las incidencias <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            )}
          </div>

          <div className="xl:col-span-5">
            <div className="rounded-3xl border border-white/[0.07] bg-white/[0.02] p-6 sm:p-7">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Estado del sistema</p>
              <h3 className="mt-3 font-display text-xl font-semibold tracking-tight text-text-primary">Fuentes oficiales conectadas</h3>
              <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                La plataforma muestra únicamente datos publicados por fuentes oficiales. Cuando una fuente no responde, se indica de forma explícita.
              </p>

              <div className="mt-6 space-y-4">
                {[
                  { name: "Incidencias DGT (NAP)", s: primarySource, live: incidentsLive },
                  { name: "Cámaras DGT", s: camerasSource, live: camerasLive },
                  { name: "Radares y tramos DGT", s: controlsSource, live: controlsLive },
                ].map((row) => {
                  const f = freshnessLabel(row.s);
                  return (
                    <div key={row.name} className="flex items-center justify-between gap-4 border-b border-white/[0.05] pb-4 last:border-0 last:pb-0">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", f.tone === "text-success" ? "bg-success/10 text-success" : f.tone === "text-warning" ? "bg-warning/10 text-warning" : "bg-white/[0.05] text-text-secondary")}>
                          <Signal className="h-4 w-4" aria-hidden />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm text-text-primary">{row.name}</p>
                          <p className="text-xs text-text-secondary">{row.s?.lastSuccessAt ? `Última lectura: ${formatDate(row.s.lastSuccessAt)}` : "Sin lectura correcta registrada"}</p>
                        </div>
                      </div>
                      <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium", f.tone === "text-success" ? "bg-success/10 text-success" : f.tone === "text-warning" ? "bg-warning/10 text-warning" : "bg-white/[0.05] text-text-secondary")}>{f.label}</span>
                    </div>
                  );
                })}
              </div>

              <div className="mt-6 rounded-2xl border border-white/[0.06] bg-black/20 p-4">
                <p className="text-xs leading-relaxed text-text-secondary">
                  <span className="font-medium text-text-primary/90">Cobertura:</span> red nacional DGT/NAP. Puede excluir Cataluña y País Vasco según la publicación de la fuente.
                </p>
              </div>


            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
