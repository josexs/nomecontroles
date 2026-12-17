import { describe, expect, it } from "vitest";
import { safeDecodePathParam } from "./utils";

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
