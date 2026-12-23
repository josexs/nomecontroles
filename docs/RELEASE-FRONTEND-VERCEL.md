# Release frontend (Vercel) — CI/CD por GitHub Actions (CLI)

> Estado: **integrado en `master`**. El CI general valida `apps/web` y sirve como gate de SHA para los workflows manuales de Vercel; la orquestación automática de producción se documenta por separado.

## Objetivo

Publicar el frontend `apps/web` (`nomecontroles-web`) en Vercel de forma **trazable** (SHA + stage run + deployment ID), sin conectar la integración Git nativa de Vercel, usando GitHub Actions + Vercel CLI + Vercel REST API (contrato verificado).

## Arquitectura (3 workflows)

| Workflow | Archivo | Disparador | Secretos Vercel | Publica en prod |
|---|---|---|---:|---:|
| CI general | `.github/workflows/ci.yml` | `pull_request`, `push` a `master` y `workflow_dispatch` | No | No |
| Web Stage Production | `.github/workflows/web-stage-production.yml` | `workflow_dispatch` manual | Sí (`staged-production`) | No (sin dominio) |
| Web Promote Production | `.github/workflows/web-promote-production.yml` | `workflow_dispatch` manual | Sí (`production`) | Sí (promote) |

### 1) CI general (validación y gate)
- `.github/workflows/ci.yml` se ejecuta en cada `pull_request`, en cada `push` a `master` y manualmente mediante `workflow_dispatch`.
- Ejecuta las comprobaciones completas de `apps/web` (test/typecheck/lint/build), `apps/admin` (test/typecheck/lint/build) y `apps/api` (pytest).
- Los workflows manuales de stage/promote consultan este CI y exigen un run `push` a `master`, completado con éxito y asociado al SHA exacto. La consulta es paginada y fail-closed.
- No requiere secretos de Vercel; permisos mínimos para validar.

### 2) Web Stage Production (preparación)
- Input: `expected_sha` (SHA completo).
- Solo desde rama `master`. Valida SHA en `origin/master` y gate CI: `ci.yml` en `event=push`, `head_branch=master`, `head_sha` exacto, `status=completed`, `conclusion=success` (consulta paginada, fail-closed).
- `vercel pull --environment=production` + verificación silenciosa de proyecto/org y de `NEXT_PUBLIC_API_BASE_URL=https://nomecontroles-api.onrender.com` (sin imprimir valores).
- `vercel build --prod` → `vercel deploy --prebuilt --prod --skip-domain --yes` con meta `releaseSha/releaseRunId/releaseWorkflow`.
- **B1:** verificación autoritativa por Vercel REST API `GET /v13/deployments/{idOrUrl}?teamId=...` (Bearer token por env). Confirma `id,url,readyState,target,name,projectId,team.id,meta.releaseSha`. `deploymentUrl` se normaliza a hostname canónico bare `*.vercel.app` (sin esquema/ruta/query/credenciales/puerto). Falla cerrado.
- Sube manifiesto `web-stage-manifest-<sha>` (SHA, run IDs, workflow, ref, deployment verificado, validaciones).

### 3) Web Promote Production (promoción)
- Inputs: `stage_run_id` + `expected_sha` (sin URL de deployment manual). **H2:** deriva candidato desde manifiesto de stage.
- Valida: master only; SHA en master; gate CI push/master/SHA/workflow completed+success (paginado, fail-closed); run de stage existe/pertenece a repo y a `.github/workflows/web-stage-production.yml`, success, master, `workflow_dispatch`, mismo SHA; descarga artefacto manifiesto; valida manifiesto.
- **B1:** valida `deploymentUrl` como hostname canónico bare `*.vercel.app` (rechaza esquema/ruta/trailing slash/query/userinfo/puerto/host externo). Consulta Vercel API para el deployment del manifiesto y valida proyecto/team/READY/target production/nombre/releaseSha/id/url normalizada. Captura producción actual por API (normalización estricta; URL inválida falla cerrado, no se conserva silenciosamente).
- **M1:** genera y sube manifiesto `web-promote-pre-*` antes de promover. Si falla promote/smoke, queda evidencia (sin rollback automático).
- **M2:** `vercel promote --scope=$VERCEL_ORG_ID` (ID enmascarado). Contrato de `--scope` en CLI 69.8.0 no verificado en este entorno; la identidad fuerte se aplica por API (`team.id` + `projectId` + deployment verificado). Si falla scope, falla cerrado.
- Construye `https://<deployment-host>` exactamente una vez (host normalizado). Promueve el mismo deployment (`vercel promote --yes`). Verifica por API que el dominio prod apunta al deployment promovido (ID/proyecto/READY/target=production/SHA cuando presente). Smoke GET-only (`/`, `/camaras`) con bloqueo de redirects a host distinto y validación HTTPS/host final. Sube manifiesto final `web-promote-final-*`.

## Contratos (B1/M1/M2)

