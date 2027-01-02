# HU-011 — Fase 3: Implementación de normalización de subtipos DGT

- Fecha: 2026-12-22
- Rama de trabajo (worktree aislado): `hu-011-subtype-normalization` basada en `origin/master@adbbb55`
- Worktree: `/Users/josexs/apps/nomecontroles-wt-hu011` (creado para no tocar cambios locales preexistentes)
- Alcance: solo backend (adapter + modelo + schema + merge + tests). Sin frontend, sin filtros API, sin nuevas fuentes.

## 1. Resumen de implementación

Se añadió `subtype` opcional (`string | null`) al modelo de incidencias y al contrato de salida API. El adapter DGT DATEX2 extrae ahora `roadOrCarriagewayOrLaneManagementType` y `speedManagementType` (raw), conserva los campos originales en `raw` y calcula `subtype` mediante un normalizador puro determinista. La política de merge se hizo explícita para que un valor `null`/desconocido no degrade un subtipo conocido, y un subtipo conocido pueda actualizarse a otro conocido (snapshot actual como fuente de verdad).

## 2. Archivos modificados

- `apps/api/src/nomecontroles_api/adapters/dgt_datex2.py`
- `apps/api/src/nomecontroles_api/domain/models.py`
- `apps/api/src/nomecontroles_api/api/schemas.py`
- `apps/api/src/nomecontroles_api/repositories/merge.py`
- `apps/api/tests/test_dgt_adapter.py`
- `apps/api/tests/test_incident_merge.py`
- `reports/HU-011-SUBTYPE-IMPLEMENTATION.md` (este informe)

## 3. Diseño del normalizador

- Función pura: `normalize_incident_subtype(...)` en `adapters/dgt_datex2.py`.
- Entradas: `record_type`, `cause_type`, `detailed_cause`, `road_or_carriageway_or_lane_management_type`, `speed_management_type`.
- Salida: subtipo V1 conocido o `None` (sin evidencia/ambiguo). Nunca `"unknown"`.
- Normaliza tokens por `strip().lower()` solo para comparación; conserva valores originales en `raw`.
- No depende de orden accidental; usa precedencia explícita.

## 4. Reglas y precedencia implementadas

| Prioridad | Condición | Subtype |
|---:|---|---|
| 1 | `roadOrCarriagewayOrLaneManagementType` = `roadClosed` o `carriagewayClosures` | `road_closure` |
| 2 | `laneClosures` | `lane_closure` |
| 3 | `singleAlternateLineTraffic` | `alternating_traffic` |
| 4 | `narrowLanes`, `lanesDeviated`, `doNotUseSpecifiedLanesOrCarriageways`, `useOfSpecifiedLanesOrCarriagewaysAllowed` | `lane_restriction` |
| 5 | `speedManagementType` = `speedRestrictionInOperation` (o SpeedManagement con tipo específico no-`other`) | `speed_restriction` |
| 6 | `weightRestrictionInOperation`, `intermittentShortTermClosures` | `traffic_restriction` |
| 7 | `newRoadworksLayout` o evidencia explícita de `roadMaintenanceType` (valor presente) | `roadworks` |
| 8 | causa/detalle `accident` | `accident` |
| 9 | `abnormalTraffic` / `abnormalTrafficType` / record AbnormalTraffic | `congestion` |
| 10 | causas/detalles de obstrucción: obstruction/vehicleObstruction/infrastructureDamage/environmentalObstruction (incluye objectOnTheRoad, vehicleStuck, damagedRoadSurface, rockfalls, flooding, forestFire) | `obstruction` |
| 11 | `poorEnvironment` / WinterDrivingManagement / PoorEnvironmentConditions / poorEnvironmentType | `weather` |
| 12 | `other`, desconocido, sin evidencia | `null` |

