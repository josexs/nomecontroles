# DGT mountain camera coverage (Navacerrada / Cotos / accesos)

> Estado: **inventario documental (READ-ONLY)**. No implica cobertura visual confirmada, no implica monitorización activa y no cambia la allowlist de zonas.

## Objetivo

Dejar evidencia verificable del catálogo público DGT para decidir qué cámaras pueden pertenecer a zonas de montaña de Nomecontroles (Navacerrada, Cotos, Valdesquí y accesos).

## Fuente

- Catálogo público DGT DATEX2 v3.7 (DevicePublication, cámaras): `https://nap.dgt.es/datex2/v3/dgt/DevicePublication/camaras_datex2_v37.xml` (URL por defecto en `apps/api/src/nomecontroles_api/core/config.py`, `DGT_CAMERAS_URL`).
- Contrato de parseo verificado en código: `apps/api/src/nomecontroles_api/adapters/dgt_cameras.py` (campos usados: `id`, road, destination, km, provincia, lat/lon, dirección, `fse:deviceUrl`/`lastUpdateOfDeviceInformation`).
- Fecha/hora de consulta del catálogo (verificable por la ejecución local de análisis): **2026-12-23 00:19 (hora local de la máquina de análisis)**. La publicación del feed puede cambiar con el tiempo.

## Método

- Se descargó el XML público del catálogo para análisis local (metadatos). **No se descargaron imágenes, no se ejecutaron ingestas y no se modificó la base de datos.**
- Se extrajeron cámaras (`typeOfDevice=camera`) y se filtraron por: IDs objetivo (8 actuales + 5 excluidas), carreteras relevantes (`M-601`, `M-607`, `CL-601`, `SG-615`, `M-604`, `M-614`, `M-966`), bbox geográfica de montaña y palabras clave de nombre/carretera.
- Distancias aproximadas: Haversine (km) desde la coordenada del catálogo a puntos de referencia aproximados:
  - Puerto de Navacerrada: `40.7883, -4.0033`
  - Puerto de Cotos: `40.8236, -3.9617`
  - Valdesquí (referencia aproximada): `40.8040, -4.0200`

## Datos del catálogo (verificados)

Campos observados por cámara: `sourceId` (`device@id`), carretera (`roadName`), PK (`kilometerPoint`), provincia, destino (`roadDestination`), dirección (`tpegDirectionRoad`/`tpegDirection`), latitud/longitud, presencia de URL de imagen (`fse:deviceUrl`, solo metadato; host DGT esperado por código).

### 8 IDs actuales (allowlist en `apps/web/src/lib/camera-zones.ts`)

| sourceId | Nombre normalizado (código) | Carretera | PK | Provincia | Lat | Lon | Destino | Dirección | URL imagen (metadato) | Dist. Navacerrada | Dist. Cotos | Dist. Valdesquí | Zona actual |
|---:|---|---|---:|---|---:|---:|---|---|---|---:|---:|---:|---|
| 163996 | CL-601 · MADRID | CL-601 | 24.0 | SEGOVIA | 40.78869 | -4.003786 | MADRID | positive | presente (`https://etraffic.dgt.es/...`) | 0.06 km | 5.26 km | 2.18 km | navacerrada-puerto, navacerrada-cotos |
| 161042 | SG-615 · MADRID | SG-615 | 6.7 | SEGOVIA | 40.82318 | -3.9626446 | MADRID | negative | presente | 5.17 km | 0.09 km | 5.28 km | cotos-puerto, navacerrada-cotos |
| 161041 | M-601 · MADRID | M-601 | 18.5 | MADRID | 40.775845 | -4.00574 | MADRID | negative | presente | 1.40 km | 6.48 km | 3.35 km | navacerrada-puerto, navacerrada-cotos |
| 161040 | M-601 · MADRID | M-601 | 15.6 | MADRID | 40.754883 | -4.020946 | MADRID | negative | presente | 4.00 km | 9.12 km | 5.46 km | navacerrada-accesos, navacerrada-cotos |
| 168411 | M-601 · NAVACERRADA | M-601 | 12.7 | MADRID | 40.736515 | -4.0221543 | NAVACERRADA | positive | presente | 5.97 km | 10.94 km | 7.51 km | navacerrada-accesos, navacerrada-cotos |
| 163994 | M-601 · MADRID | M-601 | 12.5 | MADRID | 40.734272 | -4.021549 | MADRID | positive | presente | 6.20 km | 11.14 km | 7.75 km | navacerrada-accesos, navacerrada-cotos |
| 169708 | M-614 · (sin destino) | M-614 | 0.68 | MADRID | 40.733288 | -4.0240026 | — | positive | presente | 6.36 km | 11.33 km | 7.87 km | navacerrada-accesos, navacerrada-cotos |
| 169709 | M-614 · (sin destino) | M-614 | 1.25 | MADRID | 40.7315 | -4.03265 | — | positive | presente | 6.78 km | 11.86 km | 8.13 km | navacerrada-accesos, navacerrada-cotos |

