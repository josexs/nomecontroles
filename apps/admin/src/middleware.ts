import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { adminRouteDecision } from "@/lib/auth-guard";

const SESSION_COOKIE = "nome_admin_session";

export function middleware(request: NextRequest) {
  const decision = adminRouteDecision(request.nextUrl.pathname, request.cookies.has(SESSION_COOKIE));
  if (decision.type === "allow") return NextResponse.next();
  return NextResponse.redirect(new URL(decision.to, request.url));
}

export const config = {
  // The /api/* paths are proxied to the backend via vercel.json routes and
  // must never be intercepted here: login POSTs carry no cookie yet, and API
  // errors must stay JSON (401/403/...) instead of HTML redirects.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|api/).*)"],
};
