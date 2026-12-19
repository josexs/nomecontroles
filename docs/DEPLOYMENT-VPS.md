# Deployment (VPS Docker + Traefik) — PREPARATION ONLY

**Status:** preparation/design. **This document does NOT authorize deployment.**  
No VPS/Traefik/Vercel/Render/Atlas changes are performed by this phase.

## Scope

Moves only the FastAPI backend (`apps/api`) to a Docker container on the XSMusic VPS behind existing Traefik. Web/Admin remain on Vercel. MongoDB remains on Atlas (no data migration).

## Preconditions (must be true before any future deploy)

- T8.1 conditions closed: Atlas egress IP allowlist confirmed, Traefik trusted real-IP/origin-secret header strategy validated, API subdomain chosen, admin login e2e validated.
- XSMusic unchanged (4 SSR workers/protections intact).
- Schedulers/ingestas remain disabled initially (`DGT_*_POLL_INTERVAL_SECONDS=0`, `INCIDENT_PURGE_ENABLED=false`, `ADMIN_INGEST_ENABLED=false`).
- Secrets provided only via secure env file outside repo.
- Traefik middleware(s) for trusted `x-origin-secret` injection / client-IP handling are defined and validated **before** exposing admin endpoints. Do not trust `X-Forwarded-For`.

## Build image

From `apps/api/`:

```bash
docker build -t nomecontroles-api:local .
```

Notes:
- Multi-stage, Python 3.12-slim, production deps only (`pip install .`).
- Runs as non-root user (`uid/gid 10001`).
- No `.env`/secrets copied (see `.dockerignore`).
- Internal port fixed to `8000` (coordinated with compose/healthcheck/Traefik label).

## Configure env (outside repo)

Copy `apps/api/.env.production.example` to a secure path on the operator machine/VPS (outside git), fill real values:

- `MONGODB_URI` (required in production; Atlas)
- `CORS_ORIGINS` (explicit real Vercel web+admin origins, no `*`, no placeholders)
- `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH`
- `PROXY_ORIGIN_SECRET` (must match proxy-injected secret)
- Keep schedulers/ingest disabled.

Do not commit the real env file.

## Compose (reference)

`apps/api/docker-compose.vps.yml` is a preparation template.

Required variables:
- `ENV_FILE` (path to real env file outside repo; compose fails if missing)
- `TRAEFIK_DOCKER_NETWORK`
- `API_DOMAIN`
- `TRAEFIK_CERTRESOLVER`

Optional: `IMAGE_TAG`, `TRAEFIK_ROUTER_NAME`, `TRAEFIK_ENTRYPOINTS`.

Port policy: internal port is fixed to `8000`. Do not parameterize `API_PORT` independently in compose without updating healthcheck/expose/Traefik label/Dockerfile coherently.

Traefik middlewares: not enabled by default to avoid invalid labels. When Traefik middlewares are validated, add a router `middlewares` label with the real middleware names (format: `<name>@<provider>`, comma-separated). This is required for the safe proxy-header contract (`x-origin-secret` / trusted real IP). Do not trust `X-Forwarded-For`.

Validate config (no deploy):

```bash
# Should FAIL (ENV_FILE required):
docker compose -f docker-compose.vps.yml config

# Should PASS (dummy routing vars + explicit env file):
ENV_FILE=./.env.production.example \
TRAEFIK_DOCKER_NETWORK=<traefik-network> \
API_DOMAIN=api.example.invalid \
TRAEFIK_CERTRESOLVER=<certresolver> \
docker compose -f docker-compose.vps.yml config
```

## Runtime constraints

- 1 service, 1 replica, 1 Uvicorn process (factory entrypoint `python -m nomecontroles_api.main`).
- No `--reload`.
- No host ports published (`expose` only; Traefik routes internally).
- `read_only: true`, tmpfs `/tmp`.
- Resources: `cpus: 0.50`, `mem_limit: 384m`, `memswap_limit: 384m`.
- Logs: json-file `max-size=10m`, `max-file=3`.
- Restart: `unless-stopped`; `init: true`; Dockerfile sets `STOPSIGNAL SIGTERM`.
- Healthcheck: Python stdlib GET `http://127.0.0.1:8000/health`.

## Traefik / network

- Attach only to existing external Traefik network (name parameterized).
- Router/TLS labels are parameterized; do not guess entrypoint/certresolver/middleware names.
- Real-IP/origin-secret trust must be resolved per T8.1 before exposing admin endpoints.

## MongoDB Atlas

- No migration. Atlas remains source of truth.
- VPS egress IP must be allowlisted in Atlas before production use.
- Startup performs Mongo ping and index creation (metadata operation).

## Rollback (conceptual)

- Revert Vercel web/admin API envs to previous Render backend.
- Stop/remove Nomecontroles container/routing on VPS.
- Keep Atlas unchanged. No local data to migrate.

## Reproducibility note

Build uses `pyproject.toml` dependency ranges (preexisting project choice). No lockfile-based image pinning was introduced in this phase. For stronger reproducibility, handle dependency locking as a separate controlled change.

## What this phase did NOT do

- No deploy, no VPS connection, no Traefik/XSMusic/Vercel/Render/Atlas changes.
- No schedulers enabled. No business logic changes.
