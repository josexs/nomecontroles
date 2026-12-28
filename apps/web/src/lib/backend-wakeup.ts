export type BackendAvailability = "unknown" | "waking" | "ready" | "error" | "unavailable";

export const WAKEUP_BACKOFF_MS = [2000, 4000, 8000, 15000, 15000] as const;
export const WAKEUP_MAX_ATTEMPTS = WAKEUP_BACKOFF_MS.length;
export const WAKEUP_HEALTH_TIMEOUT_MS = 3000;
export const WAKEUP_MAX_MANUAL_RETRIES = 1;

export function isTransientBackendIssue(input: { timedOut?: boolean; mode?: string; error?: string }): boolean {
  if (input.timedOut) return true;
  if (input.mode !== "demo-fallback") return false;
  const msg = (input.error ?? "").toLowerCase();
  return (
    msg.includes("abort") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("fetch") ||
    msg.includes("network") ||
    msg.includes("econn") ||
    msg.includes("503") ||
    msg.includes("502") ||
    msg.includes("504")
  );
}

export function getBackendHealthUrl(): string | null {
  // Client: only NEXT_PUBLIC_API_BASE_URL is available. Do not probe frontend origin.
  const raw = (process.env.NEXT_PUBLIC_API_BASE_URL || "").replace(/\/+$/, "");
  if (!raw) return null;
  // Require a valid absolute URL; otherwise treat as unavailable (no probe).
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  } catch {
    return null;
  }
  return typeof window === "undefined" ? `${raw}/health` : "/api/backend/health";
}
