# Nomecontroles — Runbook de activación CI/CD (Production)

> Estado: **preparación documental**. No configura recursos externos, no ejecuta despliegues/dry-runs, no activa CI/CD.
> Rama de trabajo: `feat/vercel-github-actions-cicd` (worktree `/tmp/opencode/nc-vercel-cicd`).

## 1) Alcance y estado real

Workflows definitivos (código real en `.github/workflows/`):

| Workflow | Archivo | Disparador | Uso |
|---|---|---|---|
| CI | `ci.yml` | `pull_request`, `push` a `master`, `workflow_dispatch` | Validación general (web/api/admin/docs). Gate para release automático. |
| Web CI | `web-ci.yml` | `pull_request` a `master` (paths web), `push` a `master` | Validación web + gate usado por workflows manuales web stage/promote. |
| Release Production | `release-production.yml` | `workflow_run` de `CI` (`completed`) | Orquestador automático; solo actúa en `push` a `master` con CI `success` y SHA exacto. |
| API Deploy Production | `api-deploy-production.yml` | `workflow_call` + `workflow_dispatch` manual | Deploy Render por SHA exacto (Render API). |
| Web Deploy Production | `web-deploy-production.yml` | `workflow_call` | Stage + promote Vercel automático (sin aprobación). |
| Web Stage Production | `web-stage-production.yml` | `workflow_dispatch` + `workflow_call` | Recuperación/manual: stage Vercel (sin asignar dominio). |
| Web Promote Production | `web-promote-production.yml` | `workflow_dispatch` + `workflow_call` | Recuperación/manual: promote Vercel. |
| Web Stage Vercel Test | `web-stage-vercel-test.yml` | `workflow_dispatch` | Variante aislada de prueba (no prod). |
| Web Promote Vercel Test | `web-promote-vercel-test.yml` | `workflow_dispatch` | Variante aislada de prueba (no prod). |

## 2) Inventario exacto (requisitos externos)

### 2.1 Secrets GitHub (nombres exactos)

**Producción (obligatorios para activar auto-deploy prod):**
- `VERCEL_TOKEN`
- `VERCEL_ORG_ID`
- `VERCEL_PROJECT_ID`
- `RENDER_API_KEY`
- `RENDER_SERVICE_ID`

**Variante test aislada (solo si se ejecuta test; no necesarios para prod):**
- `VERCEL_TOKEN_TEST`
- `VERCEL_ORG_ID_TEST`
- `VERCEL_PROJECT_ID_TEST`
- `VERCEL_SCOPE_TEST`

No crear/guardar valores en repo/docs/logs.

### 2.2 Variables GitHub (nombres exactos)

**Producción:**
- `APP_PUBLIC_BASE_URL` — **obligatoria** (pública/no sensible). URL canónica HTTPS del frontend prod. Los workflows fallan si falta, está vacía, contiene `[SENSITIVE]`/placeholders o formato inválido.

**Variante test aislada (solo test):**
- `TEST_EXPECTED_BACKEND_ORIGIN`
- `TEST_PRODUCTION_DOMAIN`
- `TEST_PROJECT_NAME`

### 2.3 Environments GitHub (reales según workflows)

| Environment | Workflow / job | Cuándo aplica | Necesario para |
|---|---|---|---|
| `staged-production` | `web-stage-production.yml` / `stage-production` | Solo `workflow_dispatch` manual | Recuperación/manual stage prod. **No** requerido por auto-release (`web-deploy-production.yml` no usa environment). |
| `production` | `web-promote-production.yml` / `promote-production` | Solo `workflow_dispatch` manual | Recuperación/manual promote prod. **No** requerido por auto-release. |
| `vercel-test-stage` | `web-stage-vercel-test.yml` / `stage-vercel-test` | `workflow_dispatch` test | Solo variante test aislada. |
| `vercel-test-promote` | `web-promote-vercel-test.yml` / `promote-vercel-test` | `workflow_dispatch` test | Solo variante test aislada. |

Recomendación de política (manual): configurar required reviewers en `production` (manual) y `vercel-test-promote`. Los environments no bloquean el auto-deploy actual porque el auto path no los usa.

