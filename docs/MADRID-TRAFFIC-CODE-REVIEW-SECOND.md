# Madrid Traffic — Second Code Review (Fase 5, independiente)

- **Fecha:** 2026-12-26
- **Alcance:** auditoría read-only del código real en `/tmp/opencode/nc-madrid-traffic-phase2` (`feat/madrid-traffic-intensity-backend`). No se modificó código/tests/config/docs existentes. No ingestas. No Mongo Atlas. No GitHub/Render/Vercel.
- **Evidencia ejecutada:** `PYTHONPATH=src pytest tests -q` (apps/api) → **EXIT:0**. Inspección manual de código. Prueba local efímera MongoDB 7 (docker, `127.0.0.1:27099`, contenedor eliminado) para bbox; sin Atlas.

## 1) Veredicto global

**CRS CONFIRMADO (EPSG:25830). INGESTA NO DECLARADA AUTORIZADA EN ESTA FASE** (restricción: no cambiar código/config ni ejecutar ingestas). Bloqueantes técnicos de Fase 4 (bbox/SSRF) resueltos/mejorados; CRS cerrado por evidencia oficial cruzada. Guardas de seguridad siguen activas por defecto (`CRS_CONFIRMED=false`, `ENABLED=false`, `POLL=0`).

## 2) Veredicto específico del CRS

**CONFIRMADO (EPSG:25830 — ETRS89 / UTM zona 30N).** Bloqueo de ingesta sigue correctamente implementado (efectivo en servicio) mientras `MADRID_TRAFFIC_CRS_CONFIRMED=false`.

### Evidencia oficial (documental)
- **PDF oficial (usuario/localizado):** “Descripción del conjunto de datos de tráfico: Datos del tráfico en tiempo real”, versión octubre 2023. URL: https://datos.madrid.es/dataset/202087-0-trafico-intensidad/resource/202087-1-trafico-intensidad/download/202087-1-trafico-intensidad.pdf (dataset 202087-0). El usuario aporta del documento: “Los puntos de medida están georreferenciados en ETRS89. `st_x` y `st_y` son coordenadas UTM. Los puntos se identifican mediante `idelem`.” (Nota: el binario PDF no fue extraíble en este entorno por el wrapper HTML del portal; la afirmación documental se registra como evidencia aportada/localizada y se contrasta abajo con datos oficiales).
- **Catálogo oficial de ubicaciones (descargado y verificado):** “Tráfico. Ubicación de los puntos de medida del tráfico” (dataset 202468-0). Recurso CSV: https://datos.madrid.es/dataset/202468-0-intensidad-trafico/resource/202468-2-intensidad-trafico-csv (descarga real: `.../download/202468-2-intensidad-trafico-csv.csv`). Campos: `tipo_elem;distrito;id;cod_cent;nombre;utm_x;utm_y;longitud;latitud`. 5.024 filas. (Descargado 2026-12-26, 706.391 bytes, ISO-8859-1/CSV `;`).

### Contraste reproducible (datasets oficiales cruzados)
- Fuente A (tiempo real): `https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml` (snapshot 2026-12-26T09:55:02, 4.903 PM).
- Fuente B (ubicaciones): CSV 202468 anterior.
- Cruce por `idelem` (`id` en catálogo = `idelem` en XML): **4.854 puntos emparejados** con coords válidas.

**A) UTM XML (`st_x/st_y`) vs UTM catálogo (`utm_x/utm_y`):** misma referencia/casi idénticos.
- Diferencia |dx| media 0.135 m (max 67.33 m), |dy| media 0.150 m (max 44.72 m).
- Dentro de 1 m: 4.657/4.854. Dentro de 5 m: 4.794/4.854. Outliers pequeños (p.ej. idelem 3773 diff ~8.18 m) coherentes con ajuste/mantenimiento puntual del catálogo, no con cambio de CRS.

**B) Lat/lon oficiales del catálogo vs conversión de UTM catálogo:**
- **EPSG:25830 (ETRS89 / UTM zona 30N, elipsoide GRS80):** error distancia **0.000 m** para los 4.854 puntos (min/p50/p95/p99/max/mean = 0.000). Coincidencia exacta.
- **EPSG:23030 (ED50 / UTM zona 30N, elipsoide Hayford, sin transformación datum):** error medio **77.454 m** (min 77.144, p50 77.455, p95 77.652, p99 77.695, max 77.723). Descartado.

**C) Lat/lon oficiales del catálogo vs conversión de XML `st_x/st_y`:**
- **EPSG:25830:** mean 0.232 m, p50 0.000, p95 0.000, p99 6.285, max 69.723 (max por puntos con UTM actualizado en XML vs catálogo; no por CRS).
- **EPSG:23030:** mean 77.455 m, p50 77.453, max 118.753. Descartado.

