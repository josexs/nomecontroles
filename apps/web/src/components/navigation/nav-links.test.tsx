/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";

let mockPathname = "/";
let mockPending = false;

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: mockPending }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/navigation/navigation-progress", () => ({
  useReportLinkPending: () => {},
}));

import { SidebarNav, BottomNav } from "@/components/navigation/nav-links";

describe("SidebarNav", () => {
  beforeEach(() => {
    mockPathname = "/";
    mockPending = false;
  });

  it("marks the active route with aria-current", () => {
    mockPathname = "/incidencias";
    render(<SidebarNav />);
    expect(screen.getByRole("link", { name: /Incidencias/i })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /Inicio/i })).not.toHaveAttribute("aria-current");
  });

  it("shows pending feedback text for the pending link", () => {
    mockPathname = "/";
    mockPending = true;
    render(<SidebarNav />);
    // pending sr-only labels are rendered by link contents
    expect(screen.getAllByText("Cargando…").length).toBeGreaterThan(0);
  });
});

describe("BottomNav", () => {
  beforeEach(() => {
    mockPathname = "/";
    mockPending = false;
  });

  it("renders mobile nav links and marks active route", () => {
    mockPathname = "/mapa";
    render(<BottomNav />);
    expect(screen.getByRole("link", { name: /Mapa/i })).toHaveAttribute("aria-current", "page");
  });
});
