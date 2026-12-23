# Nomecontroles

**Centro de control del tráfico en España.**

Nomecontroles es un proyecto independiente que busca ofrecer una forma clara y rápida de consultar la situación del tráfico en España: incidencias, cámaras, radares publicados oficialmente y contexto de rutas, en una interfaz mobile-first con experiencia de escritorio completa.

La visión del producto combina un panel móvil ágil con un centro de control de escritorio. **Nome AI** es el asistente previsto para consultar la información disponible en la plataforma con contexto de fuente y actualización.

> **Estado del proyecto:** Fase 1 — base frontend (fundación visual y técnica). Fase 3 — backend de incidencias (FastAPI + adaptador DGT DATEX2 v3.7) implementado en desarrollo local y probado con tests/fixtures; **sin despliegue** y **sin publicación de datos reales como producto** hasta validar reutilización/atribución. El frontend sigue usando fixtures sintéticos por defecto.

## Principios de producto

- Mobile-first, con experiencia de escritorio de primer nivel.
- Útil de un vistazo; detallado cuando se necesita.
- Atribución de fuente y fecha de actualización visibles.
- Distinguir información oficial verificada de avisos comunitarios.
- Nunca presentar datos antiguos o no disponibles como si fueran en vivo.
- Privacidad y seguridad por defecto.
- Coste operativo proporcional al producto: **coste cero por defecto**.

## Experiencia prevista

- **Dashboard:** resumen del estado de la red, incidencias relevantes y accesos rápidos.
- **Mapa:** mapa interactivo con capas seleccionables.
- **Cámaras:** catálogo de cámaras públicas disponibles y mosaico.
- **Rutas:** contexto de tráfico para un trayecto.
- **Nome AI:** asistente sobre datos validados de la plataforma, con fuente y frescura.

## Lo incluido en este repositorio

- `apps/web/` — Frontend Next.js + React + TypeScript (App Router).
- `apps/api/` — Backend FastAPI (incidencias DGT DATEX2 v3.7), con repositorio en memoria y soporte MongoDB compatible (Atlas M0).

Rutas implementadas:

- `/` — Dashboard.
- `/mapa` — Mapa interactivo (MapLibre GL JS, integración técnica preparada).
- `/camaras` — Catálogo de cámaras con búsqueda y filtros.
- `/rutas` — Consulta de rutas (interfaz preparada para backend).
- `/nome-ai` — Interfaz conversacional (sin IA conectada).

### Stack frontend

- Next.js (App Router)
- React
- TypeScript
- Tailwind CSS
- Lucide React
- MapLibre GL JS

### Backend (Fase 3 — incidencias, local)

- Python + FastAPI
- MongoDB Atlas M0 como persistencia real (ver docs/MONGODB-ATLAS.md); sin URI configurada usa repo en memoria por defecto (desarrollo/tests)
- Adaptador DGT DATEX2 v3.7 (incidencias)
- Ingesta local one-shot/periódica implementada y probada con fixtures/XML controlado (sin ingesta real en CI)

Ubicación: `apps/api/` (ver `apps/api/README.md`).

### Requisitos

- Node.js 22+ (probado con Node 22).
- npm, pnpm, yarn o bun (probado con npm/pnpm).

### Desarrollo local

```bash
cd apps/web
npm install
npm run dev
```

La aplicación quedará disponible en `http://localhost:3100`.

### Comandos

Frontend (`apps/web/`):

```bash
npm run dev        # servidor de desarrollo (puerto 3100)
npm run build      # build de producción
npm run start      # sirve el build de producción (puerto 3100)
npm run lint       # lint (ESLint + Next.js)
npm run typecheck  # comprobación TypeScript (sin emitir)
```

Backend (`apps/api/`):

```bash
cp .env.example .env
uv venv --python python3 .venv && source .venv/bin/activate
uv pip install -e ".[dev]"
uvicorn --factory nomecontroles_api.api.app:create_app --reload --port 8000
python -m nomecontroles_api.ingest --once
pytest -v
```

## Estructura

```text
apps/web/
├── src/
│   ├── app/                 # App Router: rutas, layouts, metadata, sitemap, robots
│   ├── components/
│   │   ├── layout/          # shell, cabecera, búsqueda global
│   │   ├── navigation/      # navegación lateral e inferior
│   │   └── ui/              # componentes UI reutilizables
│   ├── features/            # vistas por dominio (dashboard, map, cameras, routes, nome-ai)
│   ├── data/                # fixtures sintéticos de demostración
│   ├── lib/                 # utilidades y configuración del sitio
│   └── types/               # tipos de dominio
├── public/                  # assets estáticos
└── package.json
```

## Validación local y CI

Antes de publicar/actualizar una PR, ejecutar localmente las comprobaciones aplicables:

**Web (`apps/web/`)**
- `npm run test`
- `npm run typecheck`
- `npm run lint`
- `npm run build`

**API (`apps/api/`)**
- `.venv/bin/python -m pytest -q` (o `pytest -q` en el venv activo)