### Muestras (reproducibles)
- idelem=3409 URB dist=10 `st_x=436004.103195086 st_y=4472588.47356732` cat_utm=(436004.103195086,4472588.473567324) cat_latlon=(40.40144726642207,-3.75415167127064) conv25830=(40.4014473,-3.7541517) err=0.0 m “SEPULVEDA N-S...”
- idelem=10055 URB dist=8 (Monasterio Silos/Fuencarral) err=0.0 m
- idelem=4093 URB dist=2 (Bolívar/Arganzuela) err=0.0 m
- idelem=4455 URB dist=7 (Ríos Rosas/Chamberí) err=0.0 m
- idelem=3773 URB dist=5 (Colombia, outlier UTM mantenimiento) err=8.18 m
- idelem=6004 URB dist=15 (Hnos García Noblejas) err=0.0 m
- idelem=6263 URB dist=16 (Hortaleza) err=0.0 m
- idelem=5209 URB dist=18 (Villa de Vallecas) err=0.0 m
- idelem=5732 URB dist=6 (Moncloa/Tetuán) err=0.0 m
- idelem=10958 URB dist=20 (San Blas) err=0.0 m
(Distribuidos por varios distritos; incluye ejes urbanos y periféricos.)

### Conclusión CRS
- **CONFIRMADO:** `st_x/st_y` del XML son las mismas coordenadas UTM ETRS89 que publica el catálogo oficial (por `idelem`), y esas UTM corresponden **exactamente** a lat/lon oficiales mediante **EPSG:25830 (ETRS89 / UTM zona 30N)**.
- **EPSG:23030 descartado** (error sistemático ~77.45 m).
- Huso 30N es además el único huso UTM que cubre Madrid; la evidencia numérica lo confirma.
- Incertidumbre residual: unos pocos puntos (≈1-3%) presentan diferencias UTM de metros entre snapshot XML y catálogo (mantenimiento), no un error de CRS. No produce desplazamiento sistemático. El PDF no se pudo parsear localmente, pero su afirmación (aportada) es consistente con la evidencia numérica oficial.

**Protección de ingesta (código, sin cambios):** sigue bloqueada por defecto (`MADRID_TRAFFIC_CRS_CONFIRMED=false`, `MADRID_TRAFFIC_ENABLED=false`, `POLL_INTERVAL_SECONDS=0`). El guard de servicio permanece activo.

## 3) Veredicto de la protección de ingesta

**Suficiente para bloquear ingreso de datos; no óptima en claridad de respuesta admin.**

- Bloquea: sí (antes de fetch/upsert).
- Bypass por `MADRID_TRAFFIC_ENABLED=true`: no (trigger requiere también admin_ingest_enabled; y service bloquea por CRS). 
- Bypass por polling: no (requiere enabled+poll>0 y aun así service bloquea).
- Bypass por trigger admin: no ingiere datos; retorna run error sanitizado.
- Error sensible: no (sanitizado).

Hallazgo: P2 (claridad) — considerar rechazo temprano 403 cuando `crs_confirmed` es false y se solicita ejecución manual (además del guard del servicio). No bloqueante para seguridad de datos.

## 4) Veredicto bbox Mongo

**Corrección válida en código; validada en Mongo local real (docker mongo:7) y en memoria. Riesgo residual: no Atlas/entorno productivo.**

- Índice: `2dsphere` en `geometry` (`repositories/mongo.py:535`).
- Query: GeoJSON Polygon cerrado con 5 puntos (`mongo.py:586-602`), formato compatible con 2dsphere.
- Validación local real (Mongo 7, efímero): insertó 3 puntos dentro/borde y 1 fuera; query devolvió `['edge','in1','in2']`, excluyó `out1`; count 3; filtro combinado `reliability` ok; paginación ok. Contenedor eliminado.
- Memory repo filtra bbox correctamente (`repositories/memory.py:416-426`).
- API pasa bbox parseado y `has_error` al repo (`api/app.py:777-788`).
- Límites/orden: `_parse_bbox` valida rango, numérico, min<=max (`api/app.py:725-739`).

Riesgo residual bajo: no probado en Atlas/versión gestionada real ni con índices existentes en despliegue; pero la forma de query es la correcta.

## 5) Veredicto SSRF

**Mitigación adecuada para fuente municipal fija; no perfecta ante DNS rebinding teórico.**

