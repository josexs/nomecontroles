import { describe, expect, it } from "vitest";
import type { Camera, Incident, SpeedControl } from "@/types/traffic";
import { cameraPositionDetails } from "./cameras";
import { dedupeDgtIncidentRecords, dedupePublishedSpeedControls, speedControlMatchesId } from "./traffic-dedupe";

function radar(id: string, direction = "positive"): SpeedControl {
  return {
    id,
    sourceId: id,
    kind: "fixed",
    name: "A-2 · km 15,0",
    road: "A-2",
    province: "Madrid",
    provinceIne: "28",
    kilometerPoint: 15.04,
    direction,
    geometry: { type: "Point", coordinates: [-3.537841, 40.447235] },
    source: { name: "DGT (NAP DATEX2 radares fijos y tramos)", kind: "official" },
    freshness: "live",
  } as SpeedControl;
}

function incident(recordId: string, overrides: Partial<Incident> = {}): Incident {
  return {
    id: `dgt:sit:8212884:rec:${recordId}`,
    sourceId: `sit:8212884:rec:${recordId}`,
    road: "A-3",
    title: "Obras en la vía",
    description: "Causa: roadMaintenance. Detalle: roadMaintenanceType=roadworks",
    location: "Madrid · km 16.4",
    province: "Madrid",
    direction: "positive",
    laneInfo: "rightLane",
    severity: "unknown",
    status: "active",
    category: "works",
    reportedAt: "2026-12-20T08:00:00Z",
    updatedAt: "2026-12-20T08:00:00Z",
    startAt: "2026-12-20T08:00:00Z",
    endAt: null,
    geometry: { type: "Point", coordinates: [-3.543184, 40.345875] },
    source: { name: "DGT (NAP DATEX2 v3.7 incidents)", kind: "official" },
    freshness: "live",
    ...overrides,
  } as Incident;
}

describe("source-aware traffic deduplication", () => {
  it("collapses exact radar copies but retains opposite directions", () => {
    const sameDirection = dedupePublishedSpeedControls([radar("dgrad:one"), radar("dgrad:two")]);
    expect(sameDirection).toHaveLength(1);

    const oppositeDirections = dedupePublishedSpeedControls([radar("dgrad:one"), radar("dgrad:two", "negative")]);
    expect(oppositeDirections).toHaveLength(2);
  });

  it("keeps merged radar ids as aliases for saved links", () => {
    const [canonical] = dedupePublishedSpeedControls([radar("dgrad:one"), radar("dgrad:two")]);

    expect(canonical.id).toBe("dgrad:one");
    expect(canonical.mergedIds).toEqual(["dgrad:one", "dgrad:two"]);
    expect(speedControlMatchesId(canonical, "dgrad:two")).toBe(true);
    expect(speedControlMatchesId(canonical, "dgrad:other")).toBe(false);
  });

  it("collapses identical records in one DGT situation and retains lane/direction differences", () => {
    const duplicateRecords = dedupeDgtIncidentRecords([incident("11374304"), incident("11374305")]);
    expect(duplicateRecords).toHaveLength(1);

    const distinctRecords = dedupeDgtIncidentRecords([
      incident("11374304"),
      incident("11374305", { direction: "negative" }),
      incident("11374306", { laneInfo: "leftLane" }),
    ]);
    expect(distinctRecords).toHaveLength(3);
  });

  it("keeps records without geometry because their physical identity is unverified", () => {
    expect(dedupeDgtIncidentRecords([incident("one", { geometry: null }), incident("two", { geometry: null })])).toHaveLength(2);
  });
});

describe("camera position details", () => {
  it("shows the published kilometer and direction on a camera result", () => {
    const camera = {
      kilometerPoint: 452.3,
      direction: "negative",
    } as Camera;

    expect(cameraPositionDetails(camera)).toEqual(["km 452,3", "Sentido negativo (decreciente)"]);
  });

  it("falls back to source coordinates or identifier when the feed has no kilometer or direction", () => {
    expect(cameraPositionDetails({
      sourceId: "167941",
      geometry: { type: "Point", coordinates: [-3.2, 40.4] },
    } as Camera)).toEqual(["Coordenadas 40.4000, -3.2000"]);
    expect(cameraPositionDetails({ sourceId: "167941" } as Camera)).toEqual(["Código DGT 167941"]);
  });
});
