/** @vitest-environment jsdom */
import { act, render } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

let mockPathname = "/";
let mockSearch = "";
let mockPending = false;

vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: mockPending }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(mockSearch),
}));

import { NavigationProgressProvider, useReportLinkPending } from "@/components/navigation/navigation-progress";

function Reporter({ id }: { id: string }) {
  useReportLinkPending(id);
  return null;
}

function Harness({ id = "a" }: { id?: string }) {
  return (
    <NavigationProgressProvider>
      <Reporter id={id} />
    </NavigationProgressProvider>
  );
}

describe("NavigationProgressProvider", () => {
  beforeEach(() => {
    mockPathname = "/";
    mockSearch = "";
    mockPending = false;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the progress bar after delay when a link is pending", () => {
    mockPending = true;
    const { container } = render(<Harness />);
    const bar = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(bar.className).toContain("opacity-0");
    act(() => { vi.advanceTimersByTime(130); });
    expect(bar.className).toContain("opacity-100");
  });

  it("does not show bar for very fast navigation (pending clears before delay)", () => {
    mockPending = true;
    const { container, rerender } = render(<Harness />);
    mockPending = false;
    rerender(<Harness />);
    act(() => { vi.advanceTimersByTime(200); });
    const bar = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(bar.className).toContain("opacity-0");
  });

  it("clears progress when route changes", () => {
    mockPending = true;
    const { container, rerender } = render(<Harness />);
    act(() => { vi.advanceTimersByTime(130); });
    const bar = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(bar.className).toContain("opacity-100");

    mockPathname = "/incidencias";
    mockPending = false;
    rerender(<Harness />);
    act(() => { vi.advanceTimersByTime(200); });
    expect(bar.className).toContain("opacity-0");
  });
});
