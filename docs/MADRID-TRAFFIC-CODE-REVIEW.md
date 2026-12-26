# Madrid Traffic — Code Review (Fase 3, independiente)

- **Fecha:** 2026-12-26
- **Alcance:** revisión read-only del worktree `/tmp/opencode/nc-madrid-traffic-phase2` (rama `feat/madrid-traffic-intensity-backend`), commit base `5d038ec`. No se modificó código/tests/config. No ingestas. No Mongo. No GitHub/Render/Vercel.
- **Evidencia ejecutada:** `PYTHONPATH=src pytest tests -q` en `apps/api` → **EXIT:0** (suite completa). Revisión manual de diff/código real.

## 1) Veredicto global

**NO APROBADO para primera ingesta supervisada todavía (bloqueante CRS/documental + 1 bloqueo técnico de bbox Mongo).**

- Implementación funcional en memoria/tests y alineada en gran parte con patrones existentes (flag off, lock, retries, upsert conservador, sin borrado por ausencia, sin raw/XML completo).
- **Bloqueante A (CRS):** la conversión matemática UTM30N es correcta para EPSG:25830, y las coordenadas reales convierten a puntos plausibles en Madrid; pero **no hay evidencia documental oficial del Ayuntamiento extraída/confirmada** que fije el CRS del feed (`st_x/st_y`) como EPSG:25830. EPSG:23030 (ED50 UTM30N) es alternativa plausible en datasets históricos y produciría desplazamiento ~100 m (error geográfico silencioso). No es suficiente “cae en Madrid”.
- **Bloqueante B (técnico):** el filtro `bbox` en Mongo usa `$geoWithin` + `$box` sobre índice `2dsphere` (`repositories/mongo.py:535` índice GEOSPHERE, `:586-589` usa `$geoWithin+$box`), combinación incorrecta para 2dsphere ( `$box` es sintaxis de índice 2d; en 2dsphere debe usarse `$geometry` Polygon). Riesgo de error en runtime o comportamiento incorrecto en Mongo real (no cubierto por tests, que usan memoria).

## 2) Hallazgos (P0-P3)

### P0
- **P0-1 — CRS del feed no confirmado documentalmente (bloqueante de activación).**
  - Evidencia: `adapters/madrid_traffic.py` asume/implementa solo EPSG:25830 (`utm_to_wgs84`, línea ~120-173) y el config default es `EPSG:25830` (`core/config.py:86-92`). El doc propio reconoce la caveat (`docs/MADRID-TRAFFIC-INTENSITY.md`).
  - Riesgo: si la fuente publica ED50 (EPSG:23030) o CRS distinto, los puntos quedan desplazados (~decenas/centena de metros) pero dentro de Madrid y pasan `_valid_wgs84` (40.0-40.9/-4.2--3.2). Error silencioso, geográficamente incorrecto.
  - Repro: `utm_to_wgs84(436004.103195086,4472588.47356732, crs="EPSG:25830")` => `40.401447,-3.754152` (parece correcto). No hay prueba equivalente contra valor oficial declarado por el Ayuntamiento.

### P1
- **P1-1 — BBox Mongo incompatible con índice 2dsphere.**
  - Evidencia: índice `self.col.create_index([("geometry", GEOSPHERE)], sparse=True)` (`repositories/mongo.py:535`, `ensure_indexes`). Consulta: `query["geometry"] = {"$geoWithin": {"$box": [[min_lon, min_lat], [max_lon, max_lat]]}}` (`repositories/mongo.py:586-589`, `list_traffic_points`).
  - Impacto: endpoint `/api/v1/traffic/points?bbox=...` puede fallar o devolver resultado incorrecto en Mongo real. En memoria funciona.
  - Cobertura: no hay test de repo Mongo ni de integración bbox Mongo.

- **P1-2 — Validación de URL insuficiente para SSRF (consistente con DGT, pero queda riesgo).**
  - Evidencia: `fetch_xml()` solo valida esquema http/https (`adapters/madrid_traffic.py:187-191`) y usa `follow_redirects=True` (`:196`). No hay allowlist de host, ni bloqueo de IPs privadas/loopback/link-local, ni restricción de host tras redirect.
  - Impacto: si alguien controla config/env/admin-trigger path futuro (hoy admin trigger exige enable+admin flags), podría apuntar a endpoints internos. Mismo patrón que adaptadores DGT existentes => no regresión, pero riesgo heredado.
  - Nota: no es explotable sin control de config; clasificado P1 por criterio de seguridad del adaptador.

