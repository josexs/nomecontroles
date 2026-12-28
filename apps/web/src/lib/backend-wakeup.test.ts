import { describe, expect, it } from "vitest";
import { isTransientBackendIssue, WAKEUP_BACKOFF_MS, WAKEUP_MAX_ATTEMPTS } from "./backend-wakeup";

describe("backend-wakeup", () => {
  it("treats timedOut fallback as transient", () => {
    expect(isTransientBackendIssue({ timedOut: true, mode: "demo-fallback" })).toBe(true);
  });

  it("treats network/502/503/504 fallback as transient", () => {
    expect(isTransientBackendIssue({ mode: "demo-fallback", error: "API error 502" })).toBe(true);
    expect(isTransientBackendIssue({ mode: "demo-fallback", error: "fetch failed" })).toBe(true);
  });

  it("does not treat live mode as transient", () => {
    expect(isTransientBackendIssue({ mode: "live", timedOut: false })).toBe(false);
  });

  it("has bounded backoff policy", () => {
    expect(WAKEUP_MAX_ATTEMPTS).toBe(5);
    expect(WAKEUP_BACKOFF_MS.length).toBe(5);
    expect(WAKEUP_BACKOFF_MS[0]).toBeGreaterThan(0);
  });
});
