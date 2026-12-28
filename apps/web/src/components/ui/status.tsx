import { AlertTriangle, CheckCircle2, Clock, Info, XCircle } from "lucide-react";
import { cn, formatSeverity, formatCameraStatus, formatLifecycle, formatSourceName } from "@/lib/utils";
import { formatDateTime } from "@/lib/date";
import type { Severity, FreshnessState, LifecycleState } from "@/types/traffic";

export function SeverityBadge({ severity }: { severity: Severity | "unknown" }) {
  const styles: Record<string, string> = {
    critical: "bg-critical/12 text-critical border-critical/25",
    moderate: "bg-brand/12 text-brand border-brand/25",
    minor: "bg-warning/12 text-warning border-warning/25",
    info: "bg-information/12 text-information border-information/25",
    unknown: "bg-surface-raised text-text-secondary border-border",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.06em]",
        styles[severity],
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          severity === "critical" && "bg-critical",
          severity === "moderate" && "bg-brand",
          severity === "minor" && "bg-warning",
          severity === "info" && "bg-information",
          severity === "unknown" && "bg-text-secondary",
        )}
        aria-hidden="true"
      />
      {formatSeverity(severity)}
    </span>
  );
}

export function CameraStatusBadge({ status }: { status: "available" | "unavailable" | "unknown" }) {
  const styles = {
    available: "text-success",
    unavailable: "text-critical",
    unknown: "text-text-secondary",
  };
  const Icon = status === "available" ? CheckCircle2 : status === "unavailable" ? XCircle : Clock;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", styles[status])}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {formatCameraStatus(status)}
    </span>
  );
}

export function LifecycleBadge({ lifecycle }: { lifecycle: LifecycleState }) {
  const styles: Record<LifecycleState, string> = {
    current: "bg-success/12 text-success border-success/25",
    unseen: "bg-warning/12 text-warning border-warning/25",
    resolved: "bg-information/12 text-information border-information/25",
  };
  const Icon = lifecycle === "current" ? CheckCircle2 : lifecycle === "unseen" ? Clock : Info;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.06em]",
        styles[lifecycle],
      )}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {formatLifecycle(lifecycle)}
    </span>
  );
}

export function FreshnessLabel({
  freshness,
  updatedAt,
  sourceName,
}: {
  freshness: FreshnessState;
  updatedAt: string;
  sourceName: string;
}) {
  const config: Record<FreshnessState, { label: string; className: string; icon: typeof Info }> = {
    demo: { label: "Datos de ejemplo", className: "text-warning", icon: Info },
    live: { label: "Actualizado", className: "text-success", icon: CheckCircle2 },
    stale: { label: "Desactualizado", className: "text-warning", icon: AlertTriangle },
    unavailable: { label: "No disponible", className: "text-text-secondary", icon: XCircle },
  };
  const c = config[freshness];
  const Icon = c.icon;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-text-secondary">
      <span className={cn("inline-flex items-center gap-1 font-medium", c.className)}>
        <Icon className="h-3 w-3" aria-hidden="true" />
        {c.label}
      </span>
      <span>Fuente: {formatSourceName(sourceName)}</span>
      {updatedAt ? <span>Actualización: {formatDateTime(updatedAt)}</span> : null}
    </div>
  );
}

export function DemoDataBanner({
  compact = false,
  message = "Estás viendo datos de demostración. No hay conexión con fuentes de tráfico en tiempo real en esta fase.",
}: {
  compact?: boolean;
  message?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06]",
        compact ? "px-3 py-2.5" : "px-4 py-3",
      )}
      role="status"
      aria-label="Aviso de datos de demostración"
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <p className={cn("text-text-secondary", compact ? "text-xs leading-relaxed" : "text-sm leading-relaxed")}>
        <span className="font-medium text-warning">Datos de demostración. </span>
        {message}
      </p>
    </div>
  );
}
