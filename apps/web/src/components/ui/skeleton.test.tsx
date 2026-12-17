/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ListRowsSkeleton, PageHeaderSkeleton } from "@/components/ui/skeleton";

describe("Skeletons", () => {
  it("renders page header skeleton placeholders", () => {
    const { container } = render(<PageHeaderSkeleton />);
    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
  });

  it("renders requested number of list rows", () => {
    const { container } = render(<ListRowsSkeleton rows={4} />);
    // each row has the py-4 class container
    expect(container.querySelectorAll('.divide-y > div').length).toBe(4);
  });
});
