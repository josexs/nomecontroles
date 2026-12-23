# HU-011 — Revisión técnica independiente (Fase 4)

- Fecha: 2026-12-22
- Revisor: revisión automatizada independiente (solo lectura)
- Alcance: diff `origin/master@adbbb55...HEAD` en worktree de implementación
- Resultado: **sin modificaciones de código**

## 1. Resumen ejecutivo

La implementación cumple la mayor parte del contrato HU-011: añade `subtype` opcional, conserva campos raw originales, integra un normalizador determinista y una política de merge explícita. No se observan regresiones obvias en `category/status/lifecycle` ni en contratos existentes.

No se identifican hallazgos P0. Hay hallazgos P1/P2 principalmente por cobertura insuficiente en casos límite advertidos por la Fase 2 (especialmente `roadMaintenance` sin evidencia de detalle) y por una pequeña sobre-clasificación posible en reglas de velocidad/obras ante valores futuros desconocidos.

**Veredicto: APPROVED WITH NOTES** (apto para QA con observaciones; recomendable cerrar P1 de cobertura antes o durante fase de correcciones si se exige máxima confianza).

## 2. Alcance y metodología

Revisión realizada:
- Inspección de estado Git (repo original y worktree).
- `git diff --stat` y diff completo de código/tests.
- Revisión manual de: `adapters/dgt_datex2.py`, `domain/models.py`, `api/schemas.py`, `repositories/merge.py`, tests añadidos.
- Contraste con matriz/precedencia/merge policy de Fase 2.
- Verificación de ejecución existente reportada por Fase 3 (52 passed); no se reejecutó suite completa.

No realizado (por alcance/fase): QA/UAT, despliegue, pruebas E2E, re-muestreo live DGT.

## 3. Estado Git

### Repo original (`/Users/josexs/apps/nomecontroles`) — intacto
- Branch: `master@5d038ec`
- `origin/master`: `adbbb55`
- Divergencia: `0 ahead / 12 behind`
- Cambios preexistentes: `M README.md`, `M docs/DEPLOYMENT.md`, `?? apps/api/uv.lock`, `?? reports/`

### Worktree (`/Users/josexs/apps/nomecontroles-wt-hu011`)
- Branch: `hu-011-subtype-normalization`
- HEAD: `adbbb55` (base `origin/master@adbbb55`, `merge-base` confirmado)
- Cambios de implementación: 6 archivos (4 src + 2 tests), 502 inserciones.
- Untracked: `apps/api/uv.lock`, `reports/` (incluye informe de implementación/revisión). No son parte del código funcional.

## 4. Revisión de arquitectura y contratos

- `subtype` añadido como `Optional[IncidentSubtype] = None` en `domain.Incident` (`domain/models.py:91-93`) y `Optional[str] = None` en `IncidentOut` (`api/schemas.py:63-64`). Compatible con docs antiguos.
- `incident_to_out` mapea `subtype` (`api/schemas.py:96`). Sin cambios en otros campos.
- No se modificaron `category`, `status`, lifecycle, freshness ni lógica de reposición/ingesta.
- Merge conserva política existente y añade regla explícita para `subtype`.
- Adapter solo añade extracción/normalización y campos raw; no cambia dedupe/id/status/category.

Riesgo contractual menor: dominio usa `Literal` estricto para `subtype` mientras salida API usa `str`. Aceptable hoy (solo valores conocidos o null), pero ver P2-1.

## 5. Auditoría del normalizador

Referencia: `adapters/dgt_datex2.py:113-287`.

### Aciertos
- Precedencia explícita 1-12 coincide con matriz validada (cierres/alterno/restricción carril/velocidad/restricción tráfico/obras/accidente/congestión/obstrucción/meteo/null).
- Gestión explícita gana sobre causa subyacente (ej. cierre por rockfall => `road_closure`).
- `newRoadworksLayout` y `roadMaintenanceType` (detalle explícito) se consideran evidencia de obra.
- No clasifica por `roadMaintenance` causeType sola sin detalle (defensivo).
- Maneja `null`/ausente/valores desconocidos => `None`.
- Normaliza tokens case-insensitively.