Notas de conflicto aplicadas:
- Cierre/restricción de gestión gana sobre causa subyacente.
- `speedRestrictionInOperation` gana sobre `roadMaintenance`.
- `roadMaintenance` solo no clasifica como roadworks; requiere evidencia de `roadMaintenanceType` (detalle explícito) o `newRoadworksLayout`.
- Caso ambiguo observado: `MaintenanceWorks` + obstruction/objectOnTheRoad => `obstruction` (no roadworks).

## 5. Política de merge

Implementada en `repositories/merge.py` (`_is_known_subtype` + bloque explícito `subtype`):
- Entrante conocido (catálogo V1) => actualiza (incluye A->B).
- Entrante `null`/ausente/desconocido/fuera de catálogo => conserva el valor conocido almacenado.
- Docs antiguos sin `subtype` => `None` por defecto del modelo; aceptan conocido en reingesta.

No se modificaron reglas de lifecycle/freshness/resolución.

## 6. Conservación de datos originales

`raw` conserva/añade:
- `causeType` (existente)
- `detailedCause` (existente)
- `recordType` (existente)
- `managementTypeRaw` (nuevo, valor original)
- `speedManagementTypeRaw` (nuevo, valor original)
- `version`, `publicationTime`, `validityStatus`, `sourceKey`, `situationId`, `recordId` (existentes)

No se sobrescribe evidencia original; `subtype` es derivado.

## 7. Tests ejecutados y resultados

Comando (worktree, uv):

```bash
cd apps/api && uv run pytest -q tests/test_dgt_adapter.py tests/test_incident_merge.py
```

Resultado: **52 passed** (0 failed), 1 warning deprecación preexistente (`pytest-asyncio` / `asyncio.get_event_loop_policy`).

Tests añadidos:
- `test_normalize_incident_subtype_v1_cases` (subtipos V1, unknown/null/other).
- `test_normalize_subtype_conflict_precedence` (cierre>obra, speed>obra, lane restriction>meteo, MaintenanceWorks+obstruction no->roadworks).
- `test_parse_sample_incidents_include_subtype_and_raw_management_fields`.
- `test_parse_extracts_management_subtypes_from_xml` (fixture sintético basado en estructura DATEX2 observada).
- 6 tests de política merge para `subtype` (null->known, known->null, unknown->known, A->B, missing old key, absent new key).

## 8. Limitaciones conocidas

- `subtype` es derivado del snapshot DGT; no añade filtro API ni UI (fuera de alcance).
- La regla de roadworks exige evidencia de `roadMaintenanceType` (o `newRoadworksLayout`); casos de mantenimiento sin detalle explícito quedan en `null` (conservador).
- No se re-muestreó feed real en esta fase de código; Fase 2 ya validó snapshot 2026-12-21 y recomendó re-muestrear antes de desplegar/cerrar.
- No se ejecutó suite completa del repo (solo tests específicos de HU).

## 9. Diferencias respecto a la propuesta de Fase 2

- Se implementó la precedencia/valores V1 acordados sin añadir subtipos extra.
- Ajuste defensivo: no se usa `MaintenanceWorks` record type por sí solo como evidencia de roadworks (evita clasificar el caso observado MaintenanceWorks+obstruction como obra); se exige evidencia explícita de `roadMaintenanceType`/layout.
- `speedRestrictionInOperation` se acepta como evidencia de speed restriction cuando aparece; tipos speed desconocidos no-`other` también se tratan como restricción de velocidad, pero `other` queda ambiguo (null) salvo otra regla.

## 10. Estado Git final

Worktree de implementación:
- Branch: `hu-011-subtype-normalization`
- Base: `origin/master@adbbb55` (HEAD del worktree: `adbbb55`)
- Cambios: solo los archivos listados arriba (sin commit).

Repo original `/Users/josexs/apps/nomecontroles` (intacto):
- Branch: `master@5d038ec` (0 ahead / 12 behind origin/master)
- Preexistentes conservados: `M README.md`, `M docs/DEPLOYMENT.md`, `?? apps/api/uv.lock`, `?? reports/`

No se realizó merge, commit, push ni PR.
