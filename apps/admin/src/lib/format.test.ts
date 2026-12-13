import { describe, expect, it } from "vitest";
import { formatDateTime, timeAgo } from "@/lib/format";

describe("formatDateTime", () => {
  it("formats an ISO timestamp and never throws on bad input", () => {
    expect(formatDateTime("2026-12-13T10:30:00.000Z")).toMatch(/\d{2}\/\d{2}.*\d{2}:\d{2}/);
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime(undefined)).toBe("—");
    expect(formatDateTime("not-a-date")).toBe("—");
  });
});

describe("timeAgo", () => {
  const now = new Date("2026-12-13T12:00:00.000Z").getTime();

  it("renders compact ages in Spanish", () => {
    expect(timeAgo("2026-12-13T11:59:30.000Z", now)).toBe("hace 30 s");
    expect(timeAgo("2026-12-13T11:55:00.000Z", now)).toBe("hace 5 min");
    expect(timeAgo("2026-12-13T10:00:00.000Z", now)).toBe("hace 2 h");
    expect(timeAgo("2026-12-10T12:00:00.000Z", now)).toBe("hace 3 d");
  });

  it("returns a placeholder for missing or invalid input", () => {
    expect(timeAgo(null, now)).toBe("—");
    expect(timeAgo("bogus", now)).toBe("—");
  });
});
