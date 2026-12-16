# Nomecontroles API (Fase 3)

Backend FastAPI para ingesta y consulta de incidencias de tráfico (DGT DATEX2 v3.7).

## Requisitos

- Python 3.11+ (probado con Python 3.14)
- `uv` (recomendado) o `pip`

## Instalación

```bash
cd apps/api
uv venv --python python3 .venv
source .venv/bin/activate
uv pip install -e ".[dev]"
```

## Configuración

```bash
cp .env.example .env
```

Por defecto, si `MONGODB_URI` está vacío, la API usa un repositorio en memoria (útil para desarrollo local y tests).

## Ejecutar API (desarrollo)

```bash
cd apps/api
source .venv/bin/activate
uvicorn --factory nomecontroles_api.api.app:create_app --reload --port 8000
```

API: `http://localhost:8000`  
Health: `http://localhost:8000/health`  
Status: `http://localhost:8000/api/v1/status`  
Incidencias: `http://localhost:8000/api/v1/incidents`

## Ingesta DGT (manual + automática opt-in)

> La API es **manual-only por defecto**: los tres schedulers están desactivados (`DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0`, `DGT_CAMERAS_POLL_INTERVAL_SECONDS=0`, `DGT_RADARS_POLL_INTERVAL_SECONDS=0`) y el arranque normal **no** ejecuta ninguna ingesta automática. La vía habitual es el trigger manual autenticado (`POST /api/v1/admin/ingest/{source_key}`, panel `/ingestas` o `curl` con sesión de administrador).
>
> El polling automático es **opt-in explícito por fuente**: configura un intervalo positivo y esa fuente ingerirá al arrancar y después en cada intervalo.
> - Incidencias: desactivado por defecto (`0`); ejemplo opt-in `90`.
> - Cámaras: desactivado por defecto (`0`); ejemplo opt-in `3600`, acorde a la cadencia horaria del feed.
> - Controles publicados: desactivado por defecto (`0`); ejemplo opt-in `86400`, acorde a un catálogo de cambio lento.
>
> Los ciclos son tareas `asyncio` independientes (sin solapamiento por fuente gracias a un lock; los errores recuperan el ciclo, nunca lo detienen). Al apagar, los bucles se cancelan y esperan **antes** de cerrar MongoDB. Cada ciclo actualiza `/api/v1/status`.
>
> Activar un bucle: pon su intervalo a un valor positivo (mínimo efectivo 10 s). Para volver a manual-only, ponlo a `0` (ej. `DGT_CAMERAS_POLL_INTERVAL_SECONDS=0`).
>
> **Un solo worker:** ejecuta uvicorn con un único worker (por defecto). Con `--workers > 1` cada worker lanzaría sus propios bucles y duplicaría las peticiones a DGT. Para multi-worker, mantén el polling desactivado en la API (`..._INTERVAL_SECONDS=0`) y usa un único `ingest --loop` externo.

Ejecución única (manual):

```bash
cd apps/api
source .venv/bin/activate
python -m nomecontroles_api.ingest --once
```

Ejecución única de cámaras (catálogo independiente):

```bash
python -m nomecontroles_api.ingest --once --cameras
```

La ingesta de cámaras es independiente de la de incidencias (misma política conservadora). Las URLs de imagen del feed se exponen como metadato `imageUrl` y el frontend las carga por hotlink directo desde DGT: **nada se descarga, almacena, cachea ni proxya en backend**. La frescura del catálogo usa un umbral acorde a su cadencia horaria (`DGT_CAMERAS_STALE_AFTER_SECONDS`, `7200` por defecto = 2 h, configurable por entorno): antigüedad de observación, no disponibilidad operativa.

Bucle periódico externo (alternativa al polling en proceso, ejemplo 90 s; mínimo 10 s por seguridad):

```bash
python -m nomecontroles_api.ingest --loop --interval 90
```

No ejecutes `ingest --loop` a la vez que un polling de la API activado por opt-in sobre la misma base: son procesos distintos (el lock anti-solapamiento es por proceso). Con los defaults (`0/0/0`) no hay conflicto posible.

### Política de integridad (conservadora)

- El feed DATEX2 es un snapshot XML sin contador/checksum de completitud verificable.
- **No se marcan incidencias como resueltas por ausencia** en una ingesta, porque una publicación parcial bien formada no se puede distinguir de una publicación completa solo con el payload.
- Solo se hace upsert de incidencias observadas en la ingesta.
- La frescura de cada incidencia se calcula por `observedAt` (última vez vista en feed): si deja de verse, pasa a `stale`/obsoleta, pero no se cierra automáticamente.
- Una ingesta fallida/parcial/sospechosa no borra ni cierra datos existentes.

## Tests

```bash
cd apps/api
source .venv/bin/activate
pytest -v
```

Los tests usan fixtures XML locales y repositorio en memoria: no dependen de DGT ni de MongoDB Atlas.

## Conectar MongoDB Atlas M0 (persistencia real)

Guía completa paso a paso: [docs/MONGODB-ATLAS.md](../docs/MONGODB-ATLAS.md) (crear clúster M0 gratuito en región EU, usuario, IP allowlist sin `0.0.0.0/0` permanente, URI en `.env` local, verificación con `--check-db`).

```env
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
MONGODB_DATABASE=nomecontroles
```

(`MONGODB_DB` se acepta como alternativa histórica.)

Comportamiento:
- Con `MONGODB_URI`: la API usa MongoDB; si no es accesible, **falla al arrancar** (nunca cae silenciosamente a memoria). Con `APP_ENV=production` sin URI, tampoco arranca.
- Sin `MONGODB_URI`: repositorio en memoria (desarrollo/tests; los datos se pierden al reiniciar).
- El cliente MongoDB se comparte durante la vida del proceso y se cierra al apagar.
- Índices (únicos + `2dsphere`) se crean al iniciar.

**Notas M0:** sin blobs/imágenes, sin históricos ilimitados, índices mínimos, paginación obligatoria.

## Notas legales / datos

- Fuente técnica: DGT DATEX2 v3.7 (NAP). Cobertura: red estatal (excluye Cataluña y País Vasco).
- NAP declara licencia CC-BY / "Licence and Free of charge", pero la condición de uso enlaza al aviso legal de DGT. **No se declara autorización comercial confirmada**.
- Esta implementación es técnica/de desarrollo. No publicar ni desplegar datos reales como producto hasta validar reutilización/atribución.
