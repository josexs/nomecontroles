export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

export function formatCategory(category: string): string {
  const map: Record<string, string> = {
    accident: "Accidente",
    works: "Obras",
    congestion: "Congestión",
    closure: "Corte",
    weather: "Meteorología",
    restriction: "Restricción",
    obstruction: "Obstáculo",
    other: "Otra",
    unknown: "Sin clasificar",
  };
  return map[category] ?? category;
}

export function formatSeverity(severity: string): string {
  const map: Record<string, string> = {
    critical: "Crítica",
    moderate: "Moderada",
    minor: "Leve",
    info: "Informativa",
    unknown: "Sin datos",
  };
  return map[severity] ?? severity;
}

export function formatStatus(status: string): string {
  const map: Record<string, string> = {
    active: "Activa",
    cleared: "Finalizada",
    scheduled: "Programada",
    unknown: "Desconocido",
  };
  return map[status] ?? status;
}

export function formatLifecycle(lifecycle: string): string {
  const map: Record<string, string> = {
    current: "Vigente",
    unseen: "No observada",
    resolved: "Resuelta",
  };
  return map[lifecycle] ?? lifecycle;
}

export function formatCameraStatus(status: string): string {
  const map: Record<string, string> = {
    available: "Disponible",
    unavailable: "No disponible",
    unknown: "Estado desconocido",
  };
  return map[status] ?? status;
}

export function formatCameraDirection(direction: string | null | undefined): string {
  const map: Record<string, string> = {
    positive: "Sentido positivo",
    negative: "Sentido negativo",
    both: "Ambos sentidos",
    unknown: "Sentido no indicado",
  };
  if (!direction) return "Sentido no indicado";
  return map[direction] ?? direction;
}

export function formatKilometerPoint(km: unknown): string | null {
  if (typeof km !== "number" || !Number.isFinite(km)) return null;
  return `km ${String(km).replace(".", ",")}`;
}

/**
 * Decodes a URL path param for display. Decodes once; returns the original
 * value when the input contains an invalid escape sequence.
 *
 * Next.js route params for this app arrive URL-encoded (e.g. `%3A`), so we
 * decode once for human display. If the value has no percent-escapes, it is
 * returned unchanged (avoids accidental over-decoding).
 */
export function safeDecodePathParam(value: string): string {
  if (!/%[0-9A-Fa-f]{2}/.test(value)) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
