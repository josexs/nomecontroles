# HU-011 — Fase 4.1: Corrección de hallazgos de revisión

- Fecha: 2026-12-22
- Worktree (único lugar modificado): `/Users/josexs/apps/nomecontroles-wt-hu011`
- Rama: `hu-011-subtype-normalization`
- HEAD: `adbbb55` (base `origin/master@adbbb55`, sin rebase/merge)
- Alcance: solo correcciones mínimas de hallazgos P1-1/P2-1/P2-2/P2-3/P2-4/P3-1 + tests. Sin commit/push/PR/merge/despliegue.

## 1. Estado Git inicial

### Repo original (`/Users/josexs/apps/nomecontroles`) — intacto (solo lectura)
- `master@5d038ec`, `origin/master@adbbb55`, divergencia `0 ahead / 12 behind`.
- Cambios preexistentes conservados: `M README.md`, `M docs/DEPLOYMENT.md`, `?? apps/api/uv.lock`, `?? reports/`.

### Worktree
- `hu-011-subtype-normalization@adbbb55` (based on `origin/master`).
- Cambios preexistentes de Fase 3 presentes antes de corregir (6 archivos src/tests + reports/untracked uv.lock).
- Informe de revisión disponible: `reports/HU-011-SUBTYPE-REVIEW.md`.

## 2. Hallazgos abordados

| ID | Severidad | Estado | Resumen |
|---|---|---|---|
| P1-1 | P1 | Resuelto | Test explícito para `roadMaintenance` sin evidencia de detalle => `null`; control positivo con evidencia explícita. |
| P2-1 | P2 | Resuelto | Lectura tolerante: valores de `subtype` fuera de catálogo no rompen `Incident.model_validate`; se normalizan a `null` y se preserva original en `raw.subtypeOriginalUnknown`. |
| P2-2 | P2 | Resuelto | `speedManagementType` solo clasifica cuando es valor reconocido (`speedRestrictionInOperation`). `other`/desconocido/ausente => no clasifica (null salvo otra evidencia explícita). |
| P2-3 | P2 | Resuelto | `roadMaintenanceType` solo clasifica cuando es valor reconocido (`roadworks`). Desconocido => no clasifica. `newRoadworksLayout` sigue como evidencia explícita. |
| P2-4 | P2 | Resuelto | Tests de borde añadidos (speed other/desconocido/reconocido; roadMaintenanceType desconocido/reconocido; doc antiguo sin subtype; subtype null; subtype fuera de catálogo; merge unknown entrante; conservación raw). |
| P3-1 | P3 | Resuelto | Catálogo consolidado en `domain/models.py` (`KNOWN_INCIDENT_SUBTYPES` + `normalize_stored_subtype`); adapter y merge importan la constante. |

## 3. Cambios realizados por archivo

- `apps/api/src/nomecontroles_api/domain/models.py`
  - Añadida constante única `KNOWN_INCIDENT_SUBTYPES` (derivada de `IncidentSubtype` Literal) y helper `normalize_stored_subtype()`.
  - `Incident.subtype` pasa a `Optional[str]` con `model_validator(mode="before")` para tolerancia de lectura: unknown/out-of-catalog => `None` y preserva original en `raw.subtypeOriginalUnknown` (sin tocar otros campos raw). Valores conocidos/null se mantienen.
- `apps/api/src/nomecontroles_api/adapters/dgt_datex2.py`
  - Importa `KNOWN_INCIDENT_SUBTYPES` desde dominio (elimina duplicado local).
  - Regla 5 (speed): solo `speedRestrictionInOperation` (whitelist explícita). Elimina inferencia amplia para valores desconocidos no-`other`.
  - Regla 7 (roadworks): solo `roadMaintenanceType=roadworks` (whitelist explícita) o `newRoadworksLayout`. Elimina clasificación por cualquier `roadMaintenanceType` no vacío.
- `apps/api/src/nomecontroles_api/repositories/merge.py`
  - Importa `KNOWN_INCIDENT_SUBTYPES` desde dominio (elimina duplicado local).
- `apps/api/src/nomecontroles_api/api/schemas.py`
  - Sin cambio funcional en esta fase (ya exponía `subtype: Optional[str] = None`; compatible).
- `apps/api/tests/test_dgt_adapter.py`
  - Añadidos tests P1-1/P2-2/P2-3/P2-4 (ambiguo roadMaintenance sin detalle, vacío, positivo roadworks; speed other/desconocido/reconocido; roadMaintenanceType desconocido/reconocido; newRoadworksLayout).
- `apps/api/tests/test_incident_merge.py`
  - Añadidos tests P2-1/P2-4 (unknown entrante no degrada; doc sin subtype; subtype null; subtype fuera de catálogo normalizado a null conservando original en raw).

