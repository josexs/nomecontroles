import { NextResponse } from "next/server";

const DEFAULT_API_BASE = "http://localhost:8000";
const UPSTREAM_TIMEOUT_MS = 25_000;
const ALLOWED_PATH = new RegExp("^(?:health|api/v1/(?:incidents|cameras|speed-controls|routes|status)(?:/|$))");

function upstreamBase(): string {
  return (process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || DEFAULT_API_BASE).replace(/\/+$/, "");
}

function upstreamPath(segments: string[] | undefined): string | null {
  if (!segments?.length || segments.some((segment) => !segment || segment === "." || segment === "..")) return null;
  const path = segments.join("/");
  return ALLOWED_PATH.test(path) ? path : null;
}

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ path?: string[] }> }): Promise<Response> {
  const { path } = await context.params;
  const suffix = upstreamPath(path);
  if (!suffix) {
    return NextResponse.json({ error: "Endpoint no disponible" }, { status: 404 });
  }

  const incoming = new URL(request.url);
  const target = new URL(`${upstreamBase()}/${suffix}`);
  target.search = incoming.search;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(target, {
      signal: controller.signal,
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "User-Agent": "nomecontroles-web/0.1 (+https://github.com/josexs/nomecontroles)",
      },
    });
    const body = await upstream.arrayBuffer();
    return new Response(body, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") ?? "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "Servicio de datos no disponible" }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