### 2.4 Required checks para proteger `master`

Checks observados por nombre de workflow/job:
- `CI` / `Validate` (workflow `ci.yml`) — **recomendado como required check principal**.
- `Web CI` / `Validate web (apps/web)` (workflow `web-ci.yml`) — opcional/recomendado si se quiere gate explícito web.

Nota: el auto-release se dispara por `workflow_run` de `CI` con éxito en push a master. No usar como required check los workflows de deploy/release (son consecuencia, no gate de PR).

### 2.5 Permisos mínimos de tokens

**Vercel (`VERCEL_TOKEN`) — mínimo necesario:**
- Acceso al team/scope y proyecto `nomecontroles-web` autorizados.
- Operaciones usadas por CLI/API: leer/pullar configuración de proyecto/env de producción (`vercel pull`), crear deployment (`vercel deploy --prebuilt --prod --skip-domain`), promover deployment (`vercel promote`), leer deployments por API (`GET /v13/deployments/{idOrUrl}?teamId=...`).
- No conceder permisos fuera del proyecto/team necesarios.

**Render (`RENDER_API_KEY`) — mínimo necesario:**
- Crear deploy de servicio: `POST /v1/services/{serviceId}/deploys`.
- Leer deploy: `GET /v1/services/{serviceId}/deploys/{deployId}`.
- Alcance limitado al servicio `nomecontroles-api` (ID en `RENDER_SERVICE_ID`, no documentar valor).

**GitHub `GITHUB_TOKEN` (workflows):** ya limitado en código (`contents: read`; `actions: read` solo en workflows manuales que consultan runs/artifacts). No ampliar.

## 3) Procedimiento paso a paso (configuración externa)

> Ejecutar solo con autorización explícita. No incluir valores sensibles en capturas/issues/logs.

### 3.1 GitHub (consulta/confirmación)
1. Confirmar secrets existentes por nombre: `gh api repos/josexs/nomecontroles/actions/secrets --jq '.secrets[].name'` (solo nombres).
2. Confirmar variables por nombre: `gh api repos/josexs/nomecontroles/actions/variables --jq '.variables[].name'` (si se necesita valor, exponer solo `APP_PUBLIC_BASE_URL` por ser pública).
3. Confirmar environments: `gh api repos/josexs/nomecontroles/environments --jq '.environments[].name'`.
4. Confirmar protección de `master`: `gh api repos/josexs/nomecontroles/branches/master/protection`.

### 3.2 GitHub (configuración — requiere autorización)
1. Crear secrets de producción (nombres del §2.1) en repo/environment según política interna. No pegar valores en terminal compartida ni en logs.
2. Crear variable `APP_PUBLIC_BASE_URL` (valor público HTTPS canónico). No usar `[SENSITIVE]`.
3. Crear environments manuales `staged-production` y `production` con reviewers para recuperación manual.
4. Configurar branch protection en `master`: required check `Validate` (CI) y, si se decide, `Validate web (apps/web)`; exigir rama actualizada según política.

### 3.3 Vercel (verificación — requiere autorización)
1. Verificar proyecto/team: `vercel project inspect nomecontroles-web --scope <scope>` y comprobar `Git Repository: Not connected`.
2. Verificar que `NEXT_PUBLIC_API_BASE_URL` de producción apunta al backend esperado (sin imprimir valor; comprobar solo coincidencia booleana).
3. Verificar que `APP_PUBLIC_BASE_URL` en Vercel no contamina build (el CI la inyecta desde variable GitHub; Vercel puede tenerla como no sensible o no, pero el workflow falla si recibe placeholder).
4. No cambiar Git Integration ni envs salvo autorización.

### 3.4 Render (verificación — requiere autorización)
1. Confirmar Auto-Deploy OFF en servicio `nomecontroles-api`.
2. Confirmar servicio/branch correctos (master) y health check `/health`.
3. No activar Auto-Deploy.

## 4) Procedimiento de primera ejecución controlada

> Requiere autorización explícita. No usar “ejecutar todo” sin ventana de control.

