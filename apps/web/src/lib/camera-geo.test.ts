import { describe, expect, it } from "vitest";
import { dedupeCameraMarkers, getCameraMarkerPoint } from "./camera-geo";
import type { Camera } from "@/types/traffic";

function camera(id: string, geometry: Camera["geometry"]): Camera {
  return {
    id,
    name: `${id} · test`,
    road: "A-62",
    province: "BURGOS",
    direction: "negative",
    status: "unknown",
    updatedAt: "",
    region: "",
    source: { name: "DGT (NAP DATEX2 v3.7 cameras)", kind: "official" },
    freshness: "live",
    geometry,
  };
}

describe("getCameraMarkerPoint", () => {
  it("returns a validated point for Point geometry", () => {
    const p = getCameraMarkerPoint(camera("dgtcam:1", { type: "Point", coordinates: [-3.94, 42.26] }));
    expect(p).toEqual({ id: "dgtcam:1", lng: -3.94, lat: 42.26, camera: expect.anything() });
  });

  it("returns null without geometry", () => {
    expect(getCameraMarkerPoint(camera("dgtcam:1", null))).toBeNull();
    expect(getCameraMarkerPoint(camera("dgtcam:1", undefined))).toBeNull();
  });

  it("returns null for out-of-range or non-finite coordinates", () => {
    expect(getCameraMarkerPoint(camera("a", { type: "Point", coordinates: [999, 42] }))).toBeNull();
    expect(getCameraMarkerPoint(camera("b", { type: "Point", coordinates: [NaN, 42] }))).toBeNull();
    expect(getCameraMarkerPoint(camera("c", { type: "Point", coordinates: [-3.9] }))).toBeNull();
  });
});

describe("dedupeCameraMarkers", () => {
  it("dedupes by camera id and skips invalid geometries", () => {
    const items = [
      camera("dgtcam:1", { type: "Point", coordinates: [-3.94, 42.26] }),
      camera("dgtcam:1", { type: "Point", coordinates: [-3.94, 42.26] }),
      camera("dgtcam:2", null),
    ];
    const out = dedupeCameraMarkers(items);
    expect(out.map((p) => p.id)).toEqual(["dgtcam:1"]);
  });
});
