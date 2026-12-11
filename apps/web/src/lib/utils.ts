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

export function formatCameraStatus(status: string): string {
  const map: Record<string, string> = {
    available: "Disponible",
    unavailable: "No disponible",
    unknown: "Estado desconocido",
  };
  return map[status] ?? status;
}
