import { describe, expect, it } from "vitest";
import { searchFallbackPlaces } from "./route-fallback-places";

describe("searchFallbackPlaces", () => {
  it("returns Madrid for 'Madrid'", () => {
    const res = searchFallbackPlaces("Madrid");
    expect(res.length).toBeGreaterThan(0);
    expect(res[0].name).toBe("Madrid");
    expect(res[0].lat).toBeCloseTo(40.4168, 2);
    expect(res[0].lon).toBeCloseTo(-3.7038, 2);
  });

  it("is case/diacritic insensitive", () => {
    const res = searchFallbackPlaces("malaga");
    expect(res[0].name).toBe("Málaga");
  });

  it("returns empty for short/unknown query", () => {
    expect(searchFallbackPlaces("M")).toEqual([]);
    expect(searchFallbackPlaces("zzzzzz")).toEqual([]);
  });
});
