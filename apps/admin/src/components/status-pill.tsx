import type { HealthState } from "@/lib/status";
import { stateLabel } from "@/lib/status";
import { AlertTriangle, CheckCircle2, HelpCircle, XCircle } from "lucide-react";

const STYLES: Record<HealthState, string> = {
  ok: "border-success/30 bg-success/10 text-success",
  degraded: "border-warning/30 bg-warning/10 text-warning",
  unknown: "border-border bg-surface-raised text-text-secondary",
  error: "border-critical/30 bg-critical/10 text-critical",
};

const ICONS = {
  ok: CheckCircle2,
  degraded: AlertTriangle,
  unknown: HelpCircle,
  error: XCircle,
} as const;

export function StatusPill({ state, detail }: { state: HealthState; detail?: string }) {
  const Icon = ICONS[state];
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${STYLES[state]}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {stateLabel(state)}
      {detail ? <span className="font-normal opacity-80">· {detail}</span> : null}
    </span>
  );
}
