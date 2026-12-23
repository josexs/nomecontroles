# Vercel Test — Preparación validación externa aislada (Fase B1)

> Estado: **READY WITH CONDITIONS** (inventario/plan completo; sin recursos externos creados; sin ejecuciones reales).
> Fase A: cerrada (`APPROVED WITH CONDITIONS`, estático/local). Esta fase es solo inspección/documentación/planificación.

## 1) Arquitectura objetivo

Validar el pipeline aislado en un proyecto Vercel **no productivo**:

- `Web Stage Vercel Test` (`.github/workflows/web-stage-vercel-test.yml`) → crea deployment prebuilt en proyecto test, sin asignar dominio (`--skip-domain`), genera `web-test-stage-manifest-*`.
- `Web Promote Vercel Test` (`.github/workflows/web-promote-vercel-test.yml`) → valida procedencia (CI push/master/SHA + stage run + artifact + manifest + API Vercel), sube pre-promote manifest, promueve el **mismo** deployment y verifica smoke GET-only.
- Producción (`nomecontroles-web`, `prj_IFTlcwZReQ4gqa6Ux9Nn5KdsInCq`, `nomecontroles-web.vercel.app`, backend Render PRO) queda fuera de alcance y bloqueada por denylist.

## 2) Inventario de recursos

| Recurso | Estado | Evidencia / nota | Responsable | Verificación sin exponer secretos |
|---|---|---|---|---|
| Workflow `web-stage-vercel-test.yml` | Verificado | Existe en worktree; YAML/bash OK en Fase A | Repo | `git status`, YAML parse, bash -n |
| Workflow `web-promote-vercel-test.yml` | Verificado | Existe en worktree; YAML/bash OK en Fase A | Repo | idem |
| Workflow `web-ci.yml` con paths test | Verificado | Incluye test workflows en PR/push diff | Repo | inspección workflow |
| GitHub Environment `vercel-test-stage` | Pendiente/desconocido | No verificado (sin acceso API externo) | Owner repo GitHub | GitHub UI/API autorizada: confirmar nombre exacto y que no es `staged-production` |
| GitHub Environment `vercel-test-promote` | Pendiente/desconocido | No verificado | Owner repo | confirmar nombre + required reviewers |
| Secret `VERCEL_TOKEN_TEST` | Pendiente/desconocido | Referenciado por workflows | Owner repo/Vercel | comprobar existencia por nombre en GitHub UI; no leer valor |
| Secret `VERCEL_ORG_ID_TEST` | Pendiente/desconocido | Referenciado | Owner | idem |
| Secret `VERCEL_PROJECT_ID_TEST` | Pendiente/desconocido | Referenciado | Owner | idem |
| Secret `VERCEL_SCOPE_TEST` | Pendiente/desconocido | Referenciado para CLI `--scope` | Owner | idem |
| Var `TEST_PROJECT_NAME` | Pendiente/desconocido | Referenciada | Owner | comprobar nombre/valor no sensible en UI |
| Var `TEST_PRODUCTION_DOMAIN` | Pendiente/desconocido | Referenciada | Owner | idem; debe ser `*.vercel.app` y no prod |
| Var `TEST_EXPECTED_BACKEND_ORIGIN` | Pendiente/desconocido | Referenciada | Owner | idem; debe ser https y no Render PRO |
| Proyecto Vercel aislado (test) | Pendiente/desconocido | No creado/comprobado | Owner Vercel | confirmar project ID/nombre/dominio distintos de prod |
| Team/org Vercel de pruebas | Pendiente/desconocido | Necesario para token/scope/teamId | Owner Vercel | confirmar team ID/slug de test |
| Dominio test | Pendiente/desconocido | Debe ser distinto de `nomecontroles-web.vercel.app` | Owner Vercel | confirmar hostname final |
| Backend de pruebas | Pendiente/desconocido | No debe ser `https://nomecontroles-api.onrender.com` | Owner backend | endpoint https de test, CORS/base URL compatibles |
| Vercel CLI 69.8.0 | Pendiente (runtime) | Workflows instalan `vercel@69.8.0` | CI runner | ver logs de step `vercel --version` en corrida autorizada |
| actionlint | Pendiente | No instalado localmente | DevOps/CI | ejecutar en runner autorizado |

## 3) Configuración requerida (contrato)

### GitHub Environments
- `vercel-test-stage`: secrets/vars de test; sin reviewers obligatorios salvo política del repo.
- `vercel-test-promote`: mismos secrets/vars de test; **required reviewers** habilitados.

### Secrets (solo test)
- `VERCEL_TOKEN_TEST`: token con acceso mínimo al team/proyecto test.
- `VERCEL_ORG_ID_TEST`: team ID de test (usado en API `teamId`).
- `VERCEL_PROJECT_ID_TEST`: project ID de test (debe diferir de `prj_IFTlcwZReQ4gqa6Ux9Nn5KdsInCq`).
- `VERCEL_SCOPE_TEST`: scope CLI para `vercel promote --scope` (valor a validar en runtime; identidad real se valida por API).

### Variables (no sensibles)
- `TEST_PROJECT_NAME`: nombre esperado del proyecto/deployment test (debe diferir de `nomecontroles-web`).
- `TEST_PRODUCTION_DOMAIN`: dominio `*.vercel.app` del proyecto test (debe diferir de `nomecontroles-web.vercel.app`).
- `TEST_EXPECTED_BACKEND_ORIGIN`: `https://...` backend test (debe diferir de `https://nomecontroles-api.onrender.com`).

### Denylist hardcodeada en workflows (fail-closed)
- Project ID prod: `prj_IFTlcwZReQ4gqa6Ux9Nn5KdsInCq`
- Project name prod: `nomecontroles-web`
- Domain prod: `nomecontroles-web.vercel.app`
- Backend prod: `https://nomecontroles-api.onrender.com`

