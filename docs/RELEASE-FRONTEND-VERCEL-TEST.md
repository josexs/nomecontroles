# Release frontend (Vercel) — Variante de prueba aislada

> Estado: **Fase A cerrada (documentación) — APPROVED WITH CONDITIONS (estático/local)**. Implementación y auditoría independiente final completadas en worktree; **NO ejecutado**. No se crearon recursos externos ni se ejecutaron workflows/deploys/promotes.

## Objetivo

Validar el pipeline CI/CD de Vercel en un **proyecto Vercel aislado** (no producción) antes de cualquier validación controlada sobre `nomecontroles-web`.

## Workflows

| Workflow | Archivo | Environment GitHub | Publica prod real |
|---|---|---|---:|
| Web Stage Vercel Test | `.github/workflows/web-stage-vercel-test.yml` | `vercel-test-stage` | No |
| Web Promote Vercel Test | `.github/workflows/web-promote-vercel-test.yml` | `vercel-test-promote` | No (solo proyecto test) |

Los workflows de producción (`web-stage-production.yml`, `web-promote-production.yml`) permanecen intactos.

## Aislamiento / seguridad

- **Secrets separados (test):** `VERCEL_TOKEN_TEST`, `VERCEL_ORG_ID_TEST`, `VERCEL_PROJECT_ID_TEST`, `VERCEL_SCOPE_TEST`.
- **Vars/config no sensible (test):** `TEST_PROJECT_NAME`, `TEST_PRODUCTION_DOMAIN`, `TEST_EXPECTED_BACKEND_ORIGIN`.
- **Sin inputs de identidad:** solo `expected_sha` (stage/promote) y `stage_run_id` (promote).
- **Denylist fail-closed antes de cualquier operación Vercel:** rechaza project ID `prj_IFTlcwZReQ4gqa6Ux9Nn5KdsInCq`, nombre `nomecontroles-web`, dominio `nomecontroles-web.vercel.app`, backend `https://nomecontroles-api.onrender.com`.
- **Environments separados:** `vercel-test-stage`, `vercel-test-promote` (con required reviewers). No usa `staged-production` ni `production`.
- **Artefactos separados:** `web-test-stage-manifest-*`, `web-test-promote-pre-*`, `web-test-promote-final-*`.
- **Concurrency separada:** `nomecontroles-web-release-test`.

## Garantías preservadas (igual que prod)

- Gate CI paginado fail-closed (push/master/SHA/completed/success/web-ci.yml).
- SHA debe pertenecer a `origin/master`.
- Procedencia: stage run + manifiesto + verificación API Vercel.
- Contrato `deploymentUrl` canónico bare `*.vercel.app` (B1/L4), rechazo estricto de rutas/trailing slash/query/fragment/userinfo/puerto/http/host externo.
- Verificación API: `projectId`, `team.id`, `readyState==READY`, `target==production` (del proyecto test), `releaseSha`, nombre esperado.
- Manifiesto pre-promote antes de mutar.
- Promote sin rebuild (`vercel promote` sobre deployment existente).
- Verificación post-promote por API + smoke GET-only con bloqueo de redirects cross-host/no-https.
- Rollback manual únicamente.

## Configuración externa requerida (no creada por esta fase)

- Proyecto Vercel aislado (no `nomecontroles-web`).
- Dominio de producción del proyecto test (no `nomecontroles-web.vercel.app`).
- Backend de test (no `https://nomecontroles-api.onrender.com`).
- GitHub Environment `vercel-test-stage` con secrets/vars de test.
- GitHub Environment `vercel-test-promote` con secrets/vars de test + required reviewers.
- Confirmar valor de `VERCEL_SCOPE_TEST` compatible con Vercel CLI 69.8.0 (limitación M2).

## Secuencia de validación controlada (cuando se autorice)

1. Ejecutar `actionlint` y validaciones locales.
2. Confirmar recursos externos de test aislados.
3. Disparar `Web Stage Vercel Test` con `expected_sha` válido (CI push verde en master).
4. Revisar `web-test-stage-manifest-*`.
5. Disparar `Web Promote Vercel Test` con `stage_run_id` + `expected_sha`.
6. Aprobar environment `vercel-test-promote`.
7. Verificar smoke/manifiesto final.

## Criterios PASS/FAIL

- **PASS:** denylist bloquea IDs/nombres/dominios/backend prod; stage crea deployment test sin dominio; manifests completos; promote exige procedencia y pre-promote; API confirma proyecto/dominio test; smoke GET-only OK.
- **FAIL/ABORT:** cualquier referencia/target de producción, secrets faltantes/ambiguos, mismatch API, scope CLI inválido, smoke/redirect anómalo.

## Cierre Fase A (aprobada con condiciones)

- **Resultado:** APPROVED WITH CONDITIONS (validación estática/local).
- **Completado:** implementación de workflows test aislados, correcciones M1/L1/L2, revisión estática, YAML parse, `bash -n`, fixtures locales, auditoría independiente final.
- **No completado / pendiente (condiciones):**
  - `actionlint` pendiente.
  - Validación runtime de `vercel promote --scope` con Vercel CLI 69.8.0 pendiente.
  - Recursos externos de test (proyecto Vercel aislado, environments/vars/secrets/reviewers GitHub) no creados/no configurados.
  - Sin ejecución real de workflows GitHub Actions ni deploy/promote/rollback.
- **Siguiente fase (solo cuando se autorice):** preparación de validación externa aislada (Fase B). No iniciada en este turno.

## Limitaciones / condiciones pendientes

- `actionlint` no ejecutado (pendiente).
- Contrato `vercel promote --scope` en CLI 69.8.0 no verificado en runtime (pendiente).
- Recursos externos de test inexistentes/no configurados (pendiente).
- Sin ejecución real GitHub/Vercel; sin evidencia de environments/reviewers/secrets reales.
- El normalizador de deployment URL está duplicado en bloques shell/python (consistente, mantenimiento manual).
