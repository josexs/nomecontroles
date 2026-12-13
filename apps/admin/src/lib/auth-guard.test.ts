import { describe, expect, it } from "vitest";
import { adminRouteDecision } from "@/lib/auth-guard";

describe("adminRouteDecision", () => {
  it("redirects private pages to login without a session cookie", () => {
    expect(adminRouteDecision("/", false)).toEqual({ type: "redirect", to: "/login" });
    expect(adminRouteDecision("/otra", false)).toEqual({ type: "redirect", to: "/login" });
  });

  it("allows private pages with a session cookie present", () => {
    expect(adminRouteDecision("/", true)).toEqual({ type: "allow" });
  });

  it("always lets the login page through (it self-redirects when valid)", () => {
    expect(adminRouteDecision("/login", false)).toEqual({ type: "allow" });
    // No /login -> / redirect here: with a stale cookie and an unreachable
    // API that redirect would loop (/ -> /login -> /).
    expect(adminRouteDecision("/login", true)).toEqual({ type: "allow" });
  });
});