## 4) Variables de entorno del frontend (inventario)

| Nombre | Uso | Fase | Necesaria en proyecto test | Riesgo si apunta a prod |
|---|---|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | Base URL API (cliente/SSR según código) | build/runtime | **Sí** (debe apuntar a backend test) | Alto: UI test consultaría backend prod |
| `API_BASE_URL` | Alternativa server-side para base API | runtime server | Recomendada solo si se usa; mantener coherente con test | Alto: SSR/server llamaría prod |
| `APP_PUBLIC_BASE_URL` | URL pública base del sitio (`site.ts`) | runtime/build | Sí (dominio test) | Medio: metadatos/canonical apuntan a prod |
| `NEXT_PUBLIC_MAP_STYLE_URL` | URL estilo mapa | build/runtime cliente | Opcional (tiene default OpenFreeMap) | Bajo |

Notas:
- Código inspeccionado: `apps/web/src/lib/api.ts`, `apps/web/src/lib/routing.ts`, `apps/web/src/lib/site.ts`, `apps/web/src/features/map/*`, `routes-view.tsx`, `stats-map.tsx`.
- No hay `.env*` versionados en `apps/web`.
- `next.config.ts` mínimo; no inyecta vars.
- No se observaron secrets obligatorios del frontend además de config pública/base URL; aun así no asumir ausencia de vars en Vercel.

## 5) Procedimiento de validación (reproducible)

### A. Validaciones sin crear recursos externos (local/lectura)
1. YAML parse de workflows.
2. `bash -n` de bloques `run`.
3. Fixtures denylist/metadata.
4. actionlint en runner autorizado (pendiente; no ejecutar aquí).
5. Revisión de que no hay referencias prod fuera de denylist/docs.

### B. Validaciones que requieren infraestructura real (autorizadas)
1. **Provisioning aislado (manual):** crear proyecto Vercel test, environments/vars/secrets GitHub test.
2. **Scope CLI 69.8.0:** en runner autorizado con secrets test, ejecutar `vercel --version` y prueba controlada de `vercel promote --scope=$VERCEL_SCOPE_TEST` solo contra deployment test.
3. **Stage test:** dispatch `Web Stage Vercel Test` con `expected_sha` en master y CI push verde. Verificar manifiesto `web-test-stage-manifest-*`.
4. **Verificación deployment:** confirmar por manifest/API que `projectId/teamId/name/domain` son test; `readyState=READY`; `target=production` (del proyecto test); `releaseSha` coincide.
5. **Promote test:** dispatch `Web Promote Vercel Test` con `stage_run_id` + `expected_sha`; aprobar `vercel-test-promote`.
6. **Post-promote:** comprobar mismo deployment promovido, manifiesto pre/final, smoke GET-only (`/`, `/camaras`) en dominio test.
7. **Rollback manual:** usar `previousProduction` del manifiesto pre-promote; solo dentro del proyecto test.

## 6) Checklist de preparación

- [ ] Proyecto Vercel test creado (ID/nombre/dominio no prod).
- [ ] Backend test disponible (no Render PRO).
- [ ] Env vars frontend test configuradas en Vercel (`NEXT_PUBLIC_API_BASE_URL`, `APP_PUBLIC_BASE_URL` mínimas).
- [ ] GitHub Environment `vercel-test-stage` creado.
- [ ] GitHub Environment `vercel-test-promote` creado con required reviewers.
- [ ] Secrets test cargados (`VERCEL_TOKEN_TEST/ORG_ID_TEST/PROJECT_ID_TEST/SCOPE_TEST`).
- [ ] Vars test cargadas (`TEST_PROJECT_NAME/TEST_PRODUCTION_DOMAIN/TEST_EXPECTED_BACKEND_ORIGIN`).
- [ ] actionlint ejecutado en runner autorizado.
- [ ] SHA candidato en master con CI push verde.
- [ ] Plan de rollback manual revisado.

## 7) Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Uso accidental de proyecto prod | Alto | denylist hardcodeada + secrets/envs separados + revisión de IDs |
| Backend test apunta a prod | Alto | denylist backend + revisión `NEXT_PUBLIC_API_BASE_URL` |
| `VERCEL_SCOPE_TEST` incompatible con CLI 69.8.0 | Medio | prueba runtime aislada; identidad por API |
| actionlint no ejecutado | Medio | ejecutar antes de habilitar validación externa |
| Dominio test mal configurado | Medio | validación formato `*.vercel.app` + smoke GET-only |
| Falsos positivos por falta de recursos | Medio | fail-closed (esperado) |

## 8) Puntos de autorización explícita

- Crear proyecto Vercel test y configurar dominio/env vars.
- Crear GitHub Environments/Secrets/Vars/reviewers.
- Ejecutar actionlint (si implica descarga/instalación en runner).
- Ejecutar Vercel CLI/GitHub Actions contra servicios reales.
- Disparar stage/promote test.

## 9) Criterios de éxito y aborto

**Éxito:** stage crea deployment test (sin dominio) con manifiesto válido; promote valida procedencia y promueve el mismo deployment; smoke GET-only OK en dominio test; ninguna referencia a prod.

**Abortar:** cualquier ID/nombre/dominio/backend prod, mismatch API, metadata contradictoria, artifact/run no trazable, smoke/redirect anómalo, scope inválido no resuelto.

## 10) Bloqueos actuales

- No existe evidencia verificada de proyecto Vercel test / environments / secrets / vars.
- actionlint no ejecutado.
- Runtime `vercel promote --scope` no validado.
- Backend de pruebas independiente no confirmado.