1. **Preflight (solo lectura):** confirmar secrets/variable/environments/protection y Vercel Git disconnected / Render Auto-Deploy OFF.
2. **Elegir SHA candidato:** SHA real en `origin/master` con `CI` verde en push.
3. **Prueba controlada backend (manual, aislada):** disparar `API Deploy Production` (`workflow_dispatch`) con `expected_sha=<SHA_HEAD_ACTUAL>`. Criterio: deploy Render creado para ese `commitId`, polling llega a `live`, smoke `/health` OK.
4. **Prueba controlada frontend (manual, aislada):** disparar `Web Stage Production` con `expected_sha=<SHA_HEAD_ACTUAL>`; revisar manifest; luego `Web Promote Production` con `stage_run_id` + `expected_sha`. Criterio: deployment READY/verificado, promote al mismo deployment, smoke `/`, `/camaras`, `/camaras?q=163996&limit=5` OK.
5. **Prueba auto (solo cuando se autorice activar):** merge pequeño a `master` → observar `CI` success → `Release Production` planifica/deploya solo componentes afectados.
6. **Evidencia:** guardar IDs de runs/deployments/manifests (sin secretos).

## 5) Criterios PASS/FAIL

### Render (PASS)
- Trigger API devuelve deploy con `commit.id == expected_sha`.
- Polling termina en `live` (sin `build_failed/update_failed/canceled/pre_deploy_failed/deactivated`).
- `/health` responde 200 JSON con `data.status == "ok"`.

### Render (FAIL/ABORT)
- `commit.id` distinto, status terminal fallido/inesperado, timeout, HTTP/JSON inesperado, health no 200/no contrato.

### Vercel (PASS)
- SHA es HEAD de `origin/master` en el guard previo.
- `NEXT_PUBLIC_API_BASE_URL` coincide con backend esperado (check booleano).
- `APP_PUBLIC_BASE_URL` pública válida (no sensible/placeholder).
- Deployment staged READY, target production, proyecto/team/nombre correctos, `releaseSha == expected_sha`.
- Promote apunta al mismo deployment ID verificado.
- Smoke GET-only 200 en `/`, `/camaras`, `/camaras?q=163996&limit=5` sin redirect cross-host.

### Vercel (FAIL/ABORT)
- HEAD guard falla, mismatch de proyecto/team/SHA/target/readyState, URL no canónica, promote a deployment distinto, smoke no 200/redirect externo.

## 6) Recuperación ante fallos

- **HEAD guard falla:** master avanzó. No redeployar el SHA viejo. Reejecutar con el SHA HEAD actual tras CI verde.
- **Stage OK, promote falla:** no re-stagear a ciegas; usar manifiesto `web-stage-manifest-*` / pre-promote para identificar candidate y previous. Reintentar promote manual solo con el mismo `stage_run_id`+SHA verificado.
- **Render deploy falla:** revisar run logs (sin secretos), corregir causa, relanzar `API Deploy Production` manual con SHA HEAD actual.
- **Frontend falla tras backend OK (full-stack):** no rollback automático. Evaluar compatibilidad; si backend es backward-compatible, corregir frontend y redeploy frontend. Si no, rollback manual autorizado.
- **Rollback Vercel:** usar `previousProduction` del manifiesto pre/final; solo con procedencia verificada. `dpl_3GM2aKDLAQcJC2eY3BjuFaWxmaTn` es histórico/manual (sin metadata de este flujo).
- **Rollback Render:** usar dashboard/API Render con autorización; verificar SHA resultante.

## 7) Repetir despliegue tras HEAD guard fallido

1. Confirmar nuevo HEAD de `origin/master` (`git rev-parse origin/master`).
2. Confirmar que CI (`CI`) terminó en success para ese HEAD (push).
3. No reutilizar un `expected_sha` antiguo.
4. Relanzar workflow manual correspondiente con `expected_sha=<nuevo_HEAD>` (o esperar el auto-release del push correspondiente).
5. Para promote manual, el `stage_run_id` debe corresponder a un stage del mismo SHA.

