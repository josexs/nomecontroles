import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MapPin, ShieldCheck } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { DemoDataBanner, LifecycleBadge, SeverityBadge } from "@/components/ui/status";
import { getIncidentById } from "@/lib/api";
import { incidents as demoIncidents } from "@/data/demo";
import { formatCategory, formatStatus } from "@/lib/utils";
import type { Incident } from "@/types/traffic";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  return {
    title: `Incidencia ${id}`,
    description: "Detalle de incidencia de tráfico en Nomecontroles.",
    alternates: { canonical: `/incidencias/${id}` },
  };
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-[0.12em] text-text-secondary">{label}</dt>
      <dd className="mt-1 text-sm text-text-primary">{value}</dd>
    </div>
  );
}

export default async function IncidentDetailPage({ params }: PageProps) {
  const { id } = await params;
  const decoded = decodeURIComponent(id);

  let incident: Incident | null = null;
  let mode: "live" | "demo-fallback" = "live";
  let error: string | undefined;

  const result = await getIncidentById(decoded);
  // 404 from a reachable API means "does not exist": never substitute demo data.
  if (result.mode === "live" && !result.item) notFound();

  if (result.mode === "live" && result.item) {
    incident = result.item;
    mode = "live";
  } else {
    mode = "demo-fallback";
    error = result.error;
    incident = demoIncidents.find((i) => i.id === decoded) ?? null;
  }

  if (!incident) {
    notFound();
  }

  const isDemo = mode === "demo-fallback";
  const g = incident.geometry;
  const coords =
    g?.type === "Point" && Array.isArray(g.coordinates)
      ? (g.coordinates as number[])
      : g?.type === "LineString" && Array.isArray(g.coordinates) && Array.isArray(g.coordinates[0])
        ? (g.coordinates[0] as number[])
        : null;

  return (
    <div className="mx-auto max-w-[1200px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div>
        <Link href="/incidencias" className="inline-flex items-center gap-2 text-sm text-text-secondary hover:text-text-primary">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver a incidencias
        </Link>
        <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Detalle de incidencia</p>
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
          {incident.road} · {incident.title}
        </h1>
        <p className="mt-2 text-sm text-text-secondary">{incident.location || incident.province || "Ubicación no disponible"}</p>
      </div>

      {isDemo ? (
        <DemoDataBanner message={`Mostrando ficha de demostración${error ? " (backend no disponible)" : ""}. No representa una incidencia real en vivo.`} />
      ) : (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          <span>Dato obtenido del backend (fuente DGT normalizada). Frescura: <span className="text-text-primary">{incident.freshness}</span>.</span>
        </div>
      )}

      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex rounded-md border border-border bg-surface-raised px-2 py-1 font-display text-xs font-semibold text-text-primary">{incident.road}</span>
              <span className="text-xs text-text-secondary">{formatCategory(incident.category)}</span>
              <span className="text-xs text-text-secondary">· {formatStatus(incident.status)}</span>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-text-secondary">{incident.description || "Sin descripción adicional."}</p>
          </div>
          <div className="flex items-center gap-2">
            {incident.lifecycle ? <LifecycleBadge lifecycle={incident.lifecycle} /> : null}
            <SeverityBadge severity={incident.severity} />
          </div>
        </div>
        <dl className="grid gap-4 px-4 py-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-3">
          <Field label="Provincia" value={incident.province || "—"} />
          <Field label="Municipio" value={incident.municipality || "—"} />
          <Field label="Comunidad autónoma" value={incident.autonomousCommunity || "—"} />
          <Field label="Dirección" value={incident.direction || "—"} />
          <Field label="Inicio" value={formatDate(incident.startAt || incident.reportedAt)} />
          <Field label="Fin previsto" value={formatDate(incident.endAt)} />
          <Field label="Actualizado" value={formatDate(incident.updatedAt)} />
          <Field label="Observado (ingesta)" value={formatDate(incident.observedAt)} />
          <Field
            label="Detectada"
            value={incident.firstSeenAt ? formatDate(incident.firstSeenAt) : incident.reportedAt ? `${formatDate(incident.reportedAt)} (reporte aprox.)` : "—"}
          />
          {incident.resolvedAt ? <Field label="Resuelta" value={formatDate(incident.resolvedAt)} /> : null}
          <Field label="Fuente" value={incident.source?.name || "—"} />
          <Field label="Severidad (fuente)" value={String(incident.severity)} />
          <Field label="ID fuente" value={incident.id} />
          <Field label="Geometría" value={g ? `${g.type}${coords ? ` (${coords[1]?.toFixed?.(4)}, ${coords[0]?.toFixed?.(4)})` : ""}` : "No disponible"} />
        </dl>
        <div className="border-t border-border px-4 py-3 sm:px-5">
          <div className="flex flex-wrap gap-3 text-sm">
            <Link href="/incidencias" className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-text-secondary hover:bg-surface-raised">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver al listado
            </Link>
            {g && (
              <Link href="/mapa" className="inline-flex items-center gap-2 rounded-lg bg-brand px-3 py-2 font-semibold text-[#11161C] hover:bg-brand-soft">
                <MapPin className="h-4 w-4" aria-hidden="true" /> Ver en mapa
              </Link>
            )}
          </div>
          <p className="mt-3 text-xs text-text-secondary">
            {isDemo ? "Ficha de demostración." : "La clasificación (categoría/severidad) es un mapeo conservador desde DATEX2; cuando la fuente no aporta severidad se muestra \"Sin datos\"."}
          </p>
        </div>
      </Panel>
    </div>
  );
}
