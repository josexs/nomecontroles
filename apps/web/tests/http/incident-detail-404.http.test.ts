import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import http from "node:http";
import path from "node:path";

const WEB_DIR = path.resolve(__dirname, "../..");
const NEXT_BIN = path.join(WEB_DIR, "node_modules/next/dist/bin/next");

let nextProc: ChildProcess | undefined;
let apiServer: http.Server | undefined;
let baseUrl = "";
let apiPort = 0;

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return reject(new Error("No port"));
      resolve(addr.port);
    });
  });
}

function waitFor(url: string, proc: ChildProcess | undefined, timeoutMs = 45000): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      if (proc?.exitCode !== null && proc?.exitCode !== undefined) {
        return reject(new Error(`next exited early with code ${proc.exitCode}`));
      }
      try {
        const res = await fetch(url);
        if (res.status > 0) return resolve();
      } catch {}
      if (Date.now() - start > timeoutMs) return reject(new Error(`timeout waiting for ${url}`));
      setTimeout(tick, 300);
    };
    tick();
  });
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: WEB_DIR, env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`))));
  });
}

async function stopProc(proc: ChildProcess | undefined): Promise<void> {
  if (!proc || proc.exitCode !== null) return;
  proc.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (proc.exitCode === null) proc.kill("SIGKILL");
      resolve();
    }, 5000);
    proc.once("exit", () => { clearTimeout(timer); resolve(); });
  });
}

beforeAll(async () => {
  // Fresh build: remove previous output so we never test a stale .next.
  rmSync(path.join(WEB_DIR, ".next"), { recursive: true, force: true });

  apiServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/api/v1/incidents/")) {
      const id = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      if (id === "exists") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: { id: "exists", road: "A-1", title: "Obra", description: "desc", location: "Madrid", province: "Madrid", municipality: "Madrid", autonomousCommunity: "Madrid", direction: null, severity: "minor", status: "active", category: "works", reportedAt: null, updatedAt: null, startAt: null, endAt: null, geometry: { type: "Point", coordinates: [-3.7, 40.4] }, laneInfo: null, source: { name: "DGT", kind: "official" }, observedAt: null, freshness: "live", firstSeenAt: null, resolvedAt: null, lastRunId: null, lifecycle: "current" }, meta: {} }));
        return;
      }
      if (id === "timeout") {
        // never respond (simulates upstream timeout)
        return;
      }
      if (id === "server-error") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "boom" }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }
    if (url.pathname === "/api/v1/incidents") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [], meta: { total: 0, limit: 50, offset: 0 } }));
      return;
    }
    if (url.pathname === "/api/v1/status") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: { sources: [] }, meta: {} }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end("{}");
  });
  apiPort = await listen(apiServer);

  const env = { ...process.env, API_BASE_URL: `http://127.0.0.1:${apiPort}`, NEXT_PUBLIC_API_BASE_URL: `http://127.0.0.1:${apiPort}` };
  await run(process.execPath, [NEXT_BIN, "build"], env);

  // Port 0 for Next server
  const probe = http.createServer();
  const nextPort = await listen(probe);
  await new Promise<void>((resolve) => probe.close(() => resolve()));

  nextProc = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(nextPort)], {
    cwd: WEB_DIR,
    env: { ...env, PORT: String(nextPort) },
    stdio: "ignore",
  });
  baseUrl = `http://127.0.0.1:${nextPort}`;
  await waitFor(`${baseUrl}/incidencias`, nextProc, 45000);
}, 180000);

afterAll(async () => {
  await stopProc(nextProc);
  if (apiServer) await new Promise<void>((resolve) => apiServer!.close(() => resolve()));
});

describe("incident detail HTTP status (real next server, fresh build)", () => {
  it("returns 200 for existing incident", async () => {
    const res = await fetch(`${baseUrl}/incidencias/exists`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain("A-1");
  });

  it("returns 404 for missing incident (API 404)", async () => {
    const res = await fetch(`${baseUrl}/incidencias/missing-123`);
    const text = await res.text();
    expect(res.status).toBe(404);
    expect(text).toContain("This page could not be found");
  });

  it("returns 200 with error UI when API returns 500 (no fake 404)", async () => {
    const res = await fetch(`${baseUrl}/incidencias/server-error`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain("No se pudo cargar la incidencia");
  });

  it("returns 200 with error UI when API times out (no fake 404)", async () => {
    const res = await fetch(`${baseUrl}/incidencias/timeout`, { signal: AbortSignal.timeout(40000) });
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain("No se pudo cargar la incidencia");
  }, 45000);

  it("keeps incidents list working", async () => {
    const res = await fetch(`${baseUrl}/incidencias`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("Incidencias");
  });
});