### Observaciones
- Regla 5 (`speedRestrictionInOperation` o SpeedManagement con speed no-None y no-`other`) clasifica como `speed_restriction` cualquier speedManagementType específico desconocido futuro. Puede ser razonable, pero es una inferencia amplia.
- Regla 7 acepta cualquier `roadMaintenanceType` presente (no solo valor `roadworks`). En snapshot observado solo apareció `roadworks`; si DGT emite otro valor de mantenimiento, se clasificaría como `roadworks`.
- Regla 9 clasifica cualquier `abnormalTraffic` (cause o record) como `congestion`; alineado con evidencia observada (`slowTraffic`) pero amplio.

## 6. Auditoría del merge

Referencia: `repositories/merge.py:191-257`.

- `KNOWN_INCIDENT_SUBTYPES` + `_is_known_subtype` filtran catálogo.
- Política implementada:
  - known incoming => actualiza (`merged["subtype"]=...`).
  - null/ausente/desconocido => no sobrescribe (clave en `policy_keys`, sin asignación).
  - A->B conocido => actualiza (correcto para snapshot vigente).
- `subtype` se añade a `policy_keys`, evitando fallback genérico no controlado.
- Insert path (`old is None`) conserva doc nuevo y solo ajusta `firstSeenAt`; `subtype` pasa tal cual (normalmente conocido/null por normalizador).

No se observan caminos alternativos en merge que borren subtype conocido. Integración real de upsert usa `merge_incident_docs` en memory/mongo (ya existente).

## 7. Conservación de datos originales

Adapter guarda en raw: `sourceKey, situationId, recordId, version, recordType, validityStatus, causeType, detailedCause, managementTypeRaw, speedManagementTypeRaw, publicationTime` (`dgt_datex2.py:633-646`).

- Se conservan cause/detailedCause y se añaden management/speed raw.
- Se extrae solo el primer valor no vacío por tipo de management (`_collect_management_types`), suficiente para el caso observado; si hubiera múltiples valores distintos sería pérdida parcial (no observado).

## 8. Tests y cobertura

Fase 3 reporta: `52 passed, 0 failed` en `tests/test_dgt_adapter.py` + `tests/test_incident_merge.py`.

Tests añadidos cubren:
- Casos V1 principales y varios conflictos.
- Extracción de `laneClosures` y `speedRestrictionInOperation` desde XML sintético.
- Merge: null->known, known->null, unknown->known, known A->B, missing old key, absent new key.

Coberturas faltantes relevantes (ver hallazgos): `roadMaintenance` sin `roadMaintenanceType` (caso explícitamente advertido), speedManagementType `other`, speedManagementType desconocido no-other, valor `roadMaintenanceType` distinto de `roadworks`, compatibilidad de carga de doc antiguo sin subtype vía modelo/API.

## 9. Hallazgos

### P1-1 — Falta test del caso crítico advertido: `roadMaintenance` sin evidencia de detalle
- **Severidad:** P1
- **Ubicación:** `apps/api/tests/test_dgt_adapter.py` (tests HU-011 añadidos)
- **Problema:** No hay prueba para `causeType=roadMaintenance` sin `roadMaintenanceType` y sin `newRoadworksLayout`/mgmt específico.
- **Escenario:** registro con `causeType=roadMaintenance`, `detailedCause={}` o detalle no relacionado, sin management type. El código devuelve `None` (por regla 7 defensiva).
- **Consecuencia:** el comportamiento clave decidido en Fase 3 no está protegido por regresión; un cambio futuro podría volver a clasificar ciegamente como `roadworks`.
- **Evidencia:** implementación en `dgt_datex2.py:259-269` exige `road_maintenance_detail` presente/no vacío o `newRoadworksLayout`; no existe test que lo fije.
- **Corrección recomendada (no implementada):** añadir test explícito para `roadMaintenance` sin detalle => `None`, y otro para detalle vacío.