### P2
- **P2-1 — Upsert Mongo no atómico/ineficiente (N+1 por registro).**
  - Evidencia: por punto hace `find_one` + `insert_one/update_one` (`repositories/mongo.py:543-563`, `upsert_traffic_points`). 4903 puntos => ~9800 operaciones por ingesta. Cámaras DGT usan `update_one(upsert=True)` en 1 operación (`mongo.py` cámaras).
  - Impacto: coste/latencia en M0, ventana de carrera (mitigada por unique index + catch DuplicateKeyError). No corrupción esperada.

- **P2-2 — Guardia de reducción relativa hardcodeada (70%), no configurable.**
  - Evidencia: `min_ratio_vs_previous=0.7` fijo en servicio (`services/madrid_traffic_ingestion.py:47,54,62`); config solo expone `MADRID_TRAFFIC_MIN_RECORDS`.
  - Impacto: no se puede ajustar política sin cambio de código.

- **P2-3 — `has_error` fuerza carga de hasta 5000 docs en memoria.**
  - Evidencia: `app.py:list_traffic_points` cuando `has_error` no es None hace `limit=5000, offset=0` y filtra en Python (`app.py:788-793`).
  - Impacto: aceptable para 4903 puntos, pero patrón no escala y duplica lógica de total/paginación; además no tiene cap de protección si el dataset crece.

- **P2-4 — Semántica de `SourceStatus.enabled=True` en servicio.**
  - Evidencia: servicio pone `enabled=True` en status OK/error (`services/madrid_traffic_ingestion.py:109,147`). El feature flag real es `MADRID_TRAFFIC_ENABLED`; el campo del status queda engañoso (consistente con DGT, pero confuso).

- **P2-5 — `occupancy/load/service_level` rangos aceptados son laxos respecto al dominio real.**
  - Evidencia: occupancy 0-100, load 0-200 (comentario “headroom”), serviceLevel 0-10 (`adapters/madrid_traffic.py:274-286`). Feed real observado: serviceLevel 0-3, carga 0-100.
  - Impacto: acepta valores anómalos sin marcar error; menor calidad de datos.

### P3
- **P3-1 — `feedTimestamp` ausente no bloquea ingesta.**
  - Evidencia: `_parse_feed_timestamp` devuelve None; se guarda tal cual. Podría ingerirse snapshot sin hora de feed.
- **P3-2 — Normalización de dirección limitada a patrón simple.** Puede perder formatos no estándar (bajo riesgo).
- **P3-3 — `raw` conserva coords originales y campos útiles (ok) pero no incluye `nivelServicio/intensidad/carga` etc.; es mínimo (decisión aceptable).**

## 3) Evidencia concreta (archivos/líneas)

- Adapter/CRS/fetch/parse: `apps/api/src/nomecontroles_api/adapters/madrid_traffic.py` (UTM: ~120-173; fetch/redirect/limits: ~187-218; parse/guards: ~219-340).
- Service/lock/retries/guards: `apps/api/src/nomecontroles_api/services/madrid_traffic_ingestion.py` (~63-176).
- Config defaults: `apps/api/src/nomecontroles_api/core/config.py` (~67-92) — `enabled=False`, `poll=0`, min_records=500, CRS=EPSG:25830.
- Modelo: `apps/api/src/nomecontroles_api/domain/models.py` (~193-236) `TrafficPoint`.
- Mongo repo/index/bbox/upsert: `apps/api/src/nomecontroles_api/repositories/mongo.py` (`MongoTrafficPointRepository`, índices + `$box`).
- API endpoints/bbox: `apps/api/src/nomecontroles_api/api/app.py` (~697-808) y wiring (`build_services` / loop disabled / admin trigger guard línea ~1169-1195).
- Tests: `apps/api/tests/test_madrid_traffic_adapter.py`, `test_madrid_traffic_ingestion.py`, `test_api_madrid_traffic.py`.

## 4) Problemas reproducibles

