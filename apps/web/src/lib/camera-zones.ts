export type CameraZoneId =
  | "navacerrada-puerto"
  | "cotos-puerto"
  | "navacerrada-accesos"
  | "accesos-segovia-cl601"
  | "navacerrada-cotos";

type CameraLike = { sourceId?: string | null } | null | undefined;

export type CameraZoneKind = "puerto" | "acceso" | "conjunto";

export interface CameraZone {
  id: CameraZoneId;
  label: string;
  description: string;
  kind: CameraZoneKind;
  /** Stable DGT camera sourceIds (explicit curation; not geo/text heuristics). */
  sourceIds: readonly string[];
}

// Explicit, stable sourceId lists (DGT). Do not expand by proximity/road/roadDestination.
const NAVACERRADA_PUERTO_SOURCE_IDS = ["161041", "163996"] as const;
const COTOS_PUERTO_SOURCE_IDS = ["161042"] as const;
const NAVACERRADA_ACCESOS_SOURCE_IDS = [
  "163994",
  "168411",
  "161040",
  "169708",
  "169709",
] as const;
const ACCESOS_SEGOVIA_CL601_SOURCE_IDS = ["163995"] as const;

const NAVACERRADA_COTOS_SOURCE_IDS = Array.from(
  new Set<string>([
    ...NAVACERRADA_PUERTO_SOURCE_IDS,
    ...COTOS_PUERTO_SOURCE_IDS,
    ...NAVACERRADA_ACCESOS_SOURCE_IDS,
  ]),
);

export const CAMERA_ZONES: readonly CameraZone[] = [
  {
    id: "navacerrada-puerto",
    label: "Puerto de Navacerrada",
    description: "Cámaras del entorno inmediato del puerto de Navacerrada.",
    kind: "puerto",
    sourceIds: NAVACERRADA_PUERTO_SOURCE_IDS,
  },
  {
    id: "cotos-puerto",
    label: "Puerto de Cotos",
    description: "Cámaras del entorno inmediato del puerto de Cotos.",
    kind: "puerto",
    sourceIds: COTOS_PUERTO_SOURCE_IDS,
  },
  {
    id: "navacerrada-accesos",
    label: "Accesos vertiente madrileña (M-601/M-614)",
    description:
      "Cámaras de accesos y conexiones por la vertiente madrileña (M-601/M-614). No son cámaras del puerto.",
    kind: "acceso",
    sourceIds: NAVACERRADA_ACCESOS_SOURCE_IDS,
  },
  {
    id: "accesos-segovia-cl601",
    label: "Acceso vertiente segoviana (CL-601)",
    description:
      "Cámara candidata de acceso en CL-601; no es una cámara del puerto y no confirma condiciones en Navacerrada/Cotos.",
    kind: "acceso",
    sourceIds: ACCESOS_SEGOVIA_CL601_SOURCE_IDS,
  },
  {
    id: "navacerrada-cotos",
    label: "Navacerrada y Cotos",
    description: "Conjunto de cámaras de puertos y accesos de Navacerrada y Cotos.",
    kind: "conjunto",
    sourceIds: NAVACERRADA_COTOS_SOURCE_IDS,
  },
] as const;

const CAMERA_ZONE_BY_ID = new Map<CameraZoneId, CameraZone>(
  CAMERA_ZONES.map((zone) => [zone.id, zone]),
);

export const CAMERA_ZONE_IDS = CAMERA_ZONES.map((zone) => zone.id) as readonly CameraZoneId[];

export function isCameraZoneId(value: string | null | undefined): value is CameraZoneId {
  if (!value) return false;
  return CAMERA_ZONE_BY_ID.has(value as CameraZoneId);
}

export function getCameraZone(id: string | null | undefined): CameraZone | undefined {
  if (!isCameraZoneId(id)) return undefined;
  return CAMERA_ZONE_BY_ID.get(id);
}

function resolveSourceId(cameraOrSourceId: CameraLike | string): string | null {
  if (typeof cameraOrSourceId === "string") {
    const value = cameraOrSourceId.trim();
    return value || null;
  }
  const value = cameraOrSourceId?.sourceId;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function cameraBelongsToZone(
  cameraOrSourceId: CameraLike | string,
  zoneId: string | null | undefined,
): boolean {
  const zone = getCameraZone(zoneId);
  const sourceId = resolveSourceId(cameraOrSourceId);
  if (!zone || !sourceId) return false;
  return zone.sourceIds.includes(sourceId);
}

export function getZonesForCamera(
  cameraOrSourceId: CameraLike | string,
): CameraZone[] {
  const sourceId = resolveSourceId(cameraOrSourceId);
  if (!sourceId) return [];
  return CAMERA_ZONES.filter((zone) => zone.sourceIds.includes(sourceId));
}
