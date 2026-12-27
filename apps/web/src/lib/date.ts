const TZ = "Europe/Madrid" as const;

function toDate(value: string | number | Date | null | undefined): Date | null {
  if (value == null || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Fecha y hora en hora oficial de España (Europe/Madrid). */
export function formatDateTime(
  value: string | number | Date | null | undefined,
  style: "short" | "medium" = "short",
): string {
  const d = toDate(value);
  if (!d) return "—";
  const formatted = style === "medium"
    ? d.toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short", timeZone: TZ })
    : d.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short", timeZone: TZ });
  return `${formatted} (Madrid)`;
}

/** Solo hora (HH:MM:SS) en Europe/Madrid. */
export function formatTime(value: string | number | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return "—";
  return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: TZ });
}

/** Fecha/hora corta para ejes/gráficos en Europe/Madrid. */
export function formatDateTimeShort(value: string | number | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return "—";
  return d.toLocaleString("es-ES", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ });
}

export const TIME_ZONE = TZ;
export const TIME_ZONE_LABEL = "hora de Madrid";