- **R1 (conceptual, reproducible por inspección):** llamar endpoint bbox con backend Mongo real usaría `$geoWithin+$box` sobre 2dsphere (ver P1-1). No reproducido contra Mongo real (prohibido), pero reproducible por código.
- **R2 (CRS):** conversión de muestra real da coordenadas plausibles (`40.401447,-3.754152`, `40.350145,-3.703315`) pero no prueba CRS oficial. Sin doc oficial, no se puede descartar desplazamiento ED50.
- **R3 (seguridad config):** `MadridTrafficAdapter.fetch_xml()` aceptará `https://` y seguirá redirects (código). No probado con red interna por restricción de alcance.

## 5) CRS: evidencia y grado de certeza

**Veredicto CRS: BLOQUEANTE (evidencia matemática OK / evidencia documental oficial insuficiente).**

Evidencia a favor de EPSG:25830:
- `st_x/st_y` en metros con rango UTM zona 30N (Este ~436k, Norte ~4.47M), zona 30N corresponde a Madrid (meridiano central -3, lon ~ -3.7).
- Conversión por fórmula UTM (GRS80/ETRS89, EPSG:25830) produce puntos dentro de distritos coherentes con la descripción (validado localmente en 3 muestras: Sepúlveda/Latina, Alcocer/Villaverde, Av. Andalucía).
- ETRS89 es el marco geodésico oficial en España (marco legal general); Madrid/IDE suele publicar en ETRS89.

Evidencia faltante / incertidumbre:
- No se pudo extraer el PDF oficial “Descripción y estructura de los datos” (URL de descarga devolvió HTML wrapper en este entorno; sin `pdftotext`/parser PDF disponible). No se obtuvo cita textual del Ayuntamiento confirmando “EPSG:25830/ETRS89 UTM 30N”.
- No se contrastó contra dataset oficial de “Ubicación de los puntos de medida” con campos lat/lon declarados para validar par por par.
- Riesgo residual: EPSG:23030 (ED50 UTM30N) usaría ellipsoide distinto y desplazaría puntos; el código actual lo rechazaría por diseño solo si se configura, pero **si la fuente es ED50 y se deja default 25830, el código convertiría igual de “bien” numéricamente** (la fórmula usa elipsoide GRS80; no detecta datum real).

**Grado de certeza:** medio técnico / bajo documental. Suficiente para sandbox, **no suficiente para afirmar corrección geográfica oficial**.

## 6) Cobertura real de tests y huecos

**Pasó:** suite completa `pytest tests -q` (EXIT:0).

**Cobertura real añadida:**
- Adapter: parse válido, `error=S`/nulos no->0, XML vacío/malformado/sin registros, coords inválidas, duplicado, min_records, conversión UTM conocida, CRS inválido/rango inválido, no-numéricos.
- Service: upsert + no borrado por ausencia, reintentos, guardia relativa (catálogo pequeño no sobrescribe), lock.
- API: listado vacío, bbox/filtros/paginación básica, get por id/404, bbox inválido.

**Huecos importantes:**
- Sin test Mongo real para `MongoTrafficPointRepository` (especialmente bbox `$geoWithin`/2dsphere, upsert/índices).
- Sin test de conversión contra coordenada de referencia oficial publicada por Ayuntamiento (solo muestra interna calculada por la misma fórmula).
- Sin test de redirect SSRF/host no permitido/host privado.
- Sin test de `has_error` + paginación + total combinado con bbox.
- Sin test de feedTimestamp ausente/formato inválido.
- Sin test de admin trigger para `madrid_traffic_intensity` (disabled => 403, enabled+admin => ejecuta).
- Sin test de endpoint con `bbox` semánticamente invertido ya cubierto (hay invalid bbox, pero no caso min>max explícito) y sin caso bbox fuera de Madrid.
- Sin test de comportamiento cuando `madrid_traffic_enabled=true` y `poll=0` (arranque sin loop) más allá de inspección.
- No se probó contra el XML real completo descargado en test automatizado (solo fixture pequeño).

## 7) Correcciones obligatorias antes de la ingesta