### P2-1 — Dominio `Literal` estricto puede rechazar valores legacy/futuros inesperados al cargar
- **Severidad:** P2
- **Ubicación:** `apps/api/src/nomecontroles_api/domain/models.py:22-39,93`
- **Problema:** `subtype` usa `IncidentSubtype` Literal cerrado.
- **Escenario:** documento Mongo con `subtype` fuera de catálogo (edición manual, bug antiguo, migración futura) pasa por `Incident.model_validate` (`repositories/mongo.py`/memoria/API) y falla validación.
- **Consecuencia:** error de lectura/serialización para ese registro; impacto bajo hoy porque solo se escriben valores controlados.
- **Evidencia:** modelo define Literal; merge conserva old unknown solo si ya existe, pero carga posterior sería estricta.
- **Corrección recomendada:** considerar `Optional[str]` en dominio + validación por catálogo en normalizador/merge, o tolerancia de lectura con normalización a `None`.

### P2-2 — Regla de speed restriction amplia para tipos desconocidos no-`other`
- **Severidad:** P2
- **Ubicación:** `apps/api/src/nomecontroles_api/adapters/dgt_datex2.py:240-248`
- **Problema:** para `SpeedManagement`, cualquier `speedManagementType` específico distinto de `None` y distinto de `other` devuelve `speed_restriction`.
- **Escenario:** DGT publica un `speedManagementType` futuro no observado (no necesariamente restricción en operación).
- **Consecuencia:** posible falso positivo de `speed_restriction`.
- **Evidencia:** condición `speed not in (None, "other")` dentro de rama SpeedManagement.
- **Corrección recomendada:** aceptar solo valores observados/whitelist (`speedRestrictionInOperation`) y devolver `None` para desconocidos; añadir test.

### P2-3 — Regla roadworks acepta cualquier `roadMaintenanceType` no vacío
- **Severidad:** P2
- **Ubicación:** `apps/api/src/nomecontroles_api/adapters/dgt_datex2.py:259-269`
- **Problema:** cualquier `roadMaintenanceType` presente activa `roadworks`.
- **Escenario:** DGT emite `roadMaintenanceType` con valor distinto (no `roadworks`) que no deba mapearse a obras.
- **Consecuencia:** posible falso positivo.
- **Evidencia:** comparación solo por presencia/no vacío.
- **Corrección recomendada:** whitelist explícita (`roadworks`, y otros validados con evidencia) o mantener conservador y documentar.

### P2-4 — Cobertura de tests incompleta para casos de borde
- **Severidad:** P2
- **Ubicación:** `apps/api/tests/test_dgt_adapter.py`, `apps/api/tests/test_incident_merge.py`
- **Problema:** faltan casos de borde relevantes.
- **Escenario:** speedManagementType=`other`; speedManagementType desconocido; roadMaintenanceType no-`roadworks`; compatibilidad de `IncidentOut`/`Incident` con doc sin subtype.
- **Consecuencia:** regresiones no detectadas.
- **Evidencia:** ausencia de asserts para esos casos en diff.
- **Corrección recomendada:** añadir tests puntuales de borde y un test de serialización/modelo con payload antiguo sin `subtype`.

### P3-1 — Catálogo de subtipos duplicado
- **Severidad:** P3
- **Ubicación:** `adapters/dgt_datex2.py:115-127`, `repositories/merge.py:195-208`, `domain/models.py:24-36`
- **Problema:** lista de subtipos repetida en 3 sitios.
- **Escenario:** futuro cambio de catálogo en un sitio y no en otros.
- **Consecuencia:** drift de validación/merge.
- **Evidencia:** tres definiciones literales.
- **Corrección recomendada:** centralizar constante en dominio/util compartido.

## 10. Riesgos residuales

- Snapshot real DGT validado solo en Fase 2 (2026-12-21); pueden aparecer valores nuevos.
- Sin re-ejecución completa de suite ni QA/UAT.
- `uv.lock` y reports aparecen untracked en worktree (ruido, no funcional).

## 11. Veredicto final

**APPROVED WITH NOTES**

La implementación es razonable y segura para pasar a QA funcional acotada, siempre que se tengan en cuenta las notas P2 y preferiblemente se añada el test P1-1 antes de merge para fijar la decisión sobre `roadMaintenance` sin detalle.
