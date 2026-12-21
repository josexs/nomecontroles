import { describe, expect, it } from "vitest";
import {
  CAMERA_ZONES,
  cameraBelongsToZone,
  getCameraZone,
  getZonesForCamera,
  isCameraZoneId,
} from "./camera-zones";

describe("camera-zones catalog", () => {
  it("defines the approved zones", () => {
    expect(CAMERA_ZONES.map((z) => z.id)).toEqual([
      "navacerrada-puerto",
      "cotos-puerto",
      "navacerrada-accesos",
      "navacerrada-cotos",
    ]);
  });

  it("navacerrada-puerto contains exactly the approved cameras", () => {
    expect(getCameraZone("navacerrada-puerto")?.sourceIds).toEqual(["161041", "163996"]);
  });

  it("cotos-puerto contains exactly the approved camera", () => {
    expect(getCameraZone("cotos-puerto")?.sourceIds).toEqual(["161042"]);
  });

  it("navacerrada-accesos contains exactly the approved cameras", () => {
    expect(getCameraZone("navacerrada-accesos")?.sourceIds).toEqual([
      "163994",
      "168411",
      "161040",
      "169708",
      "169709",
    ]);
  });

  it("umbrella zone is the exact union of the other three", () => {
    const union = [
      ...(getCameraZone("navacerrada-puerto")?.sourceIds ?? []),
      ...(getCameraZone("cotos-puerto")?.sourceIds ?? []),
      ...(getCameraZone("navacerrada-accesos")?.sourceIds ?? []),
    ];
    const umbrella = getCameraZone("navacerrada-cotos")?.sourceIds ?? [];
    expect(umbrella).toEqual(union);
    expect(new Set(umbrella).size).toBe(umbrella.length);
    expect(umbrella).toHaveLength(8);
  });
});

describe("cameraBelongsToZone", () => {
  it("matches approved Navacerrada port cameras", () => {
    expect(cameraBelongsToZone("161041", "navacerrada-puerto")).toBe(true);
    expect(cameraBelongsToZone("163996", "navacerrada-puerto")).toBe(true);
  });

  it("matches approved Cotos camera", () => {
    expect(cameraBelongsToZone("161042", "cotos-puerto")).toBe(true);
  });

  it("matches approved access cameras", () => {
    for (const id of ["163994", "168411", "161040", "169708", "169709"]) {
      expect(cameraBelongsToZone(id, "navacerrada-accesos")).toBe(true);
    }
  });

  it("a camera can belong to more than one zone (specific + umbrella)", () => {
    expect(cameraBelongsToZone("161041", "navacerrada-puerto")).toBe(true);
    expect(cameraBelongsToZone("161041", "navacerrada-cotos")).toBe(true);
    expect(getZonesForCamera("161041").map((z) => z.id)).toEqual([
      "navacerrada-puerto",
      "navacerrada-cotos",
    ]);
  });

  it("excluded cameras are not in any zone", () => {
    const excluded = ["1016", "1014", "169710", "169711", "163995"];
    for (const id of excluded) {
      expect(cameraBelongsToZone(id, "navacerrada-puerto")).toBe(false);
      expect(cameraBelongsToZone(id, "cotos-puerto")).toBe(false);
      expect(cameraBelongsToZone(id, "navacerrada-accesos")).toBe(false);
      expect(cameraBelongsToZone(id, "navacerrada-cotos")).toBe(false);
      expect(getZonesForCamera(id)).toEqual([]);
    }
  });

  it("matches by camera object even when roadDestination is MADRID", () => {
    expect(
      cameraBelongsToZone({ sourceId: "163994", roadDestination: "MADRID" } as never, "navacerrada-accesos"),
    ).toBe(true);
    expect(
      cameraBelongsToZone({ sourceId: "161042", roadDestination: "MADRID" } as never, "cotos-puerto"),
    ).toBe(true);
  });

  it("unknown camera or missing sourceId is not assigned", () => {
    expect(cameraBelongsToZone("999999", "navacerrada-cotos")).toBe(false);
    expect(cameraBelongsToZone({ sourceId: undefined } as never, "navacerrada-cotos")).toBe(false);
    expect(cameraBelongsToZone({} as never, "navacerrada-cotos")).toBe(false);
    expect(cameraBelongsToZone(null, "navacerrada-cotos")).toBe(false);
    expect(cameraBelongsToZone(undefined, "navacerrada-cotos")).toBe(false);
  });

  it("unknown zone does not throw and returns false", () => {
    expect(isCameraZoneId("nope")).toBe(false);
    expect(getCameraZone("nope")).toBeUndefined();
    expect(cameraBelongsToZone("161041", "nope")).toBe(false);
    expect(cameraBelongsToZone("161041", "")).toBe(false);
    expect(cameraBelongsToZone("161041", null)).toBe(false);
  });
});