## 4. Decisiones de clasificación y evidencia

Basadas en Fase 2 (`observed-datex2-values.md` / `classification-precedence.md`):

- `roadMaintenance` **sin** `roadMaintenanceType` explícito y **sin** `newRoadworksLayout` => `null` (conservador; evita sobre-clasificar 748+ registros por causa genérica).
- `roadMaintenanceType=roadworks` => `roadworks` (valor observado en snapshot).
- `roadMaintenanceType` desconocido/no vacío pero no reconocido => `null` (no inventar).
- `newRoadworksLayout` => `roadworks` (evidencia explícita de layout de obras, matriz Fase 2).
- `speedManagementType=speedRestrictionInOperation` => `speed_restriction` (único valor observado).
- `speedManagementType=other` o desconocido => `null` (sin evidencia de restricción específica).
- Precedencia existente mantenida; no se añadieron subtipos.

## 5. Tratamiento de valores desconocidos

- **Normalizador (entrada DGT):** valores desconocidos no generan subtipo específico; devuelve `null`. Los valores originales se conservan en `raw` (`causeType`, `detailedCause`, `managementTypeRaw`, `speedManagementTypeRaw`, etc.).
- **Merge:** subtype entrante fuera de catálogo/`null`/ausente no sobrescribe subtype conocido almacenado (política existente reforzada por catálogo único).
- **Lectura de modelo (P2-1):** si un doc Mongo trae `subtype` fuera de catálogo, `Incident.model_validate` lo normaliza a `null` para no romper lectura y guarda el original en `raw.subtypeOriginalUnknown` (solo cuando el input es dict y el valor es desconocido). No se modifica MongoDB; no migración destructiva.
- No se aceptan valores desconocidos como subtipos válidos.

## 6. Consolidación del catálogo

Fuente de verdad única: `apps/api/src/nomecontroles_api/domain/models.py`
- `IncidentSubtype` (Literal) — tipado.
- `KNOWN_INCIDENT_SUBTYPES` (set derivado) — validación/runtime.
- `normalize_stored_subtype()` — helper de lectura conservadora.

Consumidores actualizados: adapter y merge importan la constante. Sin dependencia circular (dominio no importa adapter/merge).

## 7. Tests añadidos

En `tests/test_dgt_adapter.py`:
- `test_normalize_subtype_roadmaintenance_ambiguous_without_detail_is_null` (P1-1)
- `test_normalize_subtype_unknown_values_are_conservative` (P2-2/P2-3)

En `tests/test_incident_merge.py`:
- `test_subtype_unknown_incoming_preserves_known_and_does_not_crash` (P2-4)
- `test_model_read_tolerates_missing_null_and_unknown_subtype` (P2-1/P2-4)

Cobertura pedida cubierta: speedManagementType other/desconocido/reconocido; roadMaintenanceType desconocido/reconocido; doc antiguo sin subtype; subtype null; subtype fuera de catálogo; merge unknown entrante; conservación raw.

## 8. Resultados de ejecución

Comandos ejecutados (worktree):

```bash
cd apps/api && uv run pytest -q tests/test_dgt_adapter.py tests/test_incident_merge.py
# 56 passed, 1 warning (pytest-asyncio deprecation preexistente)

cd apps/api && uv run pytest -q > /tmp/hu011_pytest2.txt 2>&1; echo EXIT:$?
# EXIT:0 (suite completa backend, sin fallos; mismos warnings deprecación preexistentes)
```

No se detectaron fallos de importación.

## 9. Diff resumido

```text
apps/api/src/nomecontroles_api/adapters/dgt_datex2.py  | 164 +-
apps/api/src/nomecontroles_api/api/schemas.py           |   3 +
apps/api/src/nomecontroles_api/domain/models.py         |  61 +-
apps/api/src/nomecontroles_api/repositories/merge.py    |  13 +
apps/api/tests/test_dgt_adapter.py                      | 314 +++
apps/api/tests/test_incident_merge.py                   |  84 ++
6 files changed, 637 insertions(+), 2 deletions(-)
```

## 10. Riesgos pendientes

- Snapshot DGT validado fue puntual (2026-12-21). Antes de cerrar/desplegar conviene re-muestrear.
- `Incident.subtype` acepta `str` en runtime por tolerancia de lectura (P2-1); la validez se controla por normalizador/merge/catálogo, no por Literal estricto en Pydantic. Es intencional y documentado.
- No se ejecutó QA/UAT manual ni revisión independiente de esta corrección.
- `uv.lock` y `reports/` quedan untracked en worktree (no funcionales).

## Estado Git final

- Repo original: intacto (`master@5d038ec`, cambios preexistentes sin tocar).
- Worktree: `hu-011-subtype-normalization@adbbb55` con los 6 archivos modificados de HU-011 + tests; sin commit.
