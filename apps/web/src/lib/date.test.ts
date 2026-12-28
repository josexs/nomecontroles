import { describe, expect, it } from "vitest";
import { formatDateTime, formatDateTimeShort, formatTime } from "./date";

describe("date formatting (Europe/Madrid)", () => {
  it("formats winter UTC instant as CET (UTC+1)", () => {
    // 2026-01-15 12:15:00Z => 13:15:00 in Madrid (CET)
    expect(formatDateTime("2026-01-15T12:15:00Z")).toContain("13:15");
    expect(formatDateTime("2026-01-15T12:15:00Z")).toContain("Madrid");
  });

  it("formats summer UTC instant as CEST (UTC+2)", () => {
    // 2026-07-15 12:15:00Z => 14:15:00 in Madrid (CEST)
    expect(formatDateTime("2026-07-15T12:15:00Z")).toContain("14:15");
    expect(formatDateTime("2026-07-15T12:15:00Z")).toContain("Madrid");
  });

  it("does not depend on runtime local timezone for the hour", () => {
    // Same instant should always show Madrid hour
    const winter = formatDateTime("2026-12-27T12:15:00Z");
    expect(winter).toMatch(/13:15/);
  });

  it("returns em dash for missing/invalid values", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime(undefined)).toBe("—");
    expect(formatDateTime("nope")).toBe("—");
  });

  it("formats short chart datetime in Madrid timezone", () => {
    expect(formatDateTimeShort("2026-07-15T12:15:00Z")).toContain("14:15");
  });

  it("formats clock time in Madrid timezone", () => {
    expect(formatTime("2026-07-15T12:15:30Z")).toContain("14:15:30");
  });
});