## 8) Desactivar temporalmente CI/CD automático (sin perder recuperación manual)

> Acciones de configuración GitHub: requieren autorización.

Opciones seguras (de menor a mayor impacto):
1. **Deshabilitar workflow `Release Production`** en GitHub Actions UI (deja intactos workflows manuales).
2. Alternativa: branch protection/operativa para pausar merges a master.
3. No borrar workflows ni secrets salvo decisión explícita.

Recuperación manual disponible mientras esté desactivado auto-release:
- `API Deploy Production` (`workflow_dispatch`) para backend.
- `Web Stage Production` + `Web Promote Production` para frontend.

No reactivar Render Auto-Deploy ni Vercel Git Integration como sustituto.

## 9) Acciones: consulta vs autorización explícita

### Solo consulta (seguras, sin mutación)
- Listar nombres de secrets/variables/environments (no valores secretos).
- Verificar protección de `master`.
- `vercel project inspect` (metadata).
- Revisar runs/manifests/logs sin exponer secretos.
- Revisar este runbook y workflows.

### Requieren autorización explícita
- Crear/editar secrets, variables, environments, reviewers, branch protection.
- Cambiar configuración Render/Vercel (Auto-Deploy, Git Integration, env vars, tokens).
- Disparar workflows manuales o permitir merges que disparen auto-release.
- Cualquier deploy/promote/rollback real.
- Deshabilitar/habilitar workflows en GitHub.

## 10) Limitaciones conocidas

- Orden de cola GitHub Actions no garantizado formalmente; HEAD guard evita stale deploy/promote (fail-closed), pero no auto-reprograma el SHA nuevo.
- `vercel promote --scope` (CLI 69.8.0) con contrato runtime no verificado aquí; identidad validada por API.
- Render autoDeploy OFF debe confirmarse en vivo antes de activar.
- Sin actionlint en repo toolchain; se validó con binario aislado en `/tmp` durante revisión.

## 11) Estado de activación y bloqueo temporal de despliegue (activo)

- PR integración: https://github.com/josexs/nomecontroles/pull/52 (merged, squash)
- SHA integrado en `master`: `e5c53cc060ab657d8ec7ffadfccd5a88d24cd000`
- CI post-merge: `CI` success + `Web CI` success para ese SHA.
- `Release Production` (workflow_run de CI, push master): ejecutado y completado en modo **BLOCKED** (`deployment_blocked=true`, `deploy_api=false`, `deploy_web=false`, jobs de deploy skipped). Sin llamadas a Render/Vercel.
- Guard fail-closed: `PRODUCTION_DEPLOYMENTS_ENABLED="false"` + paso "Deployment guard" en workflows de deploy/promote/stage (prod y test) y bloqueo lógico en `release-production.yml`.
- Confirmado post-merge (lectura): no nuevos deploys Render/Vercel; Render Auto-Deploy OFF; Vercel Git Integration desconectada.

### Procedimiento para autorizar el primer despliegue (fase posterior, autorización explícita)
1. Confirmar: master HEAD con CI verde, Render Auto-Deploy OFF, Vercel Git disconnected, 5 secrets + `APP_PUBLIC_BASE_URL` presentes.
2. PR revisada que cambie `PRODUCTION_DEPLOYMENTS_ENABLED` de `"false"` a `"true"` en: `release-production.yml`, `api-deploy-production.yml`, `web-deploy-production.yml`, `web-stage-production.yml`, `web-promote-production.yml` (y test workflows solo si se desea habilitar test).
3. Merge con CI verde. Observar `Release Production` para el SHA mergeado: debe planificar/deployar solo componentes afectados, con verificación SHA/LIVE/smokes.
4. Si falla: no reintentar ciegamente; usar manifiestos/logs y rollback manual autorizado.

### Rollback / desactivación
- Revertir PR del guard o deshabilitar `Release Production` en GitHub Actions.
- No activar Render Auto-Deploy ni Vercel Git Integration como sustituto.
- Recuperación manual disponible: `API Deploy Production` / `Web Stage Production` + `Web Promote Production` (requieren guard desbloqueado o ejecución manual controlada según política).
