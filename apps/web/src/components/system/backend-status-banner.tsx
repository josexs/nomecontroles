"use client";

import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, WifiOff } from "lucide-react";
import type { BackendAvailability } from "@/lib/backend-wakeup";

type Props = {
  status: BackendAvailability;
  onRetry?: () => void;
  onRefresh?: () => void;
  canRetry?: boolean;
  message?: string;
};

export function BackendStatusBanner({ status, onRetry, onRefresh, canRetry = true, message }: Props) {
  if (status === "unknown") return null;

  if (status === "unavailable") {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary" role="status">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-text-primary">No se puede comprobar la disponibilidad</p>
          <p className="mt-0.5 text-xs leading-relaxed">El servicio de datos no está configurado para comprobarse automáticamente. Puedes actualizar los datos manualmente.</p>
        </div>
        {onRefresh && (
          <button type="button" onClick={onRefresh} className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-raised">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Actualizar datos
          </button>
        )}
      </div>
    );
  }

  if (status === "ready") {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-success/20 bg-success/[0.06] px-4 py-3 text-sm text-text-secondary" role="status" aria-live="polite">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-text-primary">Servicio de datos disponible</p>
          <p className="mt-0.5 text-xs leading-relaxed">{message ?? "La conexión se ha restablecido. Los datos se actualizan automáticamente."}</p>
        </div>
        {onRefresh && (
          <button type="button" onClick={onRefresh} className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-raised">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Actualizar datos
          </button>
        )}
      </div>
    );
  }

  if (status === "waking") {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/[0.06] px-4 py-3 text-sm text-text-secondary" role="status" aria-live="polite">
        <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-warning" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-text-primary">El servicio de datos se está iniciando</p>
          <p className="mt-0.5 text-xs leading-relaxed">{message ?? "Puede tardar hasta un minuto. Seguimos comprobando la disponibilidad…"}</p>
        </div>
        {onRetry && canRetry && (
          <button type="button" onClick={onRetry} className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-raised">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Reintentar
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3 rounded-lg border border-critical/20 bg-critical/[0.06] px-4 py-3 text-sm text-text-secondary" role="alert">
      <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-critical" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-text-primary">No se pudieron actualizar los datos</p>
        <p className="mt-0.5 text-xs leading-relaxed">{!canRetry ? "Se agotó el presupuesto de reintentos. Recarga la página para volver a intentar." : (message ?? "Comprueba tu conexión o reintenta en unos segundos.")}</p>
      </div>
      {onRetry && canRetry && (
        <button type="button" onClick={onRetry} className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-raised">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Reintentar
        </button>
      )}
    </div>
  );
}