1. **CRS (bloqueante):** obtener confirmación documental oficial del CRS de `st_x/st_y` (o validación cruzada con dataset oficial de ubicación de PM que incluya lat/lon o CRS declarado). Si no es EPSG:25830, parametrizar/implementar CRS correcto y añadir test con coordenadas oficiales.
2. **BBox Mongo (bloqueante técnico):** cambiar consulta a forma compatible con 2dsphere (p.ej. `$geoWithin: {$geometry: {type:"Polygon", coordinates:[...]}}`) o usar índice 2d deliberado; añadir test de repositorio Mongo (o test de contrato de query) para bbox.
3. **Hardening URL (recomendado fuerte):** alinear con política de seguridad: allowlist de host esperado (`datos.madrid.es`) o al menos bloquear hosts privados/localhost/metadata y restringir redirects a mismo host/esquema. Documentar si se acepta riesgo heredado.
4. **Ajustar upsert Mongo** a operación atómica (`update_one` upsert con `$set`/`$setOnInsert` según convenga) para reducir 2x round trips.
5. **Hacer configurable** la ratio mínima relativa (o documentar constante) y considerar guardia por `feedTimestamp` no regresivo/anómalo.

## 8) Condiciones necesarias para autorizar la primera ingesta supervisada

- CRS confirmado documentalmente o por contraste oficial punto-a-punto (evidencia archivada en doc). Sin esto: **NO AUTORIZAR**.
- P1-1 bbox corregido y validado (test).
- Ingesta 1-shot manual en entorno aislado/staging con DB de prueba (no prod) o con autorización explícita de escritura, `MADRID_TRAFFIC_ENABLED=true` solo en proceso, poll=0, admin trigger controlado.
- Verificar post-ingesta: conteo esperado (~4903 ± variación real), 0 coords fuera de Madrid, distribución `error=S` razonable, `feedTimestamp` parseado, re-ejecución idempotente (sin duplicados, sin borrados).
- Confirmar en `/api/v1/status` y `/api/v1/traffic/points?bbox=...` (Mongo real) que bbox funciona.
- Mantener feature flag/polling desactivados en prod hasta validación.

## Conclusión

La base está bien encaminada y conservadora (EXIT:0, sin activación, sin borrado), pero **no está lista para ingesta supervisada** por dos bloqueantes: certeza documental de CRS insuficiente y bug probable de bbox en Mongo (`$box` + 2dsphere). Corregir/verificar eso primero.


---

## 9) Fase 4 — Remediación (2026-12-26)

### Estado
- Trabajo en worktree aislado. **Sin ingestas reales. Sin MongoDB Atlas. Sin activar fuente. Sin polling. Sin deploy/PR/merge.**
- Tests Madrid específicos tras remediación: `test_madrid_traffic_adapter.py`, `test_madrid_traffic_ingestion.py`, `test_api_madrid_traffic.py`, `test_madrid_traffic_repo_bbox.py` → **PASS (EXIT:0)**.
- Suite completa backend: **EXIT:0** (`pytest tests -q`, `PYTHONPATH=src`, `/tmp/pt_full.txt`).

### P0 CRS — BLOQUEANTE (no cerrado)

**Evidencia buscada (solo lectura):**
- Recurso “Descripción y estructura de los datos” (datos.madrid.es, 202087-1) enlaza PDF (`.../202087-1-trafico-intensidad.pdf`) pero la descarga devolvió HTML wrapper en este entorno (no PDF extraíble; sin `pdftotext`/parser disponible). No se obtuvo cita textual del CRS.
- El feed real expone `st_x/st_y` como metros proyectados (ej. 436004.103195086 / 4472588.47356732) y `fecha_hora` local; no declara CRS en XML.
- Evidencia técnica (no documental oficial): rango UTM zona 30N (Madrid). ETRS89 es marco geodésico oficial en España (RD 1071/2007, referencia general; no cita de campo del dataset). Conversión EPSG:25830 produce coordenadas coherentes con la descripción:
  - PM 3409 (`436004.103195086,4472588.47356732`, “SEPULVEDA N-S...”) → `40.401447,-3.754152` (Latina/Carabanchel).
  - PM 4839 (`440272.754652446,4466858.45465867`, “ALCOCER...”) → `40.350145,-3.703315` (Villaverde).
  - PM Av. Andalucía (`441140.435058559,4467279.91535251`) → `40.354004,-3.693137`.

**Incertidumbre residual (importante):** ED50/UTM30N (EPSG:23030) es plausible en datos históricos y usaría elipsoide distinto; dejar default 25830 sin confirmación puede desplazar puntos ~100 m de forma silenciosa (aun dentro de Madrid). No se confirmó documentalmente 25830 ni 23030.

