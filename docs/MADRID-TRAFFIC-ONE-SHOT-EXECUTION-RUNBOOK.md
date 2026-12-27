# Madrid Traffic — Runbook de ingesta supervisada única

**Alcance:** ejecutar **exactamente una** ingesta de `madrid_traffic_intensity`
en producción, con activación temporal de flags, login admin interactivo,
confirmación literal del propietario y restauración obligatoria final.

> Este documento **no autoriza** la operación. La activación de flags, el
> login y el POST requieren autorización explícita separada del propietario.

## 1. Precondiciones

- Código mergeado y **desplegado** en Render (`nomecontroles-api`): el deploy
  LIVE debe contener el commit esperado por el ejecutor
  (`5b47b8ae4f774a54ecfb678c174239a8ce85be21`, merge de PR #59, que permite el
  redirect `datos.madrid.es` → `informo.madrid.es`). Si el deploy muestra un
  commit anterior, el ejecutor aborta en preflight: hay que desplegar primero
  (con autorización) y reintentar.
- `/health` 200, `/api/v1/status` con DGT/MC30 operativas,
  `/api/v1/traffic/points?limit=1` con total esperado (0 antes de la primera
  ingesta).
- Las cuatro flags en su valor seguro original:
  `MADRID_TRAFFIC_ENABLED=false`, `MADRID_TRAFFIC_CRS_CONFIRMED=false`,
  `MADRID_TRAFFIC_POLL_INTERVAL_SECONDS=0`, `ADMIN_INGEST_ENABLED=false`.
- Loop de Madrid desactivado en logs (`ingestion.loop.disabled
  source=madrid_traffic_intensity`).
- Contraseña admin disponible en un gestor seguro local (nunca en el chat).
- Token de Render CLI presente en `~/.render/cli.yaml` en el Mac del
  propietario (el ejecutor lo lee de ahí, en memoria; sin token aborta y pide
  intervención manual en Dashboard).

## 2. Requisitos locales

- Terminal interactiva real (TTY). Sin TTY, el ejecutor sale con error sin
  tocar nada.
- Python 3 (solo biblioteca estándar: `getpass`, `urllib`, `http.cookiejar`).
  No requiere el venv del proyecto ni dependencias externas.
- Fichero: `scripts/madrid_traffic_oneshot_execute.py` (herramienta local del
  propietario; **no** forma parte de la imagen/API desplegada).
- Tests mock: `apps/api/tests/test_madrid_traffic_oneshot_executor.py`
  (sin red; verifican que nunca hay dos POST).

Seguridad del ejecutor:

- Contraseña solo vía `getpass` (sin eco), solo en memoria; nunca en disco,
  argv ni historial. La referencia se borra tras el login.
- Sesión HTTP en memoria (cookiejar): sin ficheros de cookie persistentes.
- Sin redirects automáticos (cualquier 3xx es error), timeouts explícitos
  (login 30s, ingesta 300s, Render 30s, health 15s).
- Errores sanitizados: solo código/mensaje HTTP acotados; nunca cuerpos con
  credenciales, cookies ni tokens.

## 3. Procedimiento de ejecución

```bash
python3 scripts/madrid_traffic_oneshot_execute.py
```

El ejecutor realiza, en orden y sin saltos:

1. **TTY obligatoria.** Sin terminal interactiva: aborta (código 2).
2. **Preflight:** `/health` 200; traffic total esperado; DGT/MC30 `ok`;
   flags actuales legibles y seguras; deploy LIVE con el commit esperado
   exacto. Si algo no coincide → aborta **sin activar nada**.
3. **Activación temporal (A1):** pone en Render
   `MADRID_TRAFFIC_ENABLED=true`, `MADRID_TRAFFIC_CRS_CONFIRMED=true`,
   `MADRID_TRAFFIC_POLL_INTERVAL_SECONDS=0`, `ADMIN_INGEST_ENABLED=true`
   (conserva los originales solo en memoria), dispara un redeploy del
   **mismo commit** para aplicar env vars y espera LIVE **del deployment
   exacto devuelto por Render** (ID exacto). Tras quedar LIVE, verifica
   que el commit del deployment activado sea exactamente el esperado; si el
   commit falta, está malformado o difiere → aborta, **no hace login ni
   POST** y ejecuta restauración segura.
   > El ejecutor **no despliega código nuevo**: solo reinicia el commit ya
   > desplegado para aplicar variables. Tampoco sustituye la autorización
   > para cambiar flags: esa autorización es previa y explícita.
4. **Login (A2):** pide `Admin username:` y `Admin password (hidden):`
   (oculta) solo en este momento. Hace `POST /api/v1/admin/login` y verifica
   `GET /api/v1/admin/me` (200). 401 (credenciales/sesión), 429 (rate limit:
   esperar ~5 min) o 503 (admin no configurado) → aborta a restauración.
