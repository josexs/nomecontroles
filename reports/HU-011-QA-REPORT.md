# HU-011 — Fase 5: QA integral backend y validación DGT

- Fecha: 2026-12-22
- Worktree (solo lectura QA): `/Users/josexs/apps/nomecontroles-wt-hu011`
- Rama: `hu-011-subtype-normalization` (HEAD `adbbb55`, base `origin/master@adbbb55`)
- Revisión técnica previa: `reports/HU-011-SUBTYPE-FINAL-APPROVAL.md` (APPROVED)
- Alcance: QA backend/integración/regresión + revalidación feed DGT. **Sin modificar código/tests.**

## 1. Estado Git

### Repo original (`/Users/josexs/apps/nomecontroles`) — intacto
- `master@5d038ec`, `origin/master@adbbb55`, `0 ahead / 12 behind`.
- Preexistentes sin tocar: `M README.md`, `M docs/DEPLOYMENT.md`, `?? apps/api/uv.lock`, `?? reports/`.

### Worktree
- `hu-011-subtype-normalization@adbbb55`.
- Diff acumulado (sin cambios inesperados): 6 archivos código/tests, 668 insertions(+), 2 deletions(-).
- Untracked: `apps/api/uv.lock`, `reports/`.

## 2. Suite completa y resultados

Comando:
```bash
cd apps/api && uv run pytest -q
```

Resultado:
- **EXIT:0** (suite completa pasada)
- **405 tests** (contados desde progreso pytest, 100%)
- **0 failed, 0 errors**
- Warnings (preexistentes, no HU-011):
  - `uv` dev-dependencies deprecation (`tool.uv.dev-dependencies`)
  - `StarletteDeprecationWarning` sobre `httpx`/starlette testclient
  - `pytest-asyncio` `asyncio.get_event_loop_policy` deprecation (Python 3.16)
- Duración: no capturada con precisión en la ejecución registrada (run completo finalizado con EXIT:0).

### Subconjuntos relevantes (identificables)
```bash
cd apps/api && uv run pytest -q tests/test_dgt_adapter.py tests/test_incident_merge.py tests/test_api.py
# EXIT:0, 64 tests
```

- Adapter/normalización HU-011: cubierto por `tests/test_dgt_adapter.py` (incluye casos P1-1/P2-2/P2-3/bordes).
- Merge/modelo compatibilidad: cubierto por `tests/test_incident_merge.py` (incluye política subtype + P2-1/P2-4/P4.3).
- API/serialización: cubierto por `tests/test_api.py` (contrato existente; no fallos). No hay test de modelo aislado dedicado; el comportamiento de modelo se valida vía merge/adapter/API y script de integración.

## 3. QA de integración (flujo real, read-only)

Ejecutado con `uv run python` en worktree (sin red, sin DB real, sin escrituras productivas). Se usó fixture DATEX2 real del repo + `mongomock`.

Flujo verificado: **DATEX2 XML → adapter.parse() → normalización → modelo Incident → merge → persistencia mongomock → schema/API**.

Resultados observados:
- Parse fixture: 3 incidencias.
  - `dgt:sit:1001:rec:2001` category=`works` subtype=`roadworks` mgmtRaw=`None` speedRaw=`None`.
  - `dgt:sit:1002:rec:2002` category=`weather` subtype=`weather`.
  - `dgt:sit:1003:rec:2003` category=`unknown` subtype=`None` (fallback null).
- Upsert mongomock: `{'inserted': 3, 'updated': 0, 'total': 3}`.
- Documento legacy sin `subtype`: lectura por `Incident.model_validate` => `subtype=None`.
- Merge: conocido->`null` conserva conocido; conocido->desconocido conserva conocido; conocido->conocido actualiza (A->B).
- API (`incident_to_out`): incluye `subtype` (`roadworks`) y serializa legacy sin subtype como `None`.
- Documento almacenado con subtype fuera de catálogo: lectura tolerante => `subtype=None` y preserva `raw.subtypeOriginalUnknown`.

## 4. Resultados de MongoDB

- **MongoDB real:** no disponible/configurada para QA en este entorno (no se intentó conexión a producción). No se realizaron escrituras en producción.
- **Simulación Mongo:** mongomock (misma capa de repositorio) OK para inserción/lectura/upsert/legacy.
- Limitación: no valida diferencias de comportamiento del motor Mongo real (índices/colaciones/tipos BSON específicos) más allá de lo cubierto por tests existentes.

## 5. Snapshot DGT y comparación con Fase 2

Feed oficial (mismo de Fase 2): `https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v37.xml`

Captura QA (solo /tmp, no guardada en repo):
- Fecha captura: 2026-12-22
- HTTP: 200
- Tamaño: 4,419,255 bytes (~4.4 MB)
- `situationRecord`: **1032**

### Comparación con Fase 2 (2026-12-21, 1229 registros)

