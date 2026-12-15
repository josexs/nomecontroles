/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LifecycleBadge } from "@/components/ui/status";

describe("LifecycleBadge", () => {
  it.each([
    ["current", "Vigente"],
    ["unseen", "No observada"],
    ["resolved", "Resuelta"],
    ["historic", "Histórica"],
  ] as const)("communicates %s as text, not color alone", (lifecycle, label) => {
    render(<LifecycleBadge lifecycle={lifecycle} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
