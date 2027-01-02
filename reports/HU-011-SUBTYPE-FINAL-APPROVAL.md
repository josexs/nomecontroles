# HU-011 — Fase 4.4: Revisión independiente final (aprobación previa a QA)

- Fecha: 2026-12-22
- Revisor: revisión automatizada independiente (solo lectura + tests específicos)
- Worktree: `/Users/josexs/apps/nomecontroles-wt-hu011`
- Rama: `hu-011-subtype-normalization` (HEAD `adbbb55`, base `origin/master@adbbb55`)
- Alcance: verificación Fase 4.3 + revisión acumulada HU-011 vs `origin/master@adbbb55`

## 1. Estado Git

### Repo original (`/Users/josexs/apps/nomecontroles`) — intacto
- `master@5d038ec`, `origin/master@adbbb55`, `0 ahead / 12 behind`.
- Preexistentes sin tocar: `M README.md`, `M docs/DEPLOYMENT.md`, `?? apps/api/uv.lock`, `?? reports/`.

### Worktree
- `hu-011-subtype-normalization@adbbb55` (merge-base confirmado con `origin/master`).
- Cambios código/tests HU-011: 6 archivos.
- Untracked: `apps/api/uv.lock`, `reports/`.

## 2. Diff acumulado

`git diff --stat origin/master...HEAD` (código/tests): 6 files, 668 insertions(+), 2 deletions(-).

- `apps/api/src/nomecontroles_api/adapters/dgt_datex2.py` — normalizador determinista + extracción raw mgmt/speed + subtype.
- `apps/api/src/nomecontroles_api/domain/models.py` — catálogo único + subtype opcional + validador lectura tolerante.
- `apps/api/src/nomecontroles_api/api/schemas.py` — `subtype` opcional en `IncidentOut`/mapeo.
- `apps/api/src/nomecontroles_api/repositories/merge.py` — política explícita subtype (catálogo único).
- `apps/api/tests/test_dgt_adapter.py` / `apps/api/tests/test_incident_merge.py` — cobertura HU-011.

Sin cambios en frontend, endpoints/filtros públicos, ingesta nuevas fuentes, cámaras, infra, deploy config, category/status/lifecycle.

## 3. Verificación Fase 4.3 (borde P2-1)

Archivo auditado: `apps/api/src/nomecontroles_api/domain/models.py:126-149` (`Incident._normalize_unknown_subtype`).

Comprobación ejecutada (read-only, uv run python):

| Caso | Resultado |
|---|---|
| Subtype desconocido + raw dict | `subtype=None`, raw conserva claves originales y añade `subtypeOriginalUnknown` |
| Subtype desconocido + raw ausente | `subtype=None`, `raw={'subtypeOriginalUnknown': ...}` (compatibilidad) |
| Subtype desconocido + raw `None` | `ValidationError`, loc `('raw',)` |
| Subtype desconocido + raw string | `ValidationError`, loc `('raw',)` |
| Subtype desconocido + raw lista | `ValidationError`, loc `('raw',)` |
| Subtype desconocido + raw número/float/bool | `ValidationError`, loc `('raw',)` |
| Subtype válido + raw inválido | `ValidationError`, loc `('raw',)` (no relajado) |
| No mutación input/raw original | Confirmado (sin mutación) |

Conclusión: la corrección 4.3 resuelve la nota P2 de Fase 4.2. No enmascara errores de `raw`; no relaja validación global.

## 4. Revisión de arquitectura (acumulada)

- **Catálogo único:** `KNOWN_INCIDENT_SUBTYPES` definido en `domain/models.py` (derivado de `IncidentSubtype` Literal). Adapter y merge importan la constante. Sin duplicados en src.
- **Tipado/contrato:** dominio `subtype: Optional[str]` con validador de lectura tolerante; API `Optional[str]=None`. Coherente.
- **Compatibilidad Mongo antigua:** docs sin subtype / subtype null / subtype válido / subtype desconocido (con raw dict/ausente) legibles.
- **No mutación:** validador copia `data` y `raw` solo en ruta de normalización.
- **Scope:** sin cambios en category/status/lifecycle, endpoints, filtros, frontend, fuentes, cámaras, infra.

## 5. Clasificación DATEX2 (vs Fase 2)

Revisado `adapters/dgt_datex2.py` normalizador:
- Precedencia 1-12 preservada (cierre > lane closure > alternating > lane restriction > speed restriction > traffic restriction > roadworks > accident > congestion > obstruction > weather > null).
- Cierre/restricción de gestión gana sobre causa subyacente.
- `roadMaintenance` ambiguo (sin `roadMaintenanceType` reconocido y sin `newRoadworksLayout`) => `null`.
- `speedRestrictionInOperation` único speed reconocido; `other`/desconocido => no speed_restriction.
- `roadMaintenanceType=roadworks` reconocido; desconocido => no roadworks; `newRoadworksLayout` reconocido.
- `other`/valores no interpretables => `null`. Determinista, case-insensitive.

No se observaron cambios indirectos de clasificación en Fase 4.3.

## 6. Compatibilidad MongoDB

- Sin migración destructiva.
- Incidentes antiguos sin subtype: válidos (`None`).
- Subtype desconocido: normalizado a `None` en lectura; original preservado en `raw.subtypeOriginalUnknown` cuando viable (raw dict/ausente). Raw inválido no se enmascara.
- `raw` original no se sobrescribe (solo se añade clave en copia cuando aplica).

## 7. Merge y persistencia

- `merge.py` usa `_is_known_subtype` sobre catálogo único.
- Known entrante actualiza (incluye A->B). `null`/ausente/desconocido no degrada conocido.
- No toca lifecycle/status/category/freshness/resolvedAt.
- Raw se fusiona por merge_raw existente (sin pérdida por subtype).

## 8. Tests

Revisados tests añadidos/existentes (adapter + merge): cubren P1-1, P2-2, P2-3, P2-4, P2-1 edge, merge policy, raw preservation, unknown subtype cases.

Ejecución (solo lectura):
```bash
cd apps/api && uv run pytest -q tests/test_dgt_adapter.py tests/test_incident_merge.py tests/test_api.py
# EXIT:0
```
Suite completa no repetida (Fase 4.3 reportó EXIT:0).

## 9. Riesgos residuales (no bloqueantes)

- **P3:** snapshot DGT validado puntual (2026-12-21); re-muestrear antes de desplegar/cerrar HU-011.
- **P3:** no se ejecutó QA/UAT manual ni revisión funcional en entorno real.
- **P3:** `Incident.subtype` es `Optional[str]` en runtime (tolerancia de lectura) y la validez se impone por normalizador/merge/catálogo; decisión documentada.
- **P3:** `uv.lock`/`reports/` untracked en worktree (no funcional).

## 10. Veredicto final

**APPROVED**

La corrección Fase 4.3 resuelve la nota residual de Fase 4.2. La implementación acumulada HU-011 es coherente con la especificación Fase 2, conserva compatibilidad con docs antiguos, no introduce regresiones observadas y está lista para QA.

No se modificó código. No commit/push/PR/merge/despliegue.