**Acción tomada (seguridad):** se añadió guardia de configuración `MADRID_TRAFFIC_CRS_CONFIRMED` (default `false`). El servicio de ingesta **bloquea** con error si no está confirmado (`services/madrid_traffic_ingestion.py`). `MADRID_TRAFFIC_ENABLED=false` y `POLL_INTERVAL_SECONDS=0` se mantienen. **No se habilita transformación para producción/ingesta.**

**Qué falta para cerrar P0:** evidencia documental oficial del Ayuntamiento/geoportal para el dataset 202087 (o contraste punto-a-punto con dataset oficial de ubicación de PM que declare CRS/latlon para los mismos idelem). Si confirma 25830, solo fijar `MADRID_TRAFFIC_CRS_CONFIRMED=true` bajo autorización. Si confirma otro CRS (p.ej. 23030), implementar transformación/soporte y tests de regresión antes de ingesta.

### P1-1 BBox Mongo — CORREGIDO en código (pendiente validación Mongo real)

- **Fix:** consulta bbox cambiada a GeoJSON Polygon compatible con índice 2dsphere (`repositories/mongo.py:586-602`): `$geoWithin: {$geometry: {type:"Polygon", coordinates:[...]}}`.
- **Test añadido:** `tests/test_madrid_traffic_repo_bbox.py` (mock de colección) valida forma de query Polygon/cierre.
- **Tests memoria:** bbox ya cubierto en API test existente (memoria).
- **Limitación:** no se ejecutó contra MongoDB real (no disponible/permitido). No se declara completamente cerrado en Mongo real hasta prueba de integración.

### P1-2 SSRF/adaptador — MITIGADO

- **Fix:** `adapters/madrid_traffic.py` ahora exige **HTTPS**, allowlist explícita de host (`datos.madrid.es`), rechaza credenciales/puerto no 443, bloquea localhost/local/internal, `follow_redirects=False` con resolución manual de redirects (máx 3) y validación de cada destino, timeout/max_bytes conservados, errores sanitizados por el patrón existente.
- **Tests añadidos:** rechazo http/host no permitido/localhost, redirect a host no permitido, oversize por content-length.
- **Riesgo residual:** no se hace resolución DNS para bloquear IP privada detrás de nombre permitido (el host permitido mitiga); sin validación con Mongo/red real.

### P2 — Mejoras aplicadas

- `has_error` bajado a repositorio (memoria/mongo) y API ya no carga 5000 docs en memoria (`api/app.py`, `repositories/*`). 
- Ratio relativa configurable: `MADRID_TRAFFIC_MIN_RATIO_VS_PREVIOUS` (default 0.7) pasada al servicio (`core/config.py`, `services/madrid_traffic_ingestion.py`, `app.py`).
- Guardia CRS-confirmada añadida (bloquea ingesta por defecto). 
- Upsert Mongo sigue siendo N+1 (no cambiado) — mejora pendiente menor; seguro por unique index pero menos eficiente.

### P2/P3 pendientes (no bloqueantes de seguridad/CRS)

- Upsert Mongo N+1 → candidato a `bulk_write`/`update_one` atómico.
- `SourceStatus.enabled` semántica (consistente con DGT pero confusa).
- Rangos de `serviceLevel/load` laxos vs observado (0-3/0-100).
- `feedTimestamp` ausente no bloquea.
- Sin test de integración Mongo real.

### Pruebas nuevas y resultados

- Añadidos: `test_madrid_traffic_repo_bbox.py`; 3 tests SSRF/redirect/oversize en `test_madrid_traffic_adapter.py`; test `test_crs_not_confirmed_blocks_ingestion`.
- Pasan (targeted): **EXIT:0**.
- Regresión completa: **EXIT:0** (suite completa).

### Riesgos pendientes

- **CRS sin confirmación documental oficial** (bloqueante de ingesta).
- BBox no validado en Mongo real.
- Posible CRS ED50 no soportado/confirmado.
- Sin ingesta supervisada real ejecutada.

### Estado final de preparación para nueva revisión

**Listo para nueva revisión de código. NO listo para ingesta** mientras `MADRID_TRAFFIC_CRS_CONFIRMED` siga en default `false` y no exista evidencia documental oficial del CRS. Mantener fuente desactivada.