- Vercel API: `GET https://api.vercel.com/v13/deployments/{idOrUrl}` (Bearer por env, `teamId=<VERCEL_ORG_ID>`). Campos usados: `id`, `url`, `name`, `readyState`, `target`, `projectId`, `team.id`, `meta.releaseSha`. No se imprime respuesta completa.
- `deploymentUrl`: hostname canónico **sin esquema** `*.vercel.app` (normalizado desde API/manifest). Se permite normalizar `https://<host>.vercel.app` (sin ruta) a hostname bare; se rechazan `http://`, doble esquema, cualquier `/` (incluido trailing slash), query, fragment, credenciales, puerto y host externo. Promote construye `https://` una sola vez.
- Gate CI: run válido solo si `workflow=ci.yml`, `event=push`, `head_branch=master`, `head_sha=expected_sha`, `status=completed`, `conclusion=success`; consulta paginada (`per_page=100`, cap páginas) fail-closed.
- `vercel promote --scope`: se pasa `VERCEL_ORG_ID` (enmascarado). Limitación: contrato exacto CLI 69.8.0 no verificado en entorno; no se inventa slug. La identidad se valida por API (team.id/projectId).

## Orden de ejecución

1. Merge/push a `master` → CI verde para el SHA (incluye commits docs-only).
2. `workflow_dispatch` **Web Stage Production** con `expected_sha`.
3. Revisar manifiesto/URL staged (GET read-only).
4. `workflow_dispatch` **Web Promote Production** con `stage_run_id` + `expected_sha`.
5. Aprobación manual en Environment `production`.
6. Smoke + manifiesto final.

## Configuración externa requerida (pendiente)

- GitHub Environments: `staged-production` (secretos), `production` (secretos + required reviewers).
- Secrets: `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` (valores no incluidos).
- Vercel: mantener Git Integration desconectada; confirmar env prod `NEXT_PUBLIC_API_BASE_URL`.
- Branch protection: requerir check `Validate web (apps/web)`.

## Rollback

- Usar manifiesto pre-promote/final para identificar `previousProduction.id`.
- Si el deployment anterior tiene procedencia verificable (manifiesto/stage run), puede re-promoverse por el mismo flujo. El deployment histórico `dpl_3GM2aKDLAQcJC2eY3BjuFaWxmaTn` no tiene metadata/manifiesto de este flujo: requiere intervención manual autorizada.

## Variante aislada de prueba (Fase A)

- Existe una variante de test aislada (`web-stage-vercel-test.yml`, `web-promote-vercel-test.yml`, `docs/RELEASE-FRONTEND-VERCEL-TEST.md`), separada de los workflows de producción.
- **Fase A:** APPROVED WITH CONDITIONS (estático/local). Auditoría independiente final completada.
- **Pendiente (no validado):** actionlint; validación runtime `vercel promote --scope` con CLI 69.8.0; recursos externos de test (proyecto Vercel/environments/vars/secrets/reviewers); ejecución real de workflows/deploy/promote.
- La siguiente fase será preparación de validación externa aislada (cuando se autorice). No iniciar ejecuciones reales en producción.

## Limitaciones / riesgos pendientes

- Metadata Vercel es complemento; la procedencia principal es stage run + manifiesto + API.
- No se usa artifact attestation (posible mejora futura si permisos/beneficio lo justifican).
- `vercel promote --scope` recibe ID por arg (secret enmascarado por GitHub); contrato exacto en CLI 69.8.0 no verificado en este entorno (fail-closed si inválido). Identidad reforzada por API.
- actionlint no ejecutado en este entorno (no instalado).
- No se ejecutaron pruebas reales contra Vercel/GitHub/API; se ejecutaron validaciones locales (YAML/bash-n/fixtures lógicas).
- **Orden de GitHub Actions (mitigado):** `concurrency` con `cancel-in-progress: false` serializa ejecuciones, pero GitHub no garantiza formalmente el orden de runs en cola ante condiciones de carrera/reintentos. Mitigación en código: antes de iniciar cada deploy (Render/Vercel stage) y antes de promover Vercel se verifica que `expected_sha` sigue siendo HEAD de `origin/master` (fail-closed). Limitación: si master avanza antes de esa verificación, el run falla (no despliega stale) y requiere re-ejecución manual/controlada para el SHA nuevo; no fuerza automáticamente el SHA más nuevo.


## Bloqueo temporal de despliegue (Fase 8)

- Estado: **ACTIVO** (fail-closed) en workflows de deploy/promote/stage prod y test Vercel, y en `release-production.yml`.
- Guard: `PRODUCTION_DEPLOYMENTS_ENABLED="false"` (env a nivel workflow) + paso inicial "Deployment guard" que aborta.
- Efecto: CI puede ejecutarse; `release-production.yml` puede evaluar CI/SHA pero fuerza `deploy_api=false`/`deploy_web=false` y reporta BLOCKED; ningún workflow puede llamar Render Deploy API ni ejecutar Vercel deploy/promote mientras el guard esté activo.
- Retirada (solo con autorización explícita): PR revisada que cambie `PRODUCTION_DEPLOYMENTS_ENABLED` a `"true"` en los workflows afectados (`release-production.yml`, `api-deploy-production.yml`, `web-deploy-production.yml`, `web-stage-production.yml`, `web-promote-production.yml`, y test workflows si aplica), con evidencia y ventana controlada.