5. **Confirmación explícita:** pide literalmente
   `Escribe INGESTAR MADRID para ejecutar exactamente una ingesta:`.
   Solo si el texto coincide exactamente se continúa. Otro texto (o Enter
   vacío) → cero POST y restauración inmediata.
6. **Ingesta única (A3):** un solo
   `POST /api/v1/admin/ingest/madrid_traffic_intensity`, sin reintentos.
7. **Restauración (A4):** restaura los valores originales seguros, redeploy,
   espera LIVE **del deployment exacto**, verifica que el commit de
   restauración sea el esperado, relee/verifica las 4 flags efectivas y
   verifica `/health`. Solo se declara correcta si todo eso coincide.
   Se ejecuta también tras error o interrupción (Ctrl-C).

## 4. Interpretación de resultados

- **Éxito:** la respuesta del POST debe ser JSON objeto con `data` objeto,
  `data.status == "ok"`, `data.sourceKey == "madrid_traffic_intensity"` y
  `data.recordsProcessed` entero >= 0 (no `bool`). No basta HTTP 200: una
  respuesta 200 incompleta/malformada o con campos inconsistentes se trata
  como error, no provoca segundo POST y se restaura.
- **Error explícito:** HTTP 200 con `run.status=error`, o 401/403/404/409/429,
  o timeout de login. El ejecutor lo reporta sanitizado, **no repite el POST**
  y restaura flags. Comprobar qué ocurrió en logs/estado antes de decidir.
- **Timeout ambiguo en el POST:** el ejecutor lo trata como
  `AmbiguousIngest`, **nunca repite el POST**, restaura flags y pide consultar
  estado (`/api/v1/status`, conteos, runs) antes de concluir. Un timeout de
  red no prueba que la ingesta no se ejecutara en servidor.
- Verificaciones posteriores recomendadas (solo lectura):
  `GET /api/v1/status` (fuente Madrid `ok`, `lastRecordCount` ~4900),
  `GET /api/v1/traffic/points?limit=5` (coords en Madrid),
  `error=S` → `reliability=unreliable` (nunca como tráfico válido),
  campos ausentes en `null` (nunca 0 artificial), sin duplicados por
  `madrid_pm:{idelem}`; DGT 1983 cámaras y MC30 13 intactas.

## 5. Restauración de flags

Valores seguros finales (defecto del ejecutor patentado en el código):
`MADRID_TRAFFIC_ENABLED=false`, `MADRID_TRAFFIC_CRS_CONFIRMED=false`,
`MADRID_TRAFFIC_POLL_INTERVAL_SECONDS=0`, `ADMIN_INGEST_ENABLED=false`
(o los originales seguros leídos en preflight). Tras restaurar: redeploy
único, LIVE, log `ingestion.loop.disabled source=madrid_traffic_intensity`,
sin polling automático. Los datos importados (si los hubo) permanecen.

## 6. Recuperación manual (si la restauración automática falla)

El ejecutor imprime las instrucciones y la lista de valores seguros. Manual:

1. Render Dashboard → servicio `nomecontroles-api` → Environment.
2. Poner las cuatro variables a `false / false / 0 / false`.
3. Save Changes → Deploy (mismo commit) → esperar LIVE.
4. Verificar `/health` 200 y en logs
   `ingestion.loop.disabled source=madrid_traffic_intensity`.
5. No reintentar la ingesta hasta diagnosticar el fallo con evidencia
   (logs/status/conteos), nunca a ciegas.

Si el proceso muere abruptamente (cierre de terminal), hacer esta misma
restauración manual de inmediato: las flags temporales **no deben quedar
activas**.

## 7. Evidencias a conservar (sin secretos)

- Deploy IDs (temporal y restauración) y commit desplegado.
- Salida del ejecutor sin secretos (`Preflight OK`, `LOGIN_OK`/`Sesión…`,
  resultado `run.id/status/recordsProcessed`, `Restauración OK`).
- `GET /api/v1/status` y conteos antes/después (traffic total, muestra de
  puntos, DGT/MC30 sin cambios).
- Líneas de log con timestamps (sin credenciales): loop desactivado,
  `ingestion.start/success/error` de la fuente.

Nunca conservar: contraseñas, cookies, hashes, tokens ni URI de MongoDB.

## 8. Límites conocidos

- El chequeo de commit es **exacto** contra la constante del ejecutor: si
  `master` avanza y se despliega otro commit, hay que actualizar la constante
  tras revisión (falla cerrada a propósito).
- El timeout del POST de ingesta en el ejecutor es 300s; el del feed en
  servidor está acotado a 5–120s (default 60s) con 3 reintentos del servicio.
- Sin token de Render en el Mac, el ejecutor aborta antes de activar
  y deriva a Dashboard (no hay camino inseguro alternativo).
