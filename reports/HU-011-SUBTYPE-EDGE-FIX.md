# HU-011 — Fase 4.3: Corrección del borde de validación

- Fecha: 2026-12-22
- Worktree: `/Users/josexs/apps/nomecontroles-wt-hu011`
- Rama: `hu-011-subtype-normalization` (HEAD `adbbb55`, base `origin/master@adbbb55`)
- Alcance: solo borde P2-1 identificado en Fase 4.2 + tests + limpieza del helper sin uso. Sin cambios de clasificación/contratos/category/status/lifecycle.

## 1. Problema reproducido

Fase 4.2 detectó que, cuando `subtype` era desconocido y `raw` tenía un valor inválido/no-dict (`None`, string, lista), el `model_validator` de `Incident` reemplazaba `raw` por `{"subtypeOriginalUnknown": ...}` y normalizaba `subtype` a `None`, haciendo que el documento pasara validación.

Efecto: se enmascaraba el error real de validación de `raw` y se perdía el valor inválido original de `raw`.

Reproducción (antes de la corrección, confirmada en revisión): `Incident.model_validate({... , "subtype":"weird", "raw": None/"bad"/[]})` devolvía instancia válida con `raw={'subtypeOriginalUnknown': 'weird'}`.

## 2. Corrección aplicada

Archivo: `apps/api/src/nomecontroles_api/domain/models.py` (`Incident._normalize_unknown_subtype`)

Lógica mínima:
- `subtype` conocido o `None` / sin campo subtype: sin cambios (return data).
- `subtype` desconocido + `raw` ausente: crea `raw={"subtypeOriginalUnknown": <original>}` y normaliza `subtype=None` (compatibilidad).
- `subtype` desconocido + `raw` dict: copia superficial de `raw`, añade `subtypeOriginalUnknown` (setdefault), normaliza `subtype=None`.
- `subtype` desconocido + `raw` presente pero inválido/no-dict: **no sustituye `raw`**; solo normaliza `subtype=None` y deja que Pydantic falle por `raw`.

No se relaja la validación de `raw`. No se muta el input original (se copia `data` y, cuando aplica, `raw`).

## 3. Comportamiento antes/después

| Caso | Antes | Después |
|---|---|---|
| subtype desconocido + raw dict | subtype=`None`, preserva raw + `subtypeOriginalUnknown` | Igual (correcto) |
| subtype desconocido + raw ausente | subtype=`None`, raw creado con `subtypeOriginalUnknown` | Igual (correcto) |
| subtype desconocido + raw=`None` | **Validaba** (enmascaraba raw) | **ValidationError** en `raw` |
| subtype desconocido + raw string | **Validaba** (enmascaraba raw) | **ValidationError** en `raw` |
| subtype desconocido + raw lista | **Validaba** (enmascaraba raw) | **ValidationError** en `raw` |
| subtype válido + raw inválido | ValidationError en `raw` | Igual |

## 4. Helper sin uso

- `normalize_stored_subtype()` (dominio) estaba definido pero sin usos en src/tests. Se eliminó.
- `KNOWN_INCIDENT_SUBTYPES` permanece como única fuente de verdad (usado por adapter/merge/model validator).

## 5. Tests añadidos

`apps/api/tests/test_incident_merge.py`:
- `test_model_unknown_subtype_with_raw_missing_preserves_original` (raw ausente).
- `test_model_unknown_subtype_does_not_mask_invalid_raw` (raw `None`/string/list/123 => `ValidationError` con loc en `raw`).
- `test_model_unknown_subtype_does_not_mutate_original_input` (input y raw original no mutados).

Se mantiene el test existente `test_model_read_tolerates_missing_null_and_unknown_subtype` (sin subtype, subtype null, unknown+raw dict válido).

## 6. Resultados

```bash
cd apps/api && uv run pytest -q tests/test_dgt_adapter.py tests/test_incident_merge.py
# 59 passed, 1 warning (pytest-asyncio deprecation preexistente)

cd apps/api && uv run pytest -q > /tmp/hu011_fix2.txt 2>&1; echo EXIT:$?
# EXIT:0 (suite completa backend, sin fallos; warnings preexistentes)
```

## 7. Diff resumido

```text
apps/api/src/nomecontroles_api/adapters/dgt_datex2.py  | 164 +-
apps/api/src/nomecontroles_api/api/schemas.py           |   3 +
apps/api/src/nomecontroles_api/domain/models.py         |  54 +-
apps/api/src/nomecontroles_api/repositories/merge.py    |  13 +
apps/api/tests/test_dgt_adapter.py                      | 314 +++
apps/api/tests/test_incident_merge.py                   | 122 +++
6 files changed, 668 insertions(+), 2 deletions(-)
```

## 8. Estado Git final

- Repo original `/Users/josexs/apps/nomecontroles`: intacto (`master@5d038ec`, preexistentes conservados).
- Worktree `/Users/josexs/apps/nomecontroles-wt-hu011`: `hu-011-subtype-normalization@adbbb55`, cambios HU-011 sin commit (6 archivos de código/tests + reports/uv.lock untracked).

No se modificaron reglas de clasificación, category/status/lifecycle, contratos API, ni se realizó commit/push/PR/merge/despliegue.