- HTTPS obligatorio, host allowlist `{"datos.madrid.es"}` (lower/strip dot), rechaza userinfo y puerto != 443/None, bloquea localhost/local/internal (`adapters/madrid_traffic.py:199-223`).
- Redirects no automáticos (`follow_redirects=False`) + resolución manual con `_validate_redirect_target` (urljoin + misma validación) máx 3 (`:229-256`).
- Timeout y max_bytes en stream (`:246-255`).
- Bypasses considerados: IP literal/IPv6 privada no casa con allowlist; credenciales en URL rechazadas; redirect a http/otro host/localhost rechazado por validación. 
- Residual (P2): no valida resolución DNS -> IP privada (mitigado por allowlist estricta de hostname). Sin protección específica TOCTOU DNS rebinding (bajo riesgo dado allowlist fija).

## 6) Hallazgos P0/P1/P2/P3

### P0
- **P0-1 (resuelto en evidencia, código sigue bloqueado por diseño):** CRS confirmado como EPSG:25830 (ETRS89/UTM30N) por cruce oficial catálogo 202468 (utm_x/utm_y/lat/lon) vs XML 202087 (st_x/st_y por idelem): coincidencia 25830 = 0.0 m (n=4854); 23030 = ~77.45 m. Ingesta sigue NO autorizada en esta fase por instrucción explícita y porque `MADRID_TRAFFIC_CRS_CONFIRMED=false` / fuente deshabilitada.

### P1
- Ninguno nuevo. P1-1 bbox corregido; P1-2 SSRF mitigado.

### P2
- **P2-1:** Admin trigger no rechaza explícitamente por `crs_confirmed=false` (devuelve run error sanitizado). Bloqueo efectivo, mensaje poco específico.
- **P2-2:** Upsert Mongo N+1 (`mongo.py:543-563`) — eficiencia M0; seguro por unique index.
- **P2-3:** `SourceStatus.enabled` hardcodeado `True` en servicio (`services/madrid_traffic_ingestion.py:131,169`) aunque fuente/confirmación deshabilitada; confuso.
- **P2-4:** `serviceLevel/load/occupancy` rangos laxos (`adapters/madrid_traffic.py:274-286`: serviceLevel 0-10, load 0-200). Acepta anómalos.
- **P2-5:** SSRF sin validación DNS->IP privada (mitigado por allowlist).

### P3
- **P3-1:** `source_enabled` atributo muerto en servicio (`madrid_traffic_ingestion.py:57`).
- **P3-2:** `feedTimestamp` ausente no bloquea.
- **P3-3:** Sin test de integración Mongo real en CI; validación bbox real hecha manualmente local.

## 7) Evidencias / referencias

- CRS gate: `core/config.py:95-96`, `services/madrid_traffic_ingestion.py:79-82`, `api/app.py:351-352,449-459,1207-1216`.
- BBox: `repositories/mongo.py:535,586-602`, `repositories/memory.py:416-426`, `api/app.py:725-739,777-788`.
- SSRF: `adapters/madrid_traffic.py:199-256`.
- Tests nuevos Fase 4: `tests/test_madrid_traffic_repo_bbox.py`, `tests/test_madrid_traffic_adapter.py` (SSRF), `tests/test_madrid_traffic_ingestion.py` (CRS gate).

## 8) Tests ejecutados y limitaciones

- Ejecutado: `pytest tests -q` completo → **EXIT:0**.
- Ejecutado: prueba Mongo local real (docker mongo:7) para bbox/paginación/filtro — PASS; contenedor eliminado.
- No ejecutado: Mongo Atlas, red real a datos.madrid.es para ingesta, tests contra PDF oficial CRS.
- Limitación: no se añadió código/tests (fase auditoría).

## 9) Condiciones concretas para autorizar la primera ingesta supervisada

1. **CRS confirmado (cumplido en evidencia):** EPSG:25830 (ETRS89/UTM30N) confirmado por cruce oficial 202468 vs 202087. Mantener evidencia en este informe.
2. **Código/config no cambiado en esta fase** (por restricción). Para una fase posterior autorizada: establecer `MADRID_TRAFFIC_CRS_CONFIRMED=true` bajo autorización explícita y mantener fuente deshabilitada hasta 1-shot.
3. Ejecutar 1-shot manual supervisado (autorización explícita) en entorno controlado; sin polling.
4. Verificar en Mongo real: bbox query funciona (2dsphere/polygon), conteo ~4903, 0 coords fuera de Madrid, `error=S` marcado unreliable, idempotencia en segunda ejecución.
5. Confirmar SSRF allowlist adecuada para el entorno (host fijo datos.madrid.es).
6. No activar polling ni exponer en prod sin pasar pasos 2-5.

**Conclusión:** CRS **confirmado** (EPSG:25830). La ingesta **no se declara autorizada en esta fase** (sin cambios de código/config, sin autorización de ejecución). Guardas siguen activas (`CRS_CONFIRMED=false`, `ENABLED=false`, `POLL=0`).
