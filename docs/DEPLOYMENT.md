# Deployment runbook — Vercel Hobby + Render Free + Atlas M0

Target: public Next.js SSR (web), admin Next.js SSR (admin), FastAPI (Render
Frankfurt), MongoDB Atlas M0. 0 €/month, no custom domain, no Cloudflare.
Nothing here creates resources or deploys: it is the ordered procedure for a
future deployment phase, plus the acceptance gates.

Related: `SECURITY.md` (repo hygiene), `MONGODB-ATLAS.md`, `ADMIN.md`.

## 0. Naming reference (no values)

- Backend proxy secret: `PROXY_ORIGIN_SECRET` (Render env) and `ORIGIN_SECRET`
  (Vercel project env, type **Secret**, Production). Same value on both sides.
  Generate with `openssl rand -hex 32`. Never commit it, never put it in
  `NEXT_PUBLIC_*`, never log it. (Also add the bare name
  `PROXY_ORIGIN_SECRET=` to `apps/api/.env.example` when the editor policy
  allows; the variable is already supported by `Settings`.)
- Render service host placeholder: `BACKEND_HOST` (Vercel env, e.g.
  `nomecontroles-api-xxxx.onrender.com`, known only after creating the
  Render service). Referenced as `${BACKEND_HOST}` in
  `apps/admin/vercel.json`; no host is hardcoded in the repo.

## 1. Vercel project: web (public)