Si un cambio afecta a varias capas o contratos compartidos, ejecutar validación completa de web + API.

**GitHub Actions:** `.github/workflows/ci.yml` se ejecuta automáticamente en cada `pull_request` y en cada `push` a `master` (también admite `workflow_dispatch`). Valida `apps/web`, `apps/admin` y `apps/api`; el mismo CI es el gate de SHA para la orquestación de producción y los workflows manuales de Vercel. No hay un segundo workflow que repita las comprobaciones de la web.

## Decisiones técnicas

- **Server Components por defecto.** Los componentes cliente se usan solo donde hay interacción real (mapa, chat de Nome AI).
- **SEO desde el inicio.** Metadata por página, Open Graph, canonical, `sitemap.ts`, `robots.ts`, HTML semántico y contenido principal renderizado en servidor.
- **Frontend + backend local (sin despliegue).** `apps/web` consume la API cuando está disponible y usa fallback demo etiquetado si falla. `apps/api` expone incidencias y cámaras normalizadas desde DGT DATEX2 v3.7 (desarrollo local, probado con fixtures y con ingestas puntuales controladas).
- **Mapa sin API key.** La página `/mapa` usa MapLibre GL JS con el estilo oscuro de OpenFreeMap (instancia pública gratuita, sin clave; atribución visible en el mapa). Se puede sustituir con `NEXT_PUBLIC_MAP_STYLE_URL` (p. ej. CARTO con clave propia o tiles autoalojados). El proveedor definitivo debe validarse antes de producción (límites, SLA y licencia).
- **Datos y frescura etiquetados.** Los datos demo nunca se presentan como reales. La frescura indica antigüedad de observación por Nomecontroles (`observedAt`), no confirmación independiente de vigencia.

## Estrategia de costes (coste cero por defecto)

- **MongoDB Atlas Free (M0)** será la base de datos cloud inicial cuando exista backend. No se usarán clústeres Flex ni Dedicated.
- **Sin Redis**, sin colas externas, sin servicios de pago innecesarios.
- Sin proveedores de mapas/IA/geocodificación de pago sin aprobación expresa.
- Caché en memoria del propio proceso cuando aporte valor (futuro backend).
- No contratar servicios ni crear recursos cloud durante esta fase.

## Variables de entorno

Ver `.env.example` en la raíz. Solo placeholders, sin secretos.

- `APP_PUBLIC_BASE_URL`: URL base pública para metadata/canonical/sitemap.
- `NEXT_PUBLIC_MAP_STYLE_URL` (opcional): URL de estilo MapLibre validado. Si falta, `/mapa` usa el estilo oscuro de OpenFreeMap (gratuito, sin clave, con atribución).

## Limitaciones actuales

- Backend FastAPI de incidencias implementado para desarrollo local (`apps/api`), sin despliegue. La API no se inicia con ingesta automática por defecto.
- MongoDB Atlas no está conectado todavía (pendiente de configuración manual del usuario, ver docs/MONGODB-ATLAS.md); por defecto usa repositorio en memoria y los datos se pierden al reiniciar.
- Sin publicación de datos reales como producto. Reutilización/redistribución de datos DGT pendiente de validación legal (no autorización comercial confirmada).
- Cámaras con metadatos reales DGT (catálogo; imágenes desactivadas: su redistribución no está validada). Radares, rutas y Nome AI todavía no están integrados como servicios reales (demo/preparado).
- No hay visualización de imágenes de cámaras ni cálculo real de rutas/geocodificación.
- El mapa usa por defecto el estilo oscuro de OpenFreeMap (gratuito, sin clave, con atribución en el mapa); puede sustituirse con un estilo propio. La licencia/límites/SLA del proveedor definitivo deben revisarse antes de producción.
- Cuando el backend no está disponible, el frontend usa fallback demo etiquetado; los datos demo son ficticios.

## Seguridad

No incluir secretos, tokens, credenciales, claves privadas, dominios/IPs privadas ni datos personales en el repositorio. Mantener `.env` fuera de control de versiones. Ver [docs/SECURITY.md](docs/SECURITY.md).

## Documentación

- [docs/PRODUCT.md](docs/PRODUCT.md)
- [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/SECURITY.md](docs/SECURITY.md)
- [docs/DATA-SOURCES.md](docs/DATA-SOURCES.md)
- [docs/API.md](docs/API.md) (contrato API; endpoints de incidencias implementados en local)
- [docs/DATA-MODEL.md](docs/DATA-MODEL.md) (modelo implementado para incidencias y cámaras; radares/rutas pendientes)

## Licencia

No se ha seleccionado una licencia open-source todavía. Hasta que se añada, todos los derechos están reservados por el titular.

## Aviso

Nomecontroles es un proyecto independiente y no está afiliado, respaldado ni operado por la DGT ni por ningún proveedor de datos. La disponibilidad y precisión de la información depende de las fuentes subyacentes. Sigue siempre la señalización oficial y la normativa de tráfico.