### IDs excluidos y clasificados fuera de los puertos (revisados)

| sourceId | Nombre normalizado (código) | Carretera | PK | Provincia | Lat | Lon | Destino | Dirección | URL imagen (metadato) | Dist. Navacerrada | Dist. Cotos | Dist. Valdesquí | Estado en allowlist |
|---:|---|---|---:|---|---:|---:|---|---|---|---:|---:|---:|---|
| 163995 | CL-601 · MADRID | CL-601 | 10.8 | SEGOVIA | 40.873413 | -4.021394 | MADRID | positive | presente | 9.59 km | 7.48 km | 7.72 km | `accesos-segovia-cl601` (acceso segoviano; no puerto; fuera de `navacerrada-cotos`) |
| 169710 | M-966 · (sin destino) | M-966 | 0.0 | MADRID | 40.7389 | -4.067 | — | negative | presente | 7.68 km | 12.93 km | 8.25 km | excluida |
| 1016 | M-607 · NAVACERRADA | M-607 | 50.4 | MADRID | 40.704487 | -3.946767 | NAVACERRADA | positive | presente | 10.47 km | 13.30 km | 12.67 km | excluida |
| 1014 | M-607 · (sin destino) | M-607 | 48.9 | MADRID | 40.69939 | -3.931462 | — | both | presente | 11.59 km | 14.04 km | 13.82 km | excluida |
| 169711 | M-614 · (sin destino) | M-614 | 10.95 | MADRID | 40.661713 | -4.0924125 | — | negative | presente | 15.95 km | 21.10 km | 16.96 km | excluida |

## Cálculos derivados (interpretación geométrica)

- Las distancias son aproximadas (Haversine, punto a punto) y sirven para priorizar revisión; **no** demuestran campo de visión ni representatividad.
- **Navacerrada puerto:** 163996 (0.06 km) y 161041 (1.40 km) son las cámaras del catálogo más próximas al punto de referencia del puerto.
- **Cotos puerto:** 161042 (0.09 km) es la cámara más próxima y la única en SG-615 en el catálogo consultado.
- **Valdesquí:** no se encontró cámara dedicada con nombre/ubicación “Valdesquí”; las más cercanas por coordenadas son 163996 (2.18 km), 161041 (3.35 km) y 161042 (5.28 km). No se afirma cobertura visual de Valdesquí.
- **Accesos vertiente segoviana (candidato):** 163995 (CL-601 km 10.8, Segovia) está en el eje CL-601 al norte del entorno Cotos/Navacerrada; es candidato de “acceso segoviano”, no de puerto.
- **M-604:** no se encontraron cámaras `M-604` en el catálogo consultado.

## Hallazgos de cobertura del catálogo (metadatos)

- M-601: solo aparecen 161040, 161041, 163994, 168411.
- SG-615: solo aparece 161042.
- CL-601: solo aparecen 163995, 163996.
- M-604: 0 cámaras.
- M-607 tiene cámaras, pero las más cercanas al área de puerto son 1016 (10.47 km a Navacerrada) y 1014 (11.59 km); el resto están mucho más al sur (hacia Madrid).

## Interpretaciones (no hechos)

- 163995 puede ser útil como acceso segoviano, pero no debe presentarse como cámara de puerto ni como evidencia de condiciones en Navacerrada/Cotos.
- 1016/1014/169711/169710 están más alejadas o en ejes menos representativos del puerto; mantenerlas fuera de zonas de puerto parece coherente, salvo decisión explícita de “acceso lejano”.
- No hay evidencia en catálogo para una zona “Valdesquí” con cámara dedicada.

