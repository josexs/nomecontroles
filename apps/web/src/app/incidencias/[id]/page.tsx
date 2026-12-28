import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MapPin, ShieldCheck, AlertTriangle, Info } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { LifecycleBadge, SeverityBadge } from "@/components/ui/status";
import { getIncidentById, withTransientTimeoutRetry } from "@/lib/api";
import { describeSourceFreshness } from "@/lib/freshness";
import { formatCategory, formatSeverity, formatSourceName, formatStatus, formatDirection, formatKilometerText, humanizeIncidentDescription, cn, safeDecodePathParam } from "@/lib/utils";
import { formatDateTime } from "@/lib/date";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const displayId = safeDecodePathParam(id);
  const title = `Incidencia ${displayId}`;
  const description = "Detalle de una incidencia de tráfico en España en Nomecontroles.";
  const url = `/incidencias/${id}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      locale: "es_ES",
      siteName: "Nomecontroles",
      title: `${title} | Nomecontroles`,
      description,
      url,
      images: [
        {
          url: "/og-image.png",
          width: 1200,
          height: 630,
          alt: "Nomecontroles — Información de tráfico en España",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | Nomecontroles`,
      description,
      images: ["/og-image.png"],
    },
  };
}

function formatDate(value: string | null | undefined): string {
  return formatDateTime(value);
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
  const decoded = safeDecodePathParam(id);

  const result = await withTransientTimeoutRetry(() => getIncidentById(decoded), 1);
  // 404 from a reachable API means "does not exist".
  if (result.mode === "live" && !result.item) notFound();
  if (result.mode !== "live" || !result.item) {
    return (
      <div className="mx-auto max-w-[1200px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
        <Link href="/incidencias" className="inline-flex items-center gap-2 text-sm text-text-secondary hover:text-text-primary">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver a incidencias
        </Link>
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>No se pudo cargar la incidencia en este momento. Inténtalo de nuevo más tarde.</span>
        </div>
      </div>
    );
  }

  const incident = result.item;
  const g = incident.geometry;
  const coords =
    g?.type === "Point" && Array.isArray(g.coordinates)
      ? (g.coordinates as number[])
      : g?.type === "LineString" && Array.isArray(g.coordinates) && Array.isArray(g.coordinates[0])
        ? (g.coordinates[0] as number[])
        : null;

  return (
    <div className="mx-auto max-w-[1200px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="space-y-4">
        <Link href="/incidencias" className="inline-flex items-center gap-2 text-sm text-text-secondary transition-colors hover:text-text-primary">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver a incidencias
        </Link>
        <div className="relative overflow-hidden rounded-3xl border border-white/[0.07] bg-[radial-gradient(ellipse_50%_80%_at_0%_0%,rgba(239,68,68,0.10),transparent_55%),linear-gradient(180deg,rgba(17,24,33,0.9),rgba(10,14,19,0.95))] px-5 py-7 sm:px-7">
          <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">
            <span className="h-px w-5 bg-brand/70" aria-hidden />
            Detalle de incidencia
          </p>
          <h1 className="mt-4 font-display text-3xl font-semibold tracking-tight text-text-primary sm:text-4xl">
            <span className="text-brand">{incident.road}</span>
            <span className="mx-2 text-white/20">/</span>
            <span>{humanizeIncidentDescription(incident.title)}</span>
          </h1>
          <p className="mt-3 flex items-center gap-2 text-sm text-text-secondary">
            <MapPin className="h-4 w-4 text-text-secondary/70" aria-hidden />
            {formatKilometerText(incident.location || incident.province || "Ubicación no disponible")}
          </p>
        </div>
      </div>

      {(() => {
        const f = describeSourceFreshness(incident.freshness);
        return (
          <div className={cn(
            "flex items-start gap-3 rounded-lg border px-4 py-3 text-sm text-text-secondary",
            f.isStale ? "border-warning/20 bg-warning/[0.06]" : "border-border bg-surface",
          )}>
            {f.isStale ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            ) : f.isUnavailable ? (
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
            ) : (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            )}
            <span>
              Dato recibido de la DGT y normalizado. Estado de actualización: <span className={f.isStale ? "text-warning font-medium" : f.isUnavailable ? "text-text-secondary font-medium" : "text-text-primary font-medium"}>{f.label}</span>.
              {f.isStale && " Puede estar desactualizado."}
            </span>
          </div>
        );
      })()}

      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-4 sm:px-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex rounded-md border border-brand/20 bg-brand/[0.08] px-2.5 py-1 font-display text-xs font-semibold text-brand">{incident.road}</span>
              <span className="text-xs text-text-secondary">{formatCategory(incident.category)}</span>
              <span className="text-xs text-text-secondary">· {formatStatus(incident.status)}</span>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-text-secondary">{humanizeIncidentDescription(incident.description) || "Sin descripción adicional."}</p>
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
          <Field label="Dirección" value={formatDirection(incident.direction) ?? "—"} />
          <Field label="Inicio" value={formatDate(incident.startAt || incident.reportedAt)} />
          <Field label="Fin previsto" value={formatDate(incident.endAt)} />
          <Field label="Actualizado" value={formatDate(incident.updatedAt)} />
          <Field label="Observado por Nomecontroles" value={formatDate(incident.observedAt)} />
          <Field
            label="Detectada"
            value={incident.firstSeenAt ? formatDate(incident.firstSeenAt) : incident.reportedAt ? `${formatDate(incident.reportedAt)} (reporte aprox.)` : "—"}
          />
          {incident.resolvedAt ? <Field label="Resuelta" value={formatDate(incident.resolvedAt)} /> : null}
          <Field label="Fuente" value={formatSourceName(incident.source?.name)} />
          <Field label="Severidad (fuente)" value={formatSeverity(String(incident.severity))} />
          <Field label="ID fuente" value={incident.id} />
          <Field label="Coordenadas aproximadas" value={coords ? `${coords[1]?.toLocaleString("es-ES", { maximumFractionDigits: 4 })}, ${coords[0]?.toLocaleString("es-ES", { maximumFractionDigits: 4 })}` : "No disponible"} />
        </dl>
        <div className="border-t border-white/[0.06] px-4 py-3 sm:px-5">
          <div className="flex flex-wrap gap-3 text-sm">
            <Link href="/incidencias" className="inline-flex items-center gap-2 rounded-xl border border-white/[0.10] bg-white/[0.03] px-3 py-2 text-text-secondary hover:bg-white/[0.06] hover:text-text-primary">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver al listado
            </Link>
            {g && (
              <Link href="/mapa" className="inline-flex items-center gap-2 rounded-xl bg-brand px-3 py-2 font-semibold text-[#14110F] hover:bg-brand-soft">
                <MapPin className="h-4 w-4" aria-hidden="true" /> Ver en mapa
              </Link>
            )}
          </div>
          <p className="mt-3 text-xs text-text-secondary">
            La categoría y la severidad se asignan con una clasificación conservadora de la publicación de la DGT; si la fuente no aporta severidad, se indica «Sin dato».
          </p>
        </div>
      </Panel>
    </div>
  );
}