1. New project → import `josexs/nomecontroles` → Root Directory `apps/web`.
2. Framework preset Next.js, Production branch `feat/first-real-ingestion`
   (or `main` after PR #19 merges — owner decides).
3. Environment variables (Production; Preview copies as needed):
   - `NEXT_PUBLIC_API_BASE_URL=https://<render-api-host>` (direct Render URL)
   - `NEXT_PUBLIC_MAP_STYLE_URL` (existing value)
   - `APP_PUBLIC_BASE_URL=https://<web>.vercel.app` (sitemap/robots)
4. No `vercel.json` needed. Public traffic never uses the admin proxy.

## 2. Vercel project: admin (private panel)

1. New project → same repo → Root Directory `apps/admin`.
2. Env vars (Production):
   - `NEXT_PUBLIC_API_BASE_URL=/api` (browser only: relative → same-origin → rewrite proxy).
     Public by design (`NEXT_PUBLIC_*` is statically embedded in the client bundle).
   - `API_INTERNAL_URL=https://<render-api-host>` (server only: absolute backend URL
     used by SSR Server Components; **private, no `NEXT_PUBLIC_` prefix**, never embedded
     in the client bundle — resolved at runtime, fails explicitly if missing/invalid).
   - `ORIGIN_SECRET` — type **Secret**, Production only. The value, never the name, stays private.
   - `BACKEND_HOST` — type Config — Render API hostname (no scheme, no `https://`).
   `NEXT_PUBLIC_API_BASE_URL` and `API_INTERNAL_URL` must both be set in Production
   before deploying: without the server variable the dashboard cannot render
   (explicit error, never a silent relative fetch).
3. `apps/admin/vercel.json` (already in repo) does the rest:
   - `routes` + `transforms`: closed allowlist (login/logout POST; me/overview/runs GET;
     run detail GET with `[A-Za-z0-9_-]{1,128}`; session ingest POST only for
     `dgt_incidents_v37|dgt_cameras_v37|dgt_radars_v1`), fixed `dest` on
     `${BACKEND_HOST}`, `op: "set"` on `x-origin-secret` (overwrites any
     visitor-supplied value). Legacy `X-Admin-Key` endpoints (`/ingest/dgt-*`)
     are **not listed** and therefore unreachable through the proxy.
    - Any future ingestion source requires updating both allowlists together:
      `vercel.json` here and `_MANUAL_TRIGGER_ALLOWLIST` in the backend.
   - `headers`: `x-vercel-enable-rewrite-caching: 0` on `/api/v1/admin/*`
     (defence in depth; the backend also sends `Cache-Control: private, no-store`).
   - `src/middleware.ts` matcher excludes `api/` so proxied calls (incl. the
     cookieless login POST) are never redirected to `/login` as HTML.
4. Keep SSR as-is: no `output: export`, middleware/cookies/Server Components stay.

## 3. Render service: `nomecontroles-api` (Frankfurt)

1. New **Web Service** (existing `My Workspace`; do not touch `questions-server`).
   Region Frankfurt, plan **Free**, Python, single instance.
2. Build: `pip install -e .` (or `pip install .`) from `apps/api`
   (root dir `apps/api`); start: `python -m nomecontroles_api.main`
   (uvicorn factory, single worker; respects `API_PORT`).
3. Health check path: `/health`.
4. Env vars (names only; values via Render dashboard):
   `APP_ENV=production`, `API_HOST=0.0.0.0`, `LOG_LEVEL`,
   `CORS_ORIGINS` (see §4), `MONGODB_URI`, `MONGODB_DB`,
   `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_MAX_AGE_SECONDS`,
   `ADMIN_LOGIN_MAX_ATTEMPTS`, `ADMIN_LOGIN_WINDOW_SECONDS`,
   `ADMIN_INGEST_ENABLED=false`, `PROXY_ORIGIN_SECRET` (= `ORIGIN_SECRET` value),
   `DGT_*_TIMEOUT/STALE` (defaults), `ROUTING_*` (defaults).
   Scheduler stays `0/0/0` (manual-only ingestions).

## 4. `CORS_ORIGINS` (after Vercel domains exist)

Set to exactly the two Vercel origins, comma-separated:
`https://<admin>.vercel.app,https://<web>.vercel.app`.
The admin origin is required for the CSRF `Origin` check on cookie POSTs;
the web origin for direct browser reads. Never `*` with credentials.

## 5. Secret rotation (`ORIGIN_SECRET` / `PROXY_ORIGIN_SECRET`)

Rotating without dual-secret support does **not** interrupt authentication or
CSRF: while the values differ, requests simply stop trusting `x-real-ip` and
fall back to the existing `request.client.host` key (only per-visitor IP
attribution is temporarily lost). Order: update Vercel `ORIGIN_SECRET` →
redeploy admin → update Render `PROXY_ORIGIN_SECRET` → redeploy API.
Dual-secret acceptance remains optional, never required for zero-downtime rotation.
Stale sessions are unaffected (the secret gates IP trust, not session validity).

## 6. Atlas (NOT authorized yet — checklist for the owner)

1. Network Access: allowlist Render Frankfurt outbound ranges (shared ranges;
   alternative `0.0.0.0/0` is strictly worse — owner decides).
2. Dedicated least-privilege user for Nomecontroles (no `atlasAdmin`).
3. Confirm cluster region near Frankfurt. No user/role/network change is part
   of this phase.

## 7. Deploy order

Render API → Atlas network/user → `CORS_ORIGINS` + secret set from real hosts →
Vercel admin → Vercel web → acceptance tests (§8). Rollback = redeploy previous
good deployment in each dashboard (Vercel instant rollback; Render redeploy of
prior commit). No data migration exists to undo (Atlas untouched by deploys).

## 8. Acceptance tests (run post-deploy, not before)

- T0: Render dashboard shows headroom in the 750 h/month quota.
- T1–T5: login → first-party `Set-Cookie` (no `Domain`, HttpOnly/Secure/Lax),
  session persists across reloads, logout revokes (old token → 401).
- T6: foreign `Origin` → 403. T7: no session → 401 JSON (never HTML).
- T8: repeat `GET /admin/me` with two sessions → always `x-vercel-cache: MISS`,
  private responses never shared.
- T9: ~66 s session ingest through the proxy → 200 (validates the 120 s
  platform timeout end-to-end). No production ingestion outside this gate.
- T10: legacy/key/unknown routes and disallowed methods → 404/405 without
  reaching Render (Vercel Observability: External Origins shows no call).

## 9. Hard limits to respect

Hobby: 100 GB transfer, 1 M invocations, functions 300 s max (only relevant if
Route Handlers are ever added — the proxy itself uses zero functions).
Render Free: 750 h/month/workspace, sleep after 15 min idle (~1 min wake),
100 min max response. Vercel ToS Hobby: personal/non-commercial only, pausable
without notice.
