export type GuardDecision = { type: "allow" } | { type: "redirect"; to: "/login" };

/**
 * Fast-path route guard for the private panel. It only looks at cookie
 * *presence*: unauthenticated visits to private pages bounce to `/login`,
 * and `/login` always passes through.
 *
 * The backend session is the authority and every page revalidates it
 * server-side via `/me`. Deliberately there is no `/login` → `/` redirect
 * here: with a stale cookie and an unreachable API that redirect would loop
 * (`/` → `/login` → `/`). The login page itself redirects to `/` when the
 * session is valid.
 */
export function adminRouteDecision(pathname: string, hasSessionCookie: boolean): GuardDecision {
  if (pathname === "/login" || pathname.startsWith("/login/")) return { type: "allow" };
  return hasSessionCookie ? { type: "allow" } : { type: "redirect", to: "/login" };
}
