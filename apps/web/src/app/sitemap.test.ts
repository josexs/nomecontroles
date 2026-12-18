import { describe, it, expect } from "vitest";
import sitemap from "./sitemap";

describe("sitemap", () => {
  it("includes expected routes without hardcoded lastModified", () => {
    const entries = sitemap();
    const paths = entries.map((e) => new URL(e.url).pathname);

    expect(paths).toEqual([
      "/",
      "/incidencias",
      "/mapa",
      "/camaras",
      "/controles",
      "/estadisticas",
      "/buscar",
      "/rutas",
    ]);

    for (const entry of entries) {
      // No invented/hardcoded modification date.
      expect(entry).not.toHaveProperty("lastModified");
    }
  });
});
