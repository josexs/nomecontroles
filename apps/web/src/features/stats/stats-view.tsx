import { AlertTriangle, Gauge, ShieldCheck, Clock, Info, Activity, MapPinned, Camera, Route, ArrowRight, BarChart3 } from "lucide-react";
import Link from "next/link";
import { describeSourceFreshness } from "@/lib/freshness";
import type { SourceStatus } from "@/lib/api";
import type { StatItem, TrafficStats, StatsDatasetMeta } from "@/lib/stats";
import { formatDateTime, formatDateTimeShort } from "@/lib/date";
import { StatsMapClient } from "@/features/stats/stats-map-client";
import type { StatsMapPoint } from "@/features/stats/stats-map";
import { BackendRecovery } from "@/components/system/backend-recovery";

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "Sin dato";
  const v = formatDateTime(iso, "medium");
  return v === "—" ? "Sin dato" : v;
}

function fmtDateShort(iso: string | null | undefined): string {
  if (!iso) return "sin registro";
  const v = formatDateTimeShort(iso);
  return v === "—" ? "sin registro" : v;
}

function pctLabel(value: number, total: number): string {
  if (total <= 0) return "0%";
  return `${((value / total) * 100).toFixed(1)}%`;
}

function sourceByKey(sources: SourceStatus[], key: string) {
  return sources.find((s) => s.sourceKey === key);
}

function freshnessDot(tone: string) {
  if (tone === "success") return "bg-success";
  if (tone === "warning") return "bg-warning";
  return "bg-text-secondary/50";
}

