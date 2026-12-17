import { AlertTriangle, Gauge, Route, ShieldCheck, Clock, TrendingUp, Info, Activity } from "lucide-react";
import { describeSourceFreshness } from "@/lib/freshness";
import type { SourceStatus } from "@/lib/api";
import type { StatItem, TrafficStats, StatsDatasetMeta } from "@/lib/stats";
import { StatsMapClient } from "@/features/stats/stats-map-client";
import type { StatsMapPoint } from "@/features/stats/stats-map";

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "Sin dato";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Sin dato";
  return d.toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" });
}

function fmtDateShort(iso: string | null | undefined): string {
  if (!iso) return "sin registro";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "sin registro";
  return d.toLocaleString("es-ES", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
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
    <div className="flex items-center gap-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
      <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${freshnessDot(freshness.tone)}`} aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-xs font-medium text-text-primary/90">{label}</p>
        <p className="mt-0.5 text-[11px] text-text-secondary">
          {freshness.label} · lectura correcta: {lastOk ?? "sin registro"}
          {meta.isPartial ? <span className="text-warning"> · parcial</span> : null}
        </p>
      </div>
    </div>
  );
}

function SectionEyebrow({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">{children}</p>;
}

function SectionTitle({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <h2 className={`mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-[2rem] sm:leading-[1.1] ${className}`}>{children}</h2>;
}

function SectionLead({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">{children}</p>;
}

function DataNote({ meta, label }: { meta: StatsDatasetMeta; label: string }) {
  if (meta.mode === "demo-fallback") {
    return <p className="mt-4 text-xs text-warning">Fuente no disponible para {label}. No se muestran datos inventados.</p>;
  }
  if (meta.isPartial) {
    return <p className="mt-4 text-xs text-text-secondary"><span className="text-warning">Muestra parcial:</span> {meta.loaded} de {meta.total || "?"} registros cargados. Los totales/rankings pueden quedar incompletos.</p>;
  }
  return null;
}

function KpiMain({ label, value, detail, icon, accent, available }: { label: string; value: string; detail: string; icon: React.ReactNode; accent: string; available: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-surface p-5 sm:p-6">
      <div className={`absolute -right-8 -top-8 h-32 w-32 rounded-full blur-2xl ${accent}`} aria-hidden="true" />
      <div className="relative flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-secondary">{label}</p>
          <p className="mt-4 font-display text-5xl font-semibold tracking-tight text-text-primary sm:text-6xl">{available ? value : "—"}</p>
          <p className="mt-3 max-w-xs text-sm leading-relaxed text-text-secondary">{detail}</p>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-text-secondary">{icon}</div>
      </div>
    </div>
  );
}

function KpiCompact({ label, value, detail, color }: { label: string; value: string; detail: string; color: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface/70 px-4 py-4">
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
          <div key={row.label} className="group">
            <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate text-text-primary/90">{row.label}</span>
              <span className="shrink-0 tabular-nums text-text-secondary">
                <span className="text-text-primary/90">{row.value}</span>
                <span className="ml-1.5 text-[11px] text-text-secondary/70">{pctLabel(row.value, total)}</span>
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-white/[0.05]">
              <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(width, row.value > 0 ? 2 : 0)}%`, backgroundColor: color }} aria-hidden="true" />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function SeverityPills({ items, total }: { items: StatItem[]; total: number }) {
  if (items.length === 0) return <p className="py-8 text-sm text-text-secondary">No hay datos disponibles.</p>;
  const colors: Record<string, string> = { Crítica: "#EF4444", Moderada: "#F59E0B", Leve: "#60A5FA", Información: "#94A3B8", "Sin dato": "#6B7280" };
  return (
    <div className="space-y-4">
      <div className="flex h-3 overflow-hidden rounded-full bg-white/[0.05]">
        {items.map((it) => (
          <div key={it.label} style={{ width: `${total > 0 ? (it.value / total) * 100 : 0}%`, backgroundColor: colors[it.label] ?? "#6B7280" }} className="min-w-0" title={`${it.label}: ${it.value}`} />
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((it) => (
          <div key={it.label} className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-3">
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
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-secondary">Tramos velocidad media</p>
          <p className="mt-2 font-display text-4xl font-semibold tracking-tight text-text-primary">{section}</p>
          <p className="mt-1 text-sm text-text-secondary">{pctLabel(section, total)}</p>
        </div>
      </div>
      <div className="flex h-4 overflow-hidden rounded-full bg-white/[0.05]">
        <div className="h-full bg-brand" style={{ width: `${fixedPct}%` }} aria-hidden="true" />
        <div className="h-full bg-[#34D399]" style={{ width: `${sectionPct}%` }} aria-hidden="true" />
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-text-secondary">
        <span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-brand" aria-hidden="true" />Radares fijos</span>
        <span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[#34D399]" aria-hidden="true" />Tramos de velocidad media</span>
      </div>
    </div>
  );
}

function CuriosityCard({ title, value, detail, available, index }: { title: string; value: string; detail: string; available: boolean; index: number }) {
  const big = index === 0 || index === 4;
  return (
    <div className={`group relative overflow-hidden rounded-2xl border border-border bg-surface p-5 ${big ? "md:col-span-2 xl:col-span-1" : ""}`}>
      <div className="absolute right-0 top-0 h-24 w-24 translate-x-6 -translate-y-6 rounded-full bg-brand/[0.06] blur-2xl transition-transform duration-500 group-hover:scale-125" aria-hidden="true" />
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">{title}</p>
      <p className={`mt-4 font-display font-semibold tracking-tight text-text-primary ${big ? "text-3xl sm:text-4xl" : "text-2xl sm:text-3xl"}`}>{available ? value : "—"}</p>
      <p className="mt-3 text-sm leading-relaxed text-text-secondary">{detail}</p>
      {!available && <p className="mt-3 text-[11px] text-warning/90">Dato no disponible con la carga actual.</p>}
    </div>
  );
}

export function StatsView({ stats, generatedAt, sourceStatus, sourceStatusError, mapPoints = [] }: { stats: TrafficStats; generatedAt: string; sourceStatus: SourceStatus[]; sourceStatusError?: string; mapPoints?: StatsMapPoint[] }) {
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
  const featuredLabel = incidentsAvailable ? "incidencias vigentes ahora mismo" : camerasAvailable ? "cámaras publicadas" : "elementos publicados";
  const featuredDetail = incidentsAvailable
    ? "Foto actual de incidencias activas cargadas desde la DGT. No es un histórico acumulado."
    : "Foto actual calculada a partir de los datos oficiales cargados.";

  return (
    <div className="mx-auto max-w-[1600px] space-y-10 px-4 py-5 sm:px-6 sm:py-8">
      {/* HERO */}
      <section className="relative overflow-hidden rounded-[28px] border border-border bg-[#0E1319]">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_80%_20%,rgba(255,107,53,0.18),transparent_60%),radial-gradient(ellipse_50%_50%_at_10%_90%,rgba(96,165,250,0.10),transparent_55%)]" aria-hidden="true" />
        <div className="absolute inset-y-0 right-0 hidden w-1/2 lg:block" aria-hidden="true">
          <svg viewBox="0 0 600 400" className="h-full w-full opacity-[0.22]" preserveAspectRatio="xMaxYMid slice">
            <defs>
              <linearGradient id="hg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#FF6B35"/><stop offset="100%" stopColor="#FF6B35" stopOpacity="0"/></linearGradient>
            </defs>
            {[0,1,2,3,4,5,6].map((i) => <path key={i} d={`M ${-50+i*50} 420 C ${120+i*40} 300, ${220+i*30} 220, ${340+i*20} 160 S ${520+i*10} 40, ${680} ${-20-i*10}`} fill="none" stroke="url(#hg)" strokeWidth="1.2" />)}
            {[{x:420,y:120,r:4},{x:510,y:210,r:3},{x:340,y:260,r:5},{x:560,y:90,r:3},{x:260,y:320,r:3}].map((p,i)=>(
              <g key={i}><circle cx={p.x} cy={p.y} r={p.r} fill="#FF6B35"/><circle cx={p.x} cy={p.y} r={p.r*3} fill="none" stroke="#FF6B35" strokeOpacity="0.35"/></g>
            ))}
          </svg>
        </div>
        <div className="relative grid gap-8 px-6 py-7 sm:px-8 sm:py-9 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div>
            <SectionEyebrow>Datos y contexto</SectionEyebrow>
            <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight text-text-primary sm:text-5xl lg:text-6xl">
              Estadísticas <span className="text-brand">del tráfico</span>
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-text-secondary sm:text-lg">
              Una lectura visual del estado actual de las carreteras: incidencias, vigilancia y distribución geográfica. Sin históricos inventados.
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
        <div className="flex items-start gap-3 rounded-xl border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span><span className="font-medium text-text-primary">Estado de fuentes no disponible:</span> {sourceStatusError}</span>
        </div>
      )}

      {/* SOURCE FRESHNESS */}
      <section aria-labelledby="freshness-heading" className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <SectionEyebrow>Confianza del dato</SectionEyebrow>
            <h2 id="freshness-heading" className="mt-2 font-display text-xl font-semibold tracking-tight text-text-primary">Frescura por fuente</h2>
          </div>
          <p className="max-w-md text-xs leading-relaxed text-text-secondary">Última lectura correcta del origen (DGT). La hora de consulta de esta página es distinta de la última lectura correcta.</p>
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
          <SectionLead>Una foto actual del sistema: lo que está pasando, lo que vigila la red y cuánto territorio cubre.</SectionLead>
        </div>
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <KpiMain
              label="Incidencias vigentes"
              value={String(incidentsTotal)}
              detail="Incidencias activas cargadas ahora mismo. Refleja la situación actual, no un acumulado histórico."
              icon={<AlertTriangle className="h-5 w-5" />}
              accent="bg-warning/20"
              available={incidentsAvailable}
            />
          </div>
          <div className="lg:col-span-7">
            <KpiMain
              label="Radares y tramos publicados"
              value={String(controlsTotal)}
              detail={`${stats.controls.fixed} radares fijos y ${stats.controls.section} tramos de velocidad media publicados por DGT.`}
              icon={<Gauge className="h-5 w-5" />}
              accent="bg-brand/20"
              available={controlsAvailable}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:col-span-12 xl:grid-cols-4">
            <KpiCompact label="Cámaras DGT" value={camerasAvailable ? String(camerasTotal) : "—"} detail="Cámaras de tráfico en el catálogo cargado." color="bg-brand" />
            <KpiCompact label="Radares fijos" value={controlsAvailable ? String(stats.controls.fixed) : "—"} detail="Localizaciones publicadas (tipo fijo)." color="bg-[#60A5FA]" />
            <KpiCompact label="Tramos velocidad media" value={controlsAvailable ? String(stats.controls.section) : "—"} detail="Tramos publicados (tipo lineal)." color="bg-[#34D399]" />
            <KpiCompact label="Provincias con vigilancia" value={(stats.cameras.meta.isComplete && stats.controls.meta.isComplete) ? String(new Set([...stats.cameras.byProvince, ...stats.controls.byProvince].map(x=>x.label.toLowerCase()).filter(x=>x && x !== 'sin dato')).size) : "—"} detail="Provincias con cámara o radar/tramo publicado." color="bg-success" />
          </div>
        </div>
      </section>

      {/* INCIDENTS */}
      <section aria-labelledby="incidents-heading" className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <SectionEyebrow>Incidencias vigentes</SectionEyebrow>
            <SectionTitle>Qué está pasando en la red</SectionTitle>
            <SectionLead>Distribución real de las incidencias activas cargadas. Cada bloque responde a una pregunta distinta.</SectionLead>
          </div>
          <div className="text-xs text-text-secondary">
            {incidentsAvailable ? <span className="tabular-nums"><span className="font-medium text-text-primary">{incidentsTotal}</span> incidencias · <span className="font-medium text-text-primary">{stats.incidents.uniqueRoads}</span> carreteras</span> : "Fuente no disponible"}
          </div>
        </div>
        <div className="grid gap-5 xl:grid-cols-12">
          <div className="xl:col-span-7 rounded-2xl border border-border bg-surface p-5 sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-text-primary">Por categoría</p>
                <p className="mt-1 text-xs text-text-secondary">¿Qué tipo de problema domina ahora mismo?</p>
              </div>
              <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-text-secondary">Actual</span>
            </div>
            <div className="mt-6">
              <CategoryGrid items={stats.incidents.byCategory} total={incidentsTotal} />
            </div>
            <DataNote meta={stats.incidents.meta} label="incidencias" />
          </div>

          <div className="xl:col-span-5 rounded-2xl border border-border bg-surface p-5 sm:p-6">
            <div>
              <p className="text-sm font-medium text-text-primary">Severidad</p>
              <p className="mt-1 text-xs text-text-secondary">¿Qué tan grave es lo que está ocurriendo?</p>
            </div>
            <div className="mt-6">
              <SeverityPills items={stats.incidents.bySeverity} total={incidentsTotal} />
            </div>
            <DataNote meta={stats.incidents.meta} label="incidencias" />
          </div>

          <div className="xl:col-span-12 rounded-2xl border border-border bg-surface p-5 sm:p-6">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-sm font-medium text-text-primary">Carreteras con más incidencias vigentes</p>
                <p className="mt-1 text-xs text-text-secondary">Dónde se concentra la presión ahora mismo (top 10, por incidencias cargadas).</p>
              </div>
              <p className="text-xs text-text-secondary">Ranking calculado sobre datos cargados</p>
            </div>
            <div className="mt-6 grid gap-x-10 gap-y-3 lg:grid-cols-2">
              <MetricBarList items={stats.incidents.topRoads.slice(0, 10)} total={incidentsTotal} color="#FF6B35" maxItems={10} />
            </div>
            <DataNote meta={stats.incidents.meta} label="incidencias" />
          </div>
        </div>
      </section>

      {/* GEOGRAPHY */}
      <section aria-labelledby="geo-heading" className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <SectionEyebrow>Geografía</SectionEyebrow>
            <SectionTitle>Dónde se concentra la red</SectionTitle>
            <SectionLead>Distribución geográfica real de incidencias, cámaras y radares/tramos publicados. Explora por capa; acércate para ver detalle.</SectionLead>
          </div>
        </div>
        <div className="grid gap-5 xl:grid-cols-12">
          <div className="xl:col-span-8 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-text-primary">Mapa de elementos publicados</p>
                <p className="mt-1 text-xs text-text-secondary">Coordenadas reales DGT. No es un mapa de calor simulado.</p>
              </div>
            </div>
            {mapPoints.length > 0 ? (
              <StatsMapClient points={mapPoints} />
            ) : (
              <div className="flex h-[420px] items-center justify-center rounded-xl border border-border bg-background/30 text-sm text-text-secondary">
                No hay geometrías disponibles para mostrar en el mapa.
              </div>
            )}
          </div>

          <div className="xl:col-span-4 rounded-2xl border border-border bg-surface p-5 sm:p-6">
            <div>
              <p className="text-sm font-medium text-text-primary">Provincias con más cámaras</p>
              <p className="mt-1 text-xs text-text-secondary">Top 10 por catálogo cargado.</p>
            </div>
            <div className="mt-6">
              <MetricBarList items={stats.cameras.byProvince.slice(0, 10)} total={camerasTotal} color="#FF6B35" maxItems={10} />
            </div>
            <DataNote meta={stats.cameras.meta} label="cámaras" />
            <div className="mt-8 border-t border-border pt-6">
              <p className="text-sm font-medium text-text-primary">Provincias con más radares/tramos</p>
              <p className="mt-1 text-xs text-text-secondary">Radares fijos + tramos de velocidad media.</p>
              <div className="mt-5">
                <MetricBarList items={stats.controls.byProvince.slice(0, 8)} total={controlsTotal} color="#60A5FA" maxItems={8} />
              </div>
              <DataNote meta={stats.controls.meta} label="radares y tramos" />
            </div>
          </div>
        </div>
      </section>

      {/* SURVEILLANCE */}
      <section aria-labelledby="network-heading" className="space-y-5">
        <div>
          <SectionEyebrow>Red de vigilancia</SectionEyebrow>
          <SectionTitle>Radares fijos y tramos de velocidad media</SectionTitle>
          <SectionLead>Dos tipos de elemento publicado por DGT, con naturalezas distintas. Aquí se muestran juntos solo para dimensionar el catálogo.</SectionLead>
        </div>
        <div className="grid gap-5 xl:grid-cols-12">
          <div className="xl:col-span-7 rounded-2xl border border-border bg-surface p-5 sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-text-primary">Composición del catálogo publicado</p>
                <p className="mt-1 text-xs text-text-secondary">Proporción real sobre el total cargado.</p>
              </div>
              <div className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-text-secondary tabular-nums">{controlsTotal} total</div>
            </div>
            <div className="mt-8">
              <SplitBar fixed={stats.controls.fixed} section={stats.controls.section} total={controlsTotal} />
            </div>
            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[0.05] bg-white/[0.02] p-4">
                <div className="flex items-center gap-2 text-brand"><ShieldCheck className="h-4 w-4" aria-hidden="true" /><span className="text-xs font-medium uppercase tracking-[0.14em]">Radar fijo</span></div>
                <p className="mt-3 text-sm leading-relaxed text-text-secondary">Localización puntual publicada por DGT. La publicación no confirma actividad operativa ni límite.</p>
              </div>
              <div className="rounded-xl border border-white/[0.05] bg-white/[0.02] p-4">
                <div className="flex items-center gap-2 text-[#34D399]"><Route className="h-4 w-4" aria-hidden="true" /><span className="text-xs font-medium uppercase tracking-[0.14em]">Tramo de velocidad media</span></div>
                <p className="mt-3 text-sm leading-relaxed text-text-secondary">Tramo lineal publicado por DGT (DATEX2). No confirma equipos instalados ni medición activa.</p>
              </div>
            </div>
            <DataNote meta={stats.controls.meta} label="radares y tramos" />
          </div>

          <div className="xl:col-span-5 rounded-2xl border border-border bg-surface p-5 sm:p-6">
            <div>
              <p className="text-sm font-medium text-text-primary">Carreteras con más radares/tramos</p>
              <p className="mt-1 text-xs text-text-secondary">Top 8 carreteras por elementos publicados (fijos + tramos).</p>
            </div>
            <div className="mt-6">
              <MetricBarList items={stats.controls.topRoads.slice(0, 8)} total={controlsTotal} color="#60A5FA" maxItems={8} />
            </div>
            <DataNote meta={stats.controls.meta} label="radares y tramos" />
          </div>
        </div>
      </section>

      {/* CURIOSITIES */}
      <section aria-labelledby="curiosities-heading" className="space-y-5">
        <div>
          <SectionEyebrow>Lecturas rápidas</SectionEyebrow>
          <SectionTitle>Cosas que destacan en la foto actual</SectionTitle>
          <SectionLead>Datos calculados sobre la carga actual. Cuando una fuente está incompleta, la curiosidad se marca como no disponible.</SectionLead>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          {stats.curiosities.map((c, i) => (
            <CuriosityCard key={c.id} title={c.title} value={c.value} detail={c.detail} available={c.available} index={i} />
          ))}
        </div>
      </section>

      {/* HISTORY */}
      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-brand" aria-hidden="true" />
              <p className="text-sm font-medium text-text-primary">Próximamente: evolución temporal</p>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-text-secondary">
              Para mostrar tendencias fiables (día/semana, picos por hora, variación real) hace falta almacenar agregados periódicos. 
              No dibujamos series simuladas ni convertimos la foto actual en histórico.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3 sm:gap-4 lg:min-w-[320px]">
            {["24h", "7 días", "30 días"].map((label) => (
              <div key={label} className="rounded-xl border border-dashed border-white/[0.10] bg-white/[0.02] px-3 py-4 text-center">
                <p className="font-display text-lg font-semibold text-text-secondary/40">—</p>
                <p className="mt-1 text-[11px] uppercase tracking-[0.14em] text-text-secondary/60">{label}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-4 flex items-start gap-2 text-xs text-text-secondary">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Alcance actual: cálculos sobre datos cargados en esta consulta. Los rankings solo se marcan completos cuando la carga está completa.</span>
        </div>
      </section>
    </div>
  );
}
