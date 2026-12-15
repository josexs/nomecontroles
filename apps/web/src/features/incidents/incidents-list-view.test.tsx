/** @vitest-environment jsdom */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IncidentsListView } from "@/features/incidents/incidents-list-view";
import type { Incident } from "@/types/traffic";

vi.mock("next/link", () => ({
  // Minimal link stub: renders a plain anchor (no router needed).
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>
      {children}
    </a>
  ),
}));

function incident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: "dgt:1",
    road: "A-6",
    title: "Obras",
    description: "",
    location: "A-6 km 10",
    province: "Madrid",
    severity: "minor",
    status: "active",
    category: "works",
    reportedAt: null,
    updatedAt: null,
    source: { name: "DGT", kind: "official" },
    freshness: "live",
    observedAt: "2026-12-14T09:29:30Z",
    ...overrides,
  };
}

const baseQuery = { limit: 20, offset: 0 };
const baseSources: [] = [];

function renderList(incidents: Incident[], query: Record<string, unknown> = {}) {
  return render(
    <IncidentsListView
      incidents={incidents}
      total={incidents.length}
      limit={20}
      offset={0}
      mode="live"
      isEmpty={incidents.length === 0}
      query={{ ...baseQuery, ...query }}
      sourceStatus={baseSources}
    />,
  );
}

describe("IncidentsListView lifecycle", () => {
  it("shows one badge per lifecycle state", () => {
    renderList([
      incident({ id: "dgt:1", lifecycle: "current" }),
      incident({ id: "dgt:2", lifecycle: "unseen" }),
      incident({ id: "dgt:3", lifecycle: "resolved" }),
      incident({ id: "dgt:4", lifecycle: "historic" }),
    ]);
    const articles = screen.getAllByRole("article");
    expect(articles).toHaveLength(4);
    expect(within(articles[0] as HTMLElement).getByText("Vigente")).toBeInTheDocument();
    expect(within(articles[1] as HTMLElement).getByText("No observada")).toBeInTheDocument();
    expect(within(articles[2] as HTMLElement).getByText("Resuelta")).toBeInTheDocument();
    expect(within(articles[3] as HTMLElement).getByText("Histórica")).toBeInTheDocument();
  });

  it("renders no badge for records without lifecycle (old API payloads, demo)", () => {
    renderList([incident({ lifecycle: undefined })]);
    const articles = screen.getAllByRole("article");
    expect(articles).toHaveLength(1);
    expect((articles[0] as HTMLElement).textContent).not.toMatch(/Vigente|No observada|Resuelta|Histórica/);
  });

  it("shows first observation, labeled approximate report fallback and resolution", () => {
    renderList([
      incident({ id: "dgt:1", firstSeenAt: "2026-12-12T10:00:00Z", resolvedAt: null }),
      incident({ id: "dgt:2", firstSeenAt: undefined, reportedAt: "2026-12-10T08:00:00Z", resolvedAt: null }),
      incident({ id: "dgt:3", firstSeenAt: undefined, reportedAt: null, resolvedAt: "2026-12-13T12:00:00Z" }),
    ]);
    expect(screen.getByText(/Detectada:/)).toBeInTheDocument();
    // reportedAt is never presented as a confirmed first observation.
    expect(screen.getByText(/Reporte aprox\.:/)).toBeInTheDocument();
    expect(screen.queryByText("Detectada: 10/12")).toBeNull();
    expect(screen.getByText(/Resuelta:/)).toBeInTheDocument();
  });

  it("offers the lifecycle filter and keeps the selection", () => {
    renderList([incident()], { lifecycle: "unseen" });
    const select = screen.getByLabelText("Ciclo de vida") as HTMLSelectElement;
    expect(select.value).toBe("unseen");
    const options = within(select)
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    expect(options).toEqual(["", "current", "unseen", "resolved", "historic"]);
  });

  it("keeps the lifecycle filter in pagination links", () => {
    render(
      <IncidentsListView
        incidents={[incident()]}
        total={50}
        limit={20}
        offset={0}
        mode="live"
        isEmpty={false}
        query={{ ...baseQuery, lifecycle: "current" }}
        sourceStatus={[]}
      />,
    );
    const next = screen.getByText("Siguiente").closest("a");
    expect(next?.getAttribute("href")).toContain("lifecycle=current");
    expect(next?.getAttribute("href")).toContain("offset=20");
  });

  it("marks the filter as active when lifecycle is set", () => {
    renderList([incident()], { lifecycle: "resolved" });
    expect(screen.getByText(/filtradas/)).toBeInTheDocument();
    expect(screen.getByText("Limpiar")).toBeInTheDocument();
  });

  it("renders disabled pagination as non-interactive controls", () => {
    render(
      <IncidentsListView
        incidents={[incident()]}
        total={1}
        limit={20}
        offset={0}
        mode="live"
        isEmpty={false}
        query={{ ...baseQuery }}
        sourceStatus={[]}
      />,
    );
    const prev = screen.getByText("Anterior");
    const next = screen.getByText("Siguiente");
    expect(prev.closest("a")).toBeNull();
    expect(next.closest("a")).toBeNull();
    expect(prev).toHaveAttribute("aria-disabled", "true");
    expect(next).toHaveAttribute("aria-disabled", "true");
  });
});