## Limitaciones

- Coordenadas y distancia **no** equivalen a campo de visión, orientación ni encuadre de la calzada.
- El catálogo no proporciona timestamp de captura de imagen confirmado; `lastUpdateAt` es metadato de dispositivo/catálogo, no hora de captura.
- La URL de imagen es solo metadato (presencia/host esperado); no se comprobó carga ni disponibilidad real.
- La representatividad meteorológica (nieve/hielo/visibilidad) no puede inferirse solo por pertenencia geográfica.
- Este documento no activa D2/D3a ni modifica la allowlist de `camera-zones.ts`.

De los cinco IDs revisados, cuatro permanecen excluidos y `163995` está clasificado en `accesos-segovia-cl601`, como acceso segoviano independiente y fuera de `navacerrada-cotos`.

## Cierre Fase C (PR #49 / #50) — auditoría post-merge

> Cierre documental. No implica activación D2/D3a, no implica cobertura visual confirmada y no modifica código/configuración.

### Alcance
- PR #49 mergeada en `master`: `41a5aeaf34dd20c0775118110a9eaa2de9dc86fb` (zonas/semántica D2).
- PR #50 mergeada en `master`: `183fe777405eb5d7cd732c144872107bc8ba6be4` (contexto de cobertura/confianza en `/camaras`, Fase C).
- Auditoría post-merge de Fase C (READ-ONLY) sobre `/camaras`.

### Metodología
- Inspección de `origin/master` + revisión SSR/DOM de rutas de `/camaras` (home, zonas puerto/accesos madrileños/acceso segoviano/cotos/paraguas, mosaico, favoritos, ficha con `camara=`).
- Entorno de auditoría: worktree preexistente `/tmp/opencode/nc-cam-zones-c`, commit `f7e22a5`, con contenido web equivalente al merge de PR #50. No se afirma que los tests se ejecutaran directamente sobre el checkout de `origin/master`.
- API: se utilizó la API pública alojada en Render exclusivamente para metadatos SSR. No hubo acceso al panel ni modificación de servicios de Render.
- **Limitación:** no se realizaron capturas visuales en navegador real ni screenshots para evitar hotlink/cargas de imágenes DGT (`etraffic.dgt.es`). No se hicieron peticiones a imágenes DGT.
- Validación automatizada: tests frontend, typecheck y lint.

### Matriz de resultados (resumen)
| Área | Resultado | Evidencia |
|---|---|---|
| 5 zonas presentes; IDs/miembros coherentes (2/1/5/1/8) | PASS | SSR/DOM + tests |
| Sin zona Valdesquí seleccionable; nota informativa (sin proximidad) | PASS | SSR/DOM + tests |
| Contexto por zona (tipo, nº cámaras, POV no verificado, captura DGT no confirmada, D2 sin datos/comprobaciones activas) | PASS | SSR/DOM |
| 163995 = acceso segoviano CL-601, no puerto; nota en ficha | PASS | SSR/DOM + tests |
| D2: distingue ausencia de datos vs disponibilidad monitorizada; no afirma captura reciente | PASS | SSR/DOM + tests |
| Sin afirmaciones de captura reciente/meteorología/condiciones confirmadas | PASS | SSR/DOM |
| URLs preservan `zona`, `status`, `favoritas`, `camara`, `vista` | PASS | SSR/DOM + tests |

### Tests ejecutados
- `npm run test` (apps/web): **34 archivos / 334 tests PASS**.
- `npm run typecheck`: **PASS**.
- `npm run lint`: **PASS** (warnings preexistentes no relacionados).

### Conclusión
- **Resultado: PASS WITH NITS.** Sin defectos funcionales detectados.
- Observaciones LOW (no defectos; no bloquean merge/cierre):
  1. **Validación visual real pendiente** (limitación deliberada de la auditoría: sin screenshots/navegador para evitar hotlink DGT).
  2. **Nota de 163995 no visible en vista mosaico** (solo en ficha/detalle grid); no engañosa porque la zona ya se etiqueta como acceso segoviano CL-601.

### Nota de estado (trazabilidad)
- PR #49 movió `163995` de “excluida” a zona explícita `accesos-segovia-cl601` (acceso segoviano, no puerto, fuera de `navacerrada-cotos`). La tabla de IDs se actualiza arriba para reflejar este estado real.

