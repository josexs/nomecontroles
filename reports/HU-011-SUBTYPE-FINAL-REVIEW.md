# HU-011 — Fase 4.2: Revisión independiente de correcciones

- Fecha: 2026-12-22
- Revisor: revisión automatizada independiente (solo lectura de código; tests de lectura ejecutados)
- Worktree: `/Users/josexs/apps/nomecontroles-wt-hu011`
- Rama: `hu-011-subtype-normalization` (HEAD `adbbb55`, base `origin/master@adbbb55`)
- Alcance: diff completo `origin/master@adbbb55..HEAD` + verificación de hallazgos P1-1/P2-1/P2-2/P2-3/P2-4/P3-1

## 1. Estado Git

### Repo original (`/Users/josexs/apps/nomecontroles`) — intacto
- `master@5d038ec`, `origin/master@adbbb55`, `0 ahead / 12 behind`.
- Preexistentes sin tocar: `M README.md`, `M docs/DEPLOYMENT.md`, `?? apps/api/uv.lock`, `?? reports/`.

### Worktree
- `hu-011-subtype-normalization@adbbb55` (merge-base con origin/master confirmado).
- Código modificado (HU-011): 6 archivos (`adapters/dgt_datex2.py`, `api/schemas.py`, `domain/models.py`, `repositories/merge.py`, `tests/test_dgt_adapter.py`, `tests/test_incident_merge.py`).
- Untracked: `apps/api/uv.lock`, `reports/` (incluye informes HU-011).

## 2. Diff revisado

- 6 files changed, 637 insertions(+), 2 deletions(-) vs `origin/master@adbbb55`.
- Cambios de Fase 4.1 visibles en diff: validator de lectura en modelo, whitelist speed/roadworks, consolidación catálogo, tests añadidos.
- Sin cambios en category/status/lifecycle/endpoints/fuentes/frontend/infra.

## 3. Verificación de hallazgos

### P1-1 — roadMaintenance ambiguo — **RESUELTO**

- **Evidencia código:** `dgt_datex2.py:259-269` exige `mgmt == "newroadworkslayout"` o `roadMaintenanceType` en whitelist `{"roadworks"}`. No clasifica por `causeType=roadMaintenance` sola.
- **Tests:** `test_normalize_subtype_roadmaintenance_ambiguous_without_detail_is_null` cubre sin detalle, detalle vacío, y control positivo con `roadMaintenanceType=roadworks`.
- **Caminos alternativos:** revisado el normalizador completo; no hay otra rama que devuelva `roadworks` por causa genérica. `MaintenanceWorks` record type sin detalle no devuelve roadworks.
- **Nota residual:** ver P2-3 (whitelist) abajo.

### P2-1 — Compatibilidad MongoDB — **RESUELTO CON NOTA (P2 nueva)**

- **Evidencia código:** `models.py` `Incident.subtype` es `Optional[str] = None` + `model_validator(mode="before")` que solo actúa cuando `subtype` está presente y es desconocido/no-catalogado. Valores conocidos/`None`/ausentes pasan sin tocar.
- **Comprobado (ejecución read-only en worktree):**
  - doc antiguo sin `subtype`: OK (`subtype=None`).
  - `subtype=None`: OK.
  - subtype válido: OK.
  - subtype desconocido con `raw` dict existente: normaliza a `None`, preserva `raw` original y añade `raw.subtypeOriginalUnknown`.
  - subtype desconocido con `raw` ausente: normaliza a `None`, crea `raw={'subtypeOriginalUnknown': ...}` (aceptable; raw por defecto es dict).
  - subtype desconocido con `raw=None` o `raw="bad"` (estructura inválida): **normaliza y oculta el error de tipo de `raw`** (devuelve modelo válido con raw reemplazado).
- **Mutación:** el validador copia `data` y `raw` (shallow) antes de modificar; no muta el dict original.
- **No oculta errores de otros campos (caso normal):** con subtype válido, `raw=None` sigue fallando (`ValidationError`).
- **Caminos de lectura reales:** `mongo._incident_from_doc` y `memory._incident_from_doc` usan `Incident.model_validate`; coherente.

**Hallazgo nuevo (P2):** cuando `subtype` es desconocido, el validador reemplaza `raw` no-dict por `{'subtypeOriginalUnknown': ...}`, ocultando un error de validación de `raw` y perdiendo el valor original inválido de `raw`. Impacto acotado al caso P2-1 (subtype desconocido), pero contradice "no ocultar errores de otros campos / no sobrescribir otros campos de raw" para ese borde.  
- Archivo: `apps/api/src/nomecontroles_api/domain/models.py:126-149`  
- Escenario: doc con `subtype="weird"` y `raw=None` (o string/list).  
- Consecuencia: doc inválido pasa a leerse como válido, raw original inválido se pierde.  
- Corrección recomendada (no implementada): solo preservar `subtypeOriginalUnknown` cuando `raw` es dict (o cuando raw ausente/default); si `raw` tiene tipo inválido, no enmascarar el error.