function SourcePill({ label, source, meta }: { label: string; source?: SourceStatus; meta: StatsDatasetMeta }) {
  const freshness = describeSourceFreshness(source?.freshness);
  const lastOk = source?.lastSuccessAt ? fmtDateShort(source.lastSuccessAt) : null;
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3">
      <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${freshnessDot(freshness.tone)}`} aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-xs font-medium text-text-primary/90">{label}</p>
        <p className="mt-0.5 text-[11px] text-text-secondary">
          {freshness.label} · última lectura correcta: {lastOk ?? "sin registro"}
          {meta.isPartial ? <span className="text-warning"> · muestra parcial</span> : null}
          {meta.mode === "demo-fallback" ? <span className="text-warning"> · no disponible</span> : null}
        </p>
      </div>
    </div>
  );
}

function SectionEyebrow({ children }: { children: React.ReactNode }) {
  return <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand"><span className="h-px w-5 bg-brand/70" aria-hidden />{children}</p>;
}

function SectionTitle({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <h2 className={`mt-3 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-[2rem] sm:leading-[1.1] ${className}`}>{children}</h2>;
}

function SectionLead({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">{children}</p>;
}

function DataNote({ meta, label }: { meta: StatsDatasetMeta; label: string }) {
  if (meta.mode === "demo-fallback") {
    return <p className="mt-4 text-xs text-warning">Fuente no disponible para {label}. No se muestran datos inventados.</p>;
  }
  if (meta.isPartial) {
    return <p className="mt-4 text-xs text-text-secondary"><span className="text-warning">Muestra parcial:</span> {meta.loaded} de {meta.total || "?"} registros cargados. Los totales y rankings pueden quedar incompletos.</p>;
  }
  return null;
}

function KpiMain({ label, value, detail, icon, accent, available, note }: { label: string; value: string; detail: string; icon: React.ReactNode; accent: string; available: boolean; note?: string }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.025] p-5 sm:p-6 backdrop-blur-sm">
      <div className={`absolute -right-8 -top-8 h-32 w-32 rounded-full blur-2xl ${accent}`} aria-hidden="true" />
      <div className="relative flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-secondary">{label}</p>
          <p className="mt-4 font-display text-5xl font-semibold tracking-tight text-text-primary sm:text-6xl">{available ? value : "—"}</p>
          <p className="mt-3 max-w-xs text-sm leading-relaxed text-text-secondary">{detail}</p>
          {note ? <p className="mt-2 text-[11px] text-text-secondary/70">{note}</p> : null}
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-text-secondary">{icon}</div>
      </div>
    </div>
  );
}

function KpiCompact({ label, value, detail, color }: { label: string; value: string; detail: string; color: string }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-surface/60 px-4 py-4">
      <div className="flex items-center gap-2">
        <span className={`h-1.5 w-1.5 rounded-full ${color}`} aria-hidden="true" />
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-secondary">{label}</p>
      </div>
      <p className="mt-3 font-display text-3xl font-semibold tracking-tight text-text-primary">{value}</p>
      <p className="mt-2 text-xs leading-relaxed text-text-secondary">{detail}</p>
    </div>
  );
}

function MetricBarList({ items, total, color, maxItems = 8 }: { items: StatItem[]; total: number; color: string; maxItems?: number }) {
  const rows = items.slice(0, maxItems);
  if (rows.length === 0) return <p className="py-8 text-sm text-text-secondary">No hay datos disponibles.</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="space-y-3">
      {rows.map((row) => {
        const width = (row.value / max) * 100;
        return (
          <div key={row.label}>
            <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate text-text-primary/90">{row.label}</span>
              <span className="shrink-0 tabular-nums text-text-secondary">
                <span className="text-text-primary/90">{row.value}</span>
                <span className="ml-1.5 text-[11px] text-text-secondary/70">{pctLabel(row.value, total)}</span>
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-white/[0.05]">
              <div className="h-full rounded-full" style={{ width: `${Math.max(width, row.value > 0 ? 2 : 0)}%`, backgroundColor: color }} aria-hidden="true" />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function SeverityPills({ items, total }: { items: StatItem[]; total: number }) {
  if (items.length === 0) return <p className="py-8 text-sm text-text-secondary">No hay datos disponibles.</p>;
  const colors: Record<string, string> = { "Crítica": "#EF4444", "Moderada": "#F59E0B", "Leve": "#60A5FA", "Información": "#94A3B8", "Sin dato": "#6B7280" };
  return (
    <div className="space-y-4">
      <div className="flex h-3 overflow-hidden rounded-full bg-white/[0.05]" aria-label="Distribución por severidad">
        {items.map((it) => (
          <div key={it.label} style={{ width: `${total > 0 ? (it.value / total) * 100 : 0}%`, backgroundColor: colors[it.label] ?? "#6B7280" }} className="min-w-0" title={`${it.label}: ${it.value} (${pctLabel(it.value, total)})`} />
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((it) => (
          <div key={it.label} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.05] bg-white/[0.02] px-3 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colors[it.label] ?? "#6B7280" }} aria-hidden="true" />
              <span className="truncate text-sm text-text-primary/90">{it.label}</span>
            </div>
            <div className="shrink-0 text-right">
              <span className="font-display text-lg font-semibold tabular-nums text-text-primary">{it.value}</span>
              <span className="ml-1.5 text-[11px] text-text-secondary">{pctLabel(it.value, total)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CategoryGrid({ items, total }: { items: StatItem[]; total: number }) {
  if (items.length === 0) return <p className="py-8 text-sm text-text-secondary">No hay datos disponibles.</p>;
  const palette = ["#FF6B35","#F59E0B","#60A5FA","#A78BFA","#34D399","#F87171","#94A3B8","#6B7280"];
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {items.map((item, i) => (
        <div key={item.label} className="rounded-xl border border-white/[0.05] bg-white/[0.02] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-text-primary/90">{item.label}</p>
              <p className="mt-1 text-[11px] text-text-secondary">{pctLabel(item.value, total)} del total</p>
            </div>
            <p className="font-display text-2xl font-semibold tabular-nums text-text-primary">{item.value}</p>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
            <div className="h-full rounded-full" style={{ width: `${(item.value / max) * 100}%`, backgroundColor: palette[i % palette.length] }} aria-hidden="true" />
          </div>
        </div>
      ))}
    </div>
  );
}

function SplitBar({ fixed, section, total }: { fixed: number; section: number; total: number }) {
  const fixedPct = total > 0 ? (fixed / total) * 100 : 0;
  const sectionPct = total > 0 ? (section / total) * 100 : 0;
  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-secondary">Radares fijos</p>
          <p className="mt-2 font-display text-4xl font-semibold tracking-tight text-text-primary">{fixed}</p>
          <p className="mt-1 text-sm text-text-secondary">{pctLabel(fixed, total)}</p>
        </div>
        <div className="pb-2 text-text-secondary/40">/</div>
        <div className="text-right">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-secondary">Tramos de velocidad media</p>
          <p className="mt-2 font-display text-4xl font-semibold tracking-tight text-text-primary">{section}</p>
          <p className="mt-1 text-sm text-text-secondary">{pctLabel(section, total)}</p>
        </div>
      </div>
      <div className="flex h-4 overflow-hidden rounded-full bg-white/[0.05]">
        <div className="h-full bg-[#A78BFA]" style={{ width: `${fixedPct}%` }} aria-hidden="true" />
        <div className="h-full bg-[#2DD4B6]" style={{ width: `${sectionPct}%` }} aria-hidden="true" />
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-text-secondary">
        <span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[#A78BFA]" aria-hidden="true" />Radares fijos (punto concreto)</span>
        <span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[#2DD4B6]" aria-hidden="true" />Tramos de velocidad media (recorrido)</span>
      </div>
    </div>
  );
}

function CuriosityCard({ title, value, detail, available }: { title: string; value: string; detail: string; available: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/[0.07] bg-surface/60 p-5">
      <div className="absolute right-0 top-0 h-24 w-24 translate-x-6 -translate-y-6 rounded-full bg-brand/[0.06] blur-2xl" aria-hidden="true" />
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">{title}</p>
      <p className="mt-4 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">{available ? value : "—"}</p>
      <p className="mt-3 text-sm leading-relaxed text-text-secondary">{detail}</p>
      {!available && <p className="mt-3 text-[11px] text-warning/90">Dato no disponible con la carga actual.</p>}
    </div>
  );
}

export function StatsView({ stats, generatedAt, sourceStatus, sourceStatusError, mapPoints = [], waking }: { stats: TrafficStats; generatedAt: string; sourceStatus: SourceStatus[]; sourceStatusError?: string; mapPoints?: StatsMapPoint[]; waking?: boolean }) {
  const incidentSource = sourceByKey(sourceStatus, "dgt_incidents_v37");
  const cameraSource = sourceByKey(sourceStatus, "dgt_cameras_v37");
  const radarSource = sourceByKey(sourceStatus, "dgt_radars_v1");

  const incidentsTotal = stats.incidents.total;
  const camerasTotal = stats.cameras.total;
  const controlsTotal = stats.controls.total;
  const incidentsAvailable = stats.incidents.meta.mode === "live";
  const camerasAvailable = stats.cameras.meta.mode === "live";
  const controlsAvailable = stats.controls.meta.mode === "live";

  const featuredValue = incidentsAvailable ? String(incidentsTotal) : camerasAvailable ? String(camerasTotal) : controlsAvailable ? String(controlsTotal) : "—";
  const featuredLabel = incidentsAvailable ? "incidencias vigentes cargadas" : camerasAvailable ? "cámaras publicadas en catálogo" : controlsAvailable ? "controles publicados" : "datos no disponibles";
  const featuredDetail = incidentsAvailable
    ? "Foto actual de incidencias cargadas en esta consulta. No es un histórico acumulado ni una serie temporal."
    : "No se pudo cargar el conjunto principal en esta consulta. Los bloques muestran solo datos disponibles.";

  const provincesWithSurveillance = (stats.cameras.meta.isComplete && stats.controls.meta.isComplete)
    ? String(new Set([...stats.cameras.byProvince, ...stats.controls.byProvince].map((x) => x.label.toLowerCase()).filter((x) => x && x !== "sin dato")).size)
    : "—";

  return (
    <div className="mx-auto max-w-[1600px] space-y-10 px-4 py-5 sm:px-6 sm:py-8">
      <BackendRecovery enabled={!!waking} message="El servicio de datos se está iniciando. Las estadísticas se cargarán automáticamente cuando esté disponible." />
      {/* HERO */}
      <section className="relative overflow-hidden rounded-[30px] border border-white/[0.08] bg-[#0A1017] shadow-[0_20px_80px_rgba(0,0,0,0.35)]">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_80%_20%,rgba(255,107,53,0.18),transparent_60%),radial-gradient(ellipse_50%_50%_at_10%_90%,rgba(76,201,255,0.10),transparent_55%)]" aria-hidden="true" />
        <div className="pointer-events-none absolute inset-0 opacity-[0.10]" style={{backgroundImage:'linear-gradient(rgba(255,255,255,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.05) 1px, transparent 1px)', backgroundSize:'48px 48px'}} aria-hidden="true" />
        <div className="relative grid gap-8 px-6 py-7 sm:px-8 sm:py-9 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div>
            <SectionEyebrow>Datos de movilidad y seguridad vial</SectionEyebrow>
            <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight text-text-primary sm:text-5xl lg:text-6xl">
              Lo que ocurre en <span className="text-brand">nuestras carreteras</span>
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-text-secondary sm:text-lg">
              Una lectura clara de los datos publicados por las fuentes integradas en Nomecontroles: incidencias, cámaras y controles de velocidad. Sin históricos inventados ni cifras simuladas.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3 text-xs text-text-secondary">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Consulta: {fmtDate(generatedAt)}
              </span>
              <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5">
                <Activity className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                Foto actual · datos oficiales DGT
              </span>
            </div>
          </div>
          <div className="lg:justify-self-end">
            <div className="max-w-sm rounded-2xl border border-white/[0.08] bg-black/20 p-5 backdrop-blur-sm">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-secondary">Cifra protagonista</p>
              <div className="mt-3 flex items-end gap-3">
                <span className="font-display text-6xl font-semibold tracking-tight text-text-primary">{featuredValue}</span>
                <span className="mb-2 text-sm leading-snug text-text-secondary">{featuredLabel}</span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-text-secondary">{featuredDetail}</p>
            </div>
          </div>
        </div>
      </section>

      {sourceStatusError && (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/20 bg-warning/[0.06] px-4 py-3.5 text-sm text-text-secondary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span><span className="font-medium text-text-primary">Estado de fuentes no disponible.</span> No se ha podido confirmar la actualización en este momento.</span>
        </div>
      )}

      {/* SOURCE FRESHNESS */}
      <section aria-labelledby="freshness-heading" className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <SectionEyebrow>Confianza del dato</SectionEyebrow>
            <h2 id="freshness-heading" className="mt-2 font-display text-xl font-semibold tracking-tight text-text-primary">Frescura por fuente</h2>
          </div>
          <p className="max-w-md text-xs leading-relaxed text-text-secondary">Cada bloque usa su propia fuente. La hora de esta consulta es distinta de la última lectura correcta del origen.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <SourcePill label="Incidencias DGT" source={incidentSource} meta={stats.incidents.meta} />
          <SourcePill label="Cámaras DGT" source={cameraSource} meta={stats.cameras.meta} />
          <SourcePill label="Radares y tramos DGT" source={radarSource} meta={stats.controls.meta} />
        </div>
      </section>

      {/* KPI MOSAIC */}
      <section aria-labelledby="kpis-heading" className="space-y-5">
        <div>
          <SectionEyebrow>Resumen</SectionEyebrow>
          <SectionTitle>La red, en cifras</SectionTitle>
          <SectionLead>Foto actual calculada a partir de los datos cargados en esta consulta. Incidencias, cámaras y controles son universos distintos (no se suman entre sí).</SectionLead>
        </div>
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <KpiMain
              label="Incidencias vigentes"
              value={String(incidentsTotal)}
              detail="Incidencias únicas tras consolidar registros repetidos de una misma situación. Foto del momento de consulta, no acumulado histórico."
              icon={<AlertTriangle className="h-5 w-5" />}
              accent="bg-warning/20"
              available={incidentsAvailable}
              note={stats.incidents.meta.isPartial ? `Muestra parcial: ${stats.incidents.meta.loaded}/${stats.incidents.meta.total || "?"}` : undefined}
            />
          </div>
          <div className="lg:col-span-7">
            <KpiMain
              label="Controles publicados"
              value={String(controlsTotal)}
              detail={`${stats.controls.fixed} radares fijos y ${stats.controls.section} tramos de velocidad media publicados por DGT.`}
              icon={<Gauge className="h-5 w-5" />}
              accent="bg-brand/20"
              available={controlsAvailable}
              note="Localizaciones publicadas; no implica actividad operativa."
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:col-span-12 xl:grid-cols-4">
            <KpiCompact label="Cámaras (catálogo)" value={camerasAvailable ? String(camerasTotal) : "—"} detail="Cámaras de tráfico en el catálogo DGT cargado." color="bg-information" />
            <KpiCompact label="Radares fijos" value={controlsAvailable ? String(stats.controls.fixed) : "—"} detail="Puntos concretos publicados (tipo fijo)." color="bg-[#A78BFA]" />
            <KpiCompact label="Tramos velocidad media" value={controlsAvailable ? String(stats.controls.section) : "—"} detail="Tramos publicados (tipo lineal)." color="bg-[#2DD4B6]" />
            <KpiCompact label="Provincias con vigilancia" value={provincesWithSurveillance} detail="Provincias con al menos una cámara o control publicado (catálogos completos)." color="bg-success" />
          </div>
        </div>
      </section>

      {/* INCIDENTS */}
      <section aria-labelledby="incidents-heading" className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <SectionEyebrow>Incidencias vigentes</SectionEyebrow>
            <SectionTitle>Qué está pasando en la red</SectionTitle>
            <SectionLead>Distribución de las incidencias cargadas en esta consulta por severidad, tipo y vías/provincias con más presencia. No es histórico.</SectionLead>
          </div>
          <div className="text-xs text-text-secondary">
            {incidentsAvailable ? <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5"><span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />{incidentsTotal} incidencias cargadas</span> : <span className="inline-flex items-center gap-2 rounded-full border border-warning/20 bg-warning/[0.06] px-3 py-1.5 text-warning">Fuente no disponible</span>}
          </div>
        </div>
        <DataNote meta={stats.incidents.meta} label="incidencias" />

        <div className="grid gap-5 xl:grid-cols-12">
          <div className="rounded-3xl border border-white/[0.07] bg-surface/40 p-5 sm:p-6 xl:col-span-5">
            <div className="mb-5">
              <p className="text-sm font-medium text-text-primary">Severidad</p>
              <p className="mt-1 text-xs text-text-secondary">Proporción sobre el total de incidencias cargadas ({incidentsTotal}).</p>
            </div>
            {incidentsAvailable ? <SeverityPills items={stats.incidents.bySeverity} total={incidentsTotal} /> : <p className="py-8 text-sm text-text-secondary">No hay datos de incidencias disponibles.</p>}
          </div>

          <div className="rounded-3xl border border-white/[0.07] bg-surface/40 p-5 sm:p-6 xl:col-span-7">
            <div className="mb-5 flex items-end justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-text-primary">Tipos de incidencia</p>
                <p className="mt-1 text-xs text-text-secondary">Categorías normalizadas (valores desconocidos agrupados como “Sin dato”).</p>
              </div>
            </div>
            {incidentsAvailable ? <CategoryGrid items={stats.incidents.byCategory} total={incidentsTotal} /> : <p className="py-8 text-sm text-text-secondary">No hay datos de incidencias disponibles.</p>}
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-3xl border border-white/[0.07] bg-surface/40 p-5 sm:p-6">
            <div className="mb-5">
              <p className="text-sm font-medium text-text-primary">Vías con más incidencias</p>
              <p className="mt-1 text-xs text-text-secondary">Top 8 por número de incidencias cargadas. {stats.incidents.uniqueRoads > 0 ? `${stats.incidents.uniqueRoads} vías distintas.` : ""}</p>
            </div>
            {incidentsAvailable ? <MetricBarList items={stats.incidents.topRoads} total={incidentsTotal} color="#FF6B35" maxItems={8} /> : <p className="py-8 text-sm text-text-secondary">No hay datos disponibles.</p>}
          </div>
          <div className="rounded-3xl border border-white/[0.07] bg-surface/40 p-5 sm:p-6">
            <div className="mb-5">
              <p className="text-sm font-medium text-text-primary">Provincias con más incidencias</p>
              <p className="mt-1 text-xs text-text-secondary">Top 8 por incidencias cargadas. {stats.incidents.uniqueProvinces > 0 ? `${stats.incidents.uniqueProvinces} provincias.` : ""}</p>
            </div>
            {incidentsAvailable ? <MetricBarList items={stats.incidents.byProvince} total={incidentsTotal} color="#60A5FA" maxItems={8} /> : <p className="py-8 text-sm text-text-secondary">No hay datos disponibles.</p>}
          </div>
        </div>

        {/* Honest historical note */}
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-4 text-sm text-text-secondary">
          <div className="flex items-start gap-3">
            <BarChart3 className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
            <p><span className="font-medium text-text-primary">Sobre la evolución temporal.</span> Esta página muestra una foto actual de los datos cargados en la consulta. No se representa una serie histórica porque no se dispone de un histórico temporal agregado fiable en esta vista; mostrar una evolución inventada sería engañoso.</p>
          </div>
        </div>
      </section>

      {/* MAP / GEO DISTRIBUTION */}
      <section aria-labelledby="geo-heading" className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <SectionEyebrow>Distribución geográfica</SectionEyebrow>
            <SectionTitle>Dónde se concentra la actividad</SectionTitle>
            <SectionLead>Elementos con coordenadas disponibles (incidencias, cámaras y controles) sobre mapa. Solo se representan puntos/geometrías reales publicadas; no se deducen ubicaciones.</SectionLead>
          </div>
        </div>
        {mapPoints.length > 0 ? (
          <StatsMapClient points={mapPoints} />
        ) : (
          <div className="rounded-3xl border border-white/[0.07] bg-surface/40 px-5 py-10 text-center text-sm text-text-secondary">
            <MapPinned className="mx-auto mb-3 h-6 w-6 text-text-secondary/60" aria-hidden />
            No hay puntos con coordenadas disponibles para mostrar en el mapa.
          </div>
        )}
        <p className="text-xs text-text-secondary">El mapa muestra únicamente registros con geometría/coordenadas en la carga actual. La ausencia de un punto no implica ausencia de elemento.</p>
      </section>

      {/* CAMERAS & CONTROLS */}
      <section aria-labelledby="catalogs-heading" className="space-y-5">
        <div>
          <SectionEyebrow>Catálogos publicados</SectionEyebrow>
          <SectionTitle>Vigilancia y control</SectionTitle>
          <SectionLead>Dos catálogos independientes (cámaras y controles de velocidad). No se mezclan entre sí ni con incidencias.</SectionLead>
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-3xl border border-white/[0.07] bg-surface/40 p-5 sm:p-6">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-text-primary">Cámaras por provincia</p>
                <p className="mt-1 text-xs text-text-secondary">Top 8 provincias por cámaras publicadas en catálogo. {stats.cameras.uniqueProvinces > 0 ? `${stats.cameras.uniqueProvinces} provincias.` : ""}</p>
              </div>
              <span className="rounded-full border border-information/20 bg-information/[0.08] px-2.5 py-1 text-[11px] font-medium text-information">Catálogo</span>
            </div>
            {camerasAvailable ? <MetricBarList items={stats.cameras.byProvince} total={camerasTotal} color="#4CC9FF" maxItems={8} /> : <p className="py-8 text-sm text-text-secondary">No hay datos de cámaras disponibles.</p>}
            <DataNote meta={stats.cameras.meta} label="cámaras" />
            <Link href="/camaras" className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-brand hover:text-brand-soft">Explorar cámaras <ArrowRight className="h-4 w-4" aria-hidden /></Link>
          </div>

          <div className="rounded-3xl border border-white/[0.07] bg-surface/40 p-5 sm:p-6">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-text-primary">Controles de velocidad</p>
                <p className="mt-1 text-xs text-text-secondary">Radares fijos y tramos de velocidad media publicados por DGT (catálogos distintos dentro del mismo origen).</p>
              </div>
              <span className="rounded-full border border-brand/20 bg-brand/[0.08] px-2.5 py-1 text-[11px] font-medium text-brand">Catálogo</span>
            </div>
            {controlsAvailable ? <SplitBar fixed={stats.controls.fixed} section={stats.controls.section} total={controlsTotal} /> : <p className="py-8 text-sm text-text-secondary">No hay datos de controles disponibles.</p>}
            <div className="mt-6">
              <p className="mb-3 text-xs font-medium uppercase tracking-[0.12em] text-text-secondary">Provincias con más controles publicados</p>
              {controlsAvailable ? <MetricBarList items={stats.controls.byProvince} total={controlsTotal} color="#A78BFA" maxItems={5} /> : <p className="py-4 text-sm text-text-secondary">No hay datos disponibles.</p>}
            </div>
            <DataNote meta={stats.controls.meta} label="radares y tramos" />
            <Link href="/controles" className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-brand hover:text-brand-soft">Explorar radares y tramos <ArrowRight className="h-4 w-4" aria-hidden /></Link>
          </div>
        </div>
      </section>

      {/* CURIOSITIES / HIGHLIGHTS */}
      <section aria-labelledby="highlights-heading" className="space-y-5">
        <div>
          <SectionEyebrow>Lecturas destacadas</SectionEyebrow>
          <SectionTitle>Señales rápidas</SectionTitle>
          <SectionLead>Indicadores derivados de los datos cargados. Solo se muestran como concluyentes cuando el catálogo correspondiente está completo.</SectionLead>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {stats.curiosities.map((c) => (
            <CuriosityCard key={c.id} title={c.title} value={c.value} detail={c.detail} available={c.available} />
          ))}
        </div>
      </section>

      <p className="pb-2 text-center text-xs leading-relaxed text-text-secondary">
        Estadísticas calculadas a partir de datos cargados en esta consulta (DGT). No son histórico acumulado salvo que se indique expresamente.{" "}
        <Link href="/incidencias" className="text-text-primary/80 underline decoration-white/20 underline-offset-2 hover:text-brand">Incidencias</Link>
        {" · "}
        <Link href="/mapa" className="text-text-primary/80 underline decoration-white/20 underline-offset-2 hover:text-brand">Mapa</Link>
      </p>
    </div>
  );
}