| Aspecto | Fase 2 (2026-12-21) | QA (2026-12-22) | Observación |
|---|---:|---:|---|
| Registros | 1229 | 1032 | Variación normal por snapshot |
| validityStatus | active | active (1032) | Sin cambio |
| speedManagementType | speedRestrictionInOperation (41) | speedRestrictionInOperation (55) | Sin valores nuevos |
| roadOrCarriagewayOrLaneManagementType | laneClosures/singleAlternateLineTraffic/carriagewayClosures/.../other/weightRestrictionInOperation | mismos valores observados (laneClosures 168, carriagewayClosures 91, doNotUseSpecifiedLanesOrCarriageways 78, singleAlternateLineTraffic 57, narrowLanes 33, roadClosed 31, newRoadworksLayout 27, other 13, intermittentShortTermClosures 12, lanesDeviated 11, useOfSpecifiedLanesOrCarriagewaysAllowed 11, weightRestrictionInOperation 3) | **Sin valores management nuevos** |
| causeType | roadMaintenance, vehicleObstruction, poorEnvironment, obstruction, abnormalTraffic, accident, environmentalObstruction, infrastructureDamageObstruction, roadOrCarriagewayOrLaneManagement | mismos valores | Sin valores nuevos |
| detailedCause | incluía roadworks, vehicleStuck, objectOnTheRoad, snowfall, slowTraffic, accident, rockfalls, damagedRoadSurface, other, frost, fog, flooding, strongWinds, rain, vehicleOnFire, forestFire | mismos + `poorEnvironmentType=smokeHazard` (1) y `poorEnvironmentType` valores ya vistos; `vehicleOnFire` presente | **Nuevo observado:** `smokeHazard` |
| record types | RoadOrCarriagewayOrLaneManagement, GenericSituationRecord, SpeedManagement, AbnormalTraffic, GeneralObstruction, etc. | incluye además `GeneralInstructionOrMessageToRoadUsers` (39), `WinterDrivingManagement` (27), `MaintenanceWorks` (1) | Tipos presentes en snapshot (normalizador ya considera PoorEnvironmentConditions/WinterDrivingManagement) |

### Valores nuevos / a vigilar
- `poorEnvironmentType=smokeHazard` (1 caso): no estaba en whitelist de `_WEATHER_ENV_TYPES`, pero la regla 11 clasifica por `poorEnvironmentType` key/`poorEnvironment` cause/record type => clasificado como `weather` (verificado en muestra). No se inventó semántica; clasificación conservadora por evidencia de entorno adverso ya contemplada por regla general.
- `GeneralInstructionOrMessageToRoadUsers` (39): clasificados por causa/detalle (`weather` 35, `obstruction` 4). No hubo nulls inesperados.

## 6. Distribución de subtipos (snapshot QA)

Total: 1032

| subtype | count |
|---|---:|
| obstruction | 319 |
| lane_closure | 168 |
| lane_restriction | 133 |
| road_closure | 122 |
| weather | 82 |
| alternating_traffic | 57 |
| speed_restriction | 55 |
| roadworks | 36 |
| accident | 20 |
| traffic_restriction | 15 |
| congestion | 15 |
| `null` | 10 |

`null` (10/1032, 0.97%): todos `roadOrCarriagewayOrLaneManagement` + cause/detail/management `other` (sin evidencia interpretable). Esperado por regla conservadora.

No se observaron clasificaciones inesperadas en los nulos ni en los casos nuevos inspeccionados (`smokeHazard`, GIM).

## 7. Regresiones comprobadas

- Suite completa: **405 passed, EXIT:0**.
- Subconjunto adapter+merge+API: **64 passed, EXIT:0**.
- No cambios de código en category/status/lifecycle/endpoints/filtros/frontend/fuentes.
- Contrato API mantiene campos existentes y añade `subtype` opcional (compatible).
- Merge legacy/known-null/known-unknown/known-known: comportamiento esperado.

## 8. Incidencias detectadas

- **No se detectaron fallos bloqueantes** en tests ni en QA de integración simulada.
- Hallazgo informativo (no bloqueante): `poorEnvironmentType=smokeHazard` es valor nuevo respecto a Fase 2; actualmente clasifica a `weather` por la regla general de `poorenvironmentType` (seguro), pero no está en la whitelist explícita `_WEATHER_ENV_TYPES`. Considerar añadirlo en una futura iteración si se quiere consistencia explícita de whitelist.

## 9. Limitaciones

- No se ejecutó contra MongoDB real/productivo (solo mongomock). Sin escrituras en producción.
- Duración exacta de suite completa no capturada (EXIT:0).
- Snapshot DGT es puntual (2026-12-22); los valores pueden cambiar.
- No QA E2E/UI (fuera de alcance y no hay cambios frontend).
- No se re-ejecutó en entorno desplegado.

## 10. Veredicto final

**APPROVED WITH NOTES**

HU-011 pasa suite completa (405, EXIT:0), QA de integración simulada y revalidación DGT sin valores de management/speed nuevos críticos. Queda una nota no bloqueante: `smokeHazard` apareció como nuevo `poorEnvironmentType` y ya clasifica como `weather` por regla general; recomendable incluirlo explícitamente en whitelist en mantenimiento futuro. Listo para preparar PR (sin cambios de código en esta fase).