### P2-2 — SpeedManagementType — **RESUELTO**

- **Evidencia código:** `dgt_datex2.py` regla 5 solo acepta `_SPEED_RESTRICTION_MGMT = {"speedrestrictioninoperation"}`. `other`/desconocido/ausente caen fuera.
- **Tests:** cubren `other`, desconocido (`someFutureSpeedType`), reconocido (`speedRestrictionInOperation`).
- **Conflictos:** desconocido+evidencia roadworks cae a regla 7 y devuelve `roadworks` (no `speed_restriction`); coherente con "no clasificar speed desconocido" y con evidencia explícita de obras.
- **Matriz Fase 2:** alineado (solo `speedRestrictionInOperation` observado).

### P2-3 — roadMaintenanceType — **RESUELTO**

- **Evidencia código:** whitelist `_ROADWORKS_MAINTENANCE_TYPES = {"roadworks"}`; también acepta `newRoadworksLayout`.
- **Tests:** desconocido => `null`; `roadworks` => `roadworks`; `newRoadworksLayout` => `roadworks`.
- **Falsos positivos por presencia:** eliminados (ya no basta con valor no vacío).

### P2-4 — Cobertura de tests — **RESUELTO (con hueco menor)**

Añadidos tests para casos solicitados: roadMaintenance ambiguo, speed other/desconocido/reconocido, roadMaintenanceType desconocido/reconocido, doc sin subtype, subtype null, subtype fuera de catálogo, merge unknown entrante, conservación raw.
Hueco menor (P3): no hay test de modelo para "subtype desconocido + raw inválido/no-dict" (el caso que revela la nota de P2-1), ni test de serialización API con doc antiguo sin subtype.

### P3-1 — Catálogo único — **RESUELTO**

- `KNOWN_INCIDENT_SUBTYPES` definido una sola vez en `domain/models.py` (derivado de `IncidentSubtype` Literal).
- Adapter y merge lo importan; no quedan catálogos duplicados.
- Schema/API usa `Optional[str]` (contrato estable), no duplica catálogo.
- Sin dependencias circulares (dominio no importa adapter/merge).
- `normalize_stored_subtype()` existe pero no se usa (P3 menor, sin efecto).

## 4. Compatibilidad MongoDB

- Docs antiguos sin `subtype`: válidos.
- `subtype=null`: válido.
- Subtype conocido: válido.
- Subtype desconocido: legible (normalizado a null) con original preservado en raw cuando raw es dict/ausente; ver nota P2-1 para raw inválido.
- No hay migración destructiva.

## 5. Clasificación DATEX2

- Precedencia 1-12 preservada.
- Cierre/restricción de gestión gana sobre causa.
- `roadMaintenance` ambiguo => null.
- `speedRestrictionInOperation` único speed reconocido.
- `roadworks` único maintenance type reconocido; `newRoadworksLayout` reconocido.
- `other`/desconocidos => null.

## 6. Catálogo y contratos API

- Catálogo único en dominio: OK.
- `IncidentOut.subtype: Optional[str] = None`: compatible.
- `incident_to_out` mapea subtype: OK.
- Sin cambios de endpoints/filtros.

## 7. Regresiones detectadas

- **P2 (nueva, acotada):** validador P2-1 enmascara `raw` inválido cuando subtype es desconocido (ver arriba).
- Sin regresiones observadas en category/status/lifecycle/merge/adapter.

## 8. Validación ejecutada (solo lectura)

```bash
uv run pytest -q tests/test_dgt_adapter.py tests/test_incident_merge.py tests/test_api.py tests/test_api_freshness.py tests/test_api_search.py
# EXIT:0 (warnings deprecación preexistentes)
```

Suite completa no repetida (ya ejecutada en Fase 4.1 con EXIT:0).

## 9. Riesgos residuales

- P2 nueva: enmascarado de `raw` inválido solo en caso subtype desconocido.
- Snapshot DGT puntual (2026-12-21); re-muestrear antes de desplegar/cerrar.
- `normalize_stored_subtype()` sin uso (drift menor).
- Sin QA/UAT manual.

## 10. Veredicto final

**APPROVED WITH NOTES**

Los 6 hallazgos originales (P1-1/P2-1/P2-2/P2-3/P2-4/P3-1) están resueltos funcionalmente. Queda una nota P2 nueva y acotada en el fix de P2-1 (enmascara `raw` inválido solo cuando el subtype es desconocido); no bloquea QA funcional pero debería corregirse antes de merge/producción si se quiere robustez estricta de validación.
