import { describe, expect, it } from "vitest";
import {
  CAMERA_ZONES,
  cameraBelongsToZone,
  getCameraZone,
  getZonesForCamera,
  isCameraZoneId,
} from "./camera-zones";

describe("camera-zones catalog", () => {
  it("defines the approved zones (stable ids)", () => {
    expect(CAMERA_ZONES.map((z) => z.id)).toEqual([
      "navacerrada-puerto",
      "cotos-puerto",
      "navacerrada-accesos",
      "accesos-segovia-cl601",
      "navacerrada-cotos",
    ]);
  });

  it("navacerrada-puerto contains exactly the approved cameras", () => {
    expect(getCameraZone("navacerrada-puerto")?.sourceIds).toEqual(["161041", "163996"]);
  });

  it("cotos-puerto contains exactly the approved camera", () => {
    expect(getCameraZone("cotos-puerto")?.sourceIds).toEqual(["161042"]);
  });

  it("navacerrada-accesos contains exactly the approved cameras (Madrid side)", () => {
    expect(getCameraZone("navacerrada-accesos")?.sourceIds).toEqual([
      "163994",
      "168411",
      "161040",
      "169708",
      "169709",
    ]);
    expect(getCameraZone("navacerrada-accesos")?.label).toBe(
      "Accesos vertiente madrileña (M-601/M-614)",
    );
  });

  it("accesos-segovia-cl601 contains only the documented Segovia access candidate", () => {
    expect(getCameraZone("accesos-segovia-cl601")?.sourceIds).toEqual(["163995"]);
    expect(getCameraZone("accesos-segovia-cl601")?.label).toBe(
      "Acceso vertiente segoviana (CL-601)",
    );
  });

  it("umbrella zone keeps exactly the original 8 cameras (no 163995)", () => {
    const union = [
      ...(getCameraZone("navacerrada-puerto")?.sourceIds ?? []),
      ...(getCameraZone("cotos-puerto")?.sourceIds ?? []),
      ...(getCameraZone("navacerrada-accesos")?.sourceIds ?? []),
    ];
    const umbrella = getCameraZone("navacerrada-cotos")?.sourceIds ?? [];
    expect(umbrella).toEqual(union);
    expect(new Set(umbrella).size).toBe(umbrella.length);
    expect(umbrella).toHaveLength(8);
    expect(umbrella).not.toContain("163995");
  });

  it("does not create a Valdesqui zone", () => {
    expect(isCameraZoneId("valdesqui")).toBe(false);
    expect(isCameraZoneId("valdesqui-entorno")).toBe(false);
    expect(getCameraZone("valdesqui")).toBeUndefined();
  });

  it("exposes zone kind metadata (puerto/acceso/conjunto)", () => {
    expect(getCameraZone("navacerrada-puerto")?.kind).toBe("puerto");
    expect(getCameraZone("cotos-puerto")?.kind).toBe("puerto");
    expect(getCameraZone("navacerrada-accesos")?.kind).toBe("acceso");
    expect(getCameraZone("accesos-segovia-cl601")?.kind).toBe("acceso");
    expect(getCameraZone("navacerrada-cotos")?.kind).toBe("conjunto");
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

  it("matches approved Madrid-side access cameras", () => {
    for (const id of ["163994", "168411", "161040", "169708", "169709"]) {
      expect(cameraBelongsToZone(id, "navacerrada-accesos")).toBe(true);
    }
  });

  it("163995 belongs only to the Segovia access zone (not ports, not umbrella)", () => {
    expect(cameraBelongsToZone("163995", "accesos-segovia-cl601")).toBe(true);
    expect(cameraBelongsToZone("163995", "navacerrada-puerto")).toBe(false);
    expect(cameraBelongsToZone("163995", "cotos-puerto")).toBe(false);
    expect(cameraBelongsToZone("163995", "navacerrada-accesos")).toBe(false);
    expect(cameraBelongsToZone("163995", "navacerrada-cotos")).toBe(false);
    expect(getZonesForCamera("163995").map((z) => z.id)).toEqual(["accesos-segovia-cl601"]);
  });

  it("a camera can belong to more than one zone (specific + umbrella)", () => {
    expect(cameraBelongsToZone("161041", "navacerrada-puerto")).toBe(true);
    expect(cameraBelongsToZone("161041", "navacerrada-cotos")).toBe(true);
    expect(getZonesForCamera("161041").map((z) => z.id)).toEqual([
      "navacerrada-puerto",
      "navacerrada-cotos",
    ]);
  });

  it("excluded cameras remain out of mountain zones", () => {
    const excluded = ["1016", "1014", "169710", "169711"];
    for (const id of excluded) {
      expect(cameraBelongsToZone(id, "navacerrada-puerto")).toBe(false);
      expect(cameraBelongsToZone(id, "cotos-puerto")).toBe(false);
      expect(cameraBelongsToZone(id, "navacerrada-accesos")).toBe(false);
      expect(cameraBelongsToZone(id, "accesos-segovia-cl601")).toBe(false);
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
    expect(
      cameraBelongsToZone({ sourceId: "163995", roadDestination: "MADRID" } as never, "accesos-segovia-cl601"),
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
