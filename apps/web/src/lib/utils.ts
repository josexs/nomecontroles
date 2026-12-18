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

export function formatDirection(direction: string | null | undefined): string | null {
  if (!direction) return null;
  const map: Record<string, string> = {
    positive: "Sentido positivo (creciente)",
    negative: "Sentido negativo (decreciente)",
    both: "Ambos sentidos",
    unknown: "Sentido no indicado",
    clockwise: "Sentido horario",
    anticlockwise: "Sentido antihorario",
    northbound: "Sentido norte",
    southbound: "Sentido sur",
    eastbound: "Sentido este",
    westbound: "Sentido oeste",
    inbound: "Sentido de entrada",
    outbound: "Sentido de salida",
  };
  const normalized = direction.trim();
  if (!normalized) return null;
  if (map[normalized]) return map[normalized];
  return "Sentido no especificado";
}

/** Backward-compatible alias used by camera/map code. */
export function formatCameraDirection(direction: string | null | undefined): string {
  return formatDirection(direction) ?? "Sentido no indicado";
}

const DGT_CAUSE_LABELS: Record<string, string> = {
  vehicleObstruction: "Obstáculo por vehículo",
  accident: "Accidente",
  roadworks: "Obras",
  maintenanceWorks: "Trabajos de mantenimiento",
  constructionWorks: "Obras de construcción",
  congestion: "Congestión",
  roadClosed: "Vía cortada",
  laneClosed: "Carril cortado",
  weatherCondition: "Condiciones meteorológicas",
  flooding: "Inundación",
  snow: "Nieve",
  ice: "Hielo",
  fog: "Niebla",
  wind: "Viento",
  rain: "Lluvia",
  poorVisibility: "Visibilidad reducida",
  brokenDownVehicle: "Vehículo averiado",
  vehicleStuck: "Vehículo inmovilizado",
  vehicleOnFire: "Vehículo incendiado",
  obstructionOnTheRoad: "Obstáculo en la calzada",
  animalOnTheRoad: "Animal en la calzada",
  peopleOnRoadway: "Personas en la calzada",
  stationaryVehicle: "Vehículo detenido",
  accidentInvolvingHazardousMaterials: "Accidente con mercancías peligrosas",
  earlierAccident: "Accidente anterior",
  roadMaintenance: "Mantenimiento de la vía",
  other: "Otra causa",
  unknown: "Causa no especificada",
};

const DGT_DETAIL_KEY_LABELS: Record<string, string> = {
  vehicleObstructionType: "Tipo de obstáculo",
  accidentType: "Tipo de accidente",
  obstructionType: "Tipo de obstáculo",
  roadworksType: "Tipo de obra",
  severity: "Severidad",
};

function humanizeDgtToken(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "No especificado";
  if (DGT_CAUSE_LABELS[trimmed]) return DGT_CAUSE_LABELS[trimmed];
  const spaced = trimmed
    .replace(/[_-]+/g, " ")
    .replace(/([a-záéíóúñ])([A-ZÁÉÍÓÚÑ])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!spaced) return "No especificado";
  if (!spaced.includes(" ") && /[a-z]+[A-Z]/.test(trimmed)) return "Información no especificada";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function formatDgtCause(value: string | null | undefined): string | null {
  if (!value || !value.trim()) return null;
  return humanizeDgtToken(value.trim());
}

export function formatLaneInfo(value: string | null | undefined): string | null {
  if (!value || !value.trim()) return null;
  const map: Record<string, string> = {
    leftLane: "Carril izquierdo",
    rightLane: "Carril derecho",
    centreLane: "Carril central",
    middleLanes: "Carriles centrales",
    allLanes: "Todos los carriles",
    hardShoulder: "Arcén",
    offRoad: "Fuera de la calzada",
    lane1: "Carril 1",
    lane2: "Carril 2",
    lane3: "Carril 3",
  };
  const v = value.trim();
  if (map[v]) return map[v];
  if (v.startsWith("_")) return null;
  return humanizeDgtToken(v);
}

/**
 * Humanizes backend incident descriptions that may contain raw DGT codes like:
 * "Causa: vehicleObstruction. Detalle: vehicleObstructionType=vehicleStuck"
 */
export function humanizeIncidentDescription(description: string | null | undefined): string {
  if (!description) return "";
  const text = description.trim();
  if (!text) return "";

  const causeMatch = text.match(/^Causa:\s*([^\.]+?)(?:\.\s*Detalle:\s*(.+))?\.?$/i);
  if (causeMatch) {
    const causeLabel = formatDgtCause(causeMatch[1]?.trim()) ?? "Causa no especificada";
    const detailRaw = causeMatch[2]?.trim();
    if (!detailRaw) return causeLabel + ".";
    const details = detailRaw.split(/[,;]+/).map((part) => part.trim()).filter(Boolean).map((part) => {
      const eq = part.indexOf("=");
      if (eq === -1) return humanizeDgtToken(part);
      const key = part.slice(0, eq).trim();
      const val = part.slice(eq + 1).trim();
      const keyLabel = DGT_DETAIL_KEY_LABELS[key] ?? null;
      const valLabel = humanizeDgtToken(val);
      if (!keyLabel) return valLabel;
      return `${keyLabel}: ${valLabel.toLowerCase()}`;
    }).filter((d) => d && d !== "No especificado");
    if (details.length === 0) return causeLabel + ".";
    return `${causeLabel}. ${details.join(". ")}.`;
  }

  let out = text;
  for (const [code, label] of Object.entries(DGT_CAUSE_LABELS)) {
    out = out.replaceAll(code, label);
  }
  out = out.replace(/\b([a-zA-Z]+Type)=([a-zA-Z_]+)/g, (_m, _k, v) => humanizeDgtToken(String(v)));
  return out;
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
