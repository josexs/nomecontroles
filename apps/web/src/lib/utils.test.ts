import { describe, expect, it } from "vitest";
import {
  safeDecodePathParam,
  formatDirection,
  formatCameraDirection,
  formatLaneInfo,
  formatDgtToken,
  formatKilometerPoint,
  formatKilometerText,
  formatSeverity,
  formatSpeedLimit,
  formatSourceName,
  humanizeIncidentDescription,
  filterValuesEqual,
  matchingFilterOption,
  userFacingServiceError,
} from "./utils";

describe("safeDecodePathParam", () => {
  it("decodes a URL-encoded incident id for display", () => {
    expect(safeDecodePathParam("dgt%3Asit%3A18284064%3Arec%3A30671215")).toBe(
      "dgt:sit:18284064:rec:30671215",
    );
  });

  it("keeps an already-decoded id unchanged (no double decode)", () => {
    expect(safeDecodePathParam("dgt:sit:18284064:rec:30671215")).toBe(
      "dgt:sit:18284064:rec:30671215",
    );
  });

  it("decodes only once when value contains an encoded percent (%25)", () => {
    // Represents a literal "%2F" inside the real id (encoded once in URL).
    expect(safeDecodePathParam("foo%252Fbar")).toBe("foo%2Fbar");
  });

  it("returns the original value when decoding fails", () => {
    expect(safeDecodePathParam("%E0%A4%A")).toBe("%E0%A4%A");
  });

  it("preserves spaces and slashes encoded as path params", () => {
    expect(safeDecodePathParam("foo%20bar%2Fbaz")).toBe("foo bar/baz");
  });

  it("does not alter plain values without percent escapes", () => {
    expect(safeDecodePathParam("abc-123")).toBe("abc-123");
  });
});


describe("formatDirection", () => {
  it("humanizes known DGT directions", () => {
    expect(formatDirection("positive")).toBe("Sentido positivo (creciente)");
    expect(formatDirection("negative")).toBe("Sentido negativo (decreciente)");
    expect(formatDirection("both")).toBe("Ambos sentidos");
  });

  it("returns null for missing/empty values", () => {
    expect(formatDirection(undefined)).toBeNull();
    expect(formatDirection(null)).toBeNull();
    expect(formatDirection("")).toBeNull();
    expect(formatDirection("   ")).toBeNull();
  });

  it("uses a readable fallback for unknown codes (no raw leak)", () => {
    expect(formatDirection("weirdDirectionCode")).toBe("Sentido no especificado");
  });
});

describe("formatCameraDirection", () => {
  it("keeps backward-compatible fallback", () => {
    expect(formatCameraDirection(null)).toBe("Sentido no indicado");
    expect(formatCameraDirection("negative")).toBe("Sentido negativo (decreciente)");
  });
});

describe("formatDgtCause / humanizeIncidentDescription", () => {
  it("humanizes known cause and subtype from DGT description pattern", () => {
    const out = humanizeIncidentDescription(
      "Causa: vehicleObstruction. Detalle: vehicleObstructionType=vehicleStuck",
    );
    expect(out).toContain("Obstáculo por vehículo");
    expect(out.toLowerCase()).toContain("vehículo inmovilizado");
    expect(out).not.toContain("vehicleObstruction");
    expect(out).not.toContain("vehicleStuck");
    expect(out).not.toContain("vehicleObstructionType");
  });

  it("humanizes cause-only description", () => {
    expect(humanizeIncidentDescription("Causa: roadworks")).toBe("Obras.");
    expect(humanizeIncidentDescription("Obras / mantenimiento: roadworks")).toBe("Obras / mantenimiento");
  });

  it("translates the DGT object-on-road enum", () => {
    expect(formatDgtToken("objectOnTheRoad")).toBe("Objeto en la calzada");
    expect(humanizeIncidentDescription("Causa: objectOnTheRoad")).toBe("Objeto en la calzada.");
  });

  it("returns readable fallback for unknown cause code without leaking raw token style to UI", () => {
    const out = humanizeIncidentDescription("Causa: someNewCauseType. Detalle: fooType=barValue");
    expect(out).not.toContain("someNewCauseType");
    expect(out).not.toContain("fooType=barValue");
    expect(out.length).toBeGreaterThan(0);
  });

  it("handles empty/optional descriptions", () => {
    expect(humanizeIncidentDescription(null)).toBe("");
    expect(humanizeIncidentDescription(undefined)).toBe("");
    expect(humanizeIncidentDescription("")).toBe("");
  });

  it("does not leak known raw codes in free text", () => {
    const out = humanizeIncidentDescription("Incidencia por vehicleObstruction en calzada");
    expect(out).not.toContain("vehicleObstruction");
    expect(out).toContain("Obstáculo por vehículo");
  });
});

describe("filterValuesEqual", () => {
  it("matches canonical road identifiers when the published code contains spaces", () => {
    expect(filterValuesEqual("N 340", "N340")).toBe(true);
    expect(filterValuesEqual("ma 20", "MA20")).toBe(true);
    expect(filterValuesEqual("N 340", "N341")).toBe(false);
  });

  it("maps a saved filter variant back to the canonical selector option", () => {
    expect(matchingFilterOption(["A-6", "N340"], "n 340")).toBe("N340");
    expect(matchingFilterOption(["Madrid", "Segovia"], "segovia")).toBe("Segovia");
    expect(matchingFilterOption(["A-6"], "missing")).toBe("missing");
  });
});

describe("user-facing labels", () => {
  it("formats kilometer points and text to one decimal in Spanish", () => {
    expect(formatKilometerPoint(19.158)).toBe("km 19,2");
    expect(formatKilometerText("A-6 km 19.158 – km 20")).toBe("A-6 km 19,2 – km 20,0");
  });

  it("uses the same severity and source labels throughout the app", () => {
    expect(formatSeverity("info")).toBe("Información");
    expect(formatSeverity("unknown")).toBe("Sin dato");
    expect(formatSeverity("unmappedCode")).toBe("Sin dato");
    expect(formatSourceName("DGT (NAP DATEX2 v3.7 incidents)")).toBe("DGT · incidencias");
  });

  it("shows published speed limits or an explicit missing-value label", () => {
    expect(formatSpeedLimit(120)).toBe("120 km/h");
    expect(formatSpeedLimit(null)).toBe("Límite no publicado");
  });
});

describe("userFacingServiceError", () => {
  it("hides transport jargon and preserves product-copy errors", () => {
    expect(userFacingServiceError("API error 502", "Servicio no disponible")).toBe("Servicio no disponible");
    expect(userFacingServiceError("Failed to fetch", "Servicio no disponible")).toBe("Servicio no disponible");
    expect(userFacingServiceError("Presupuesto de carga agotado", "Servicio no disponible")).toBe("Presupuesto de carga agotado");
  });
});

describe("formatLaneInfo", () => {
  it("humanizes known lane values and hides internal markers", () => {
    expect(formatLaneInfo("rightLane")).toBe("Carril derecho");
    expect(formatLaneInfo("_extended")).toBeNull();
    expect(formatLaneInfo(null)).toBeNull();
  });
});
