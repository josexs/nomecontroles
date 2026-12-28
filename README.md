<p align="center">
  <img src="apps/web/public/og-image.png" alt="Nomecontroles" width="720">
</p>

<h1 align="center">Nomecontroles</h1>

<p align="center">
  <em>Entiende qué ocurre en la carretera antes de ponerte en marcha.</em>
</p>

<p align="center">
  <a href="https://github.com/josexs/nomecontroles/actions/workflows/ci.yml"><img src="https://github.com/josexs/nomecontroles/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI"></a>
  <a href="https://github.com/josexs/nomecontroles/actions/workflows/web-ci.yml"><img src="https://github.com/josexs/nomecontroles/actions/workflows/web-ci.yml/badge.svg?branch=master" alt="Web CI"></a>
  <a href="https://render.com/"><img src="https://img.shields.io/badge/API-FastAPI-009688?logo=fastapi&logoColor=white" alt="FastAPI"></a>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Web-Next.js-black?logo=next.js" alt="Next.js"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white" alt="TypeScript"></a>
</p>

<p align="center">
  <a href="https://nomecontroles.es/"><strong>Web</strong></a> ·
  <a href="docs/PRODUCT.md">Producto</a> ·
  <a href="docs/ARCHITECTURE.md">Arquitectura</a> ·
  <a href="docs/DATA-SOURCES.md">Fuentes de datos</a> ·
  <a href="docs/SECURITY.md">Seguridad</a>
</p>

> **Estado del proyecto:** proyecto personal en desarrollo activo. La aplicación integra fuentes y catálogos de tráfico, pero la cobertura, disponibilidad y frescura dependen de cada proveedor. No es un servicio oficial de la DGT ni sustituye la señalización vial.

## El proyecto

**Nomecontroles** reúne información de tráfico y elementos publicados para consultarlos desde una única interfaz, tanto en móvil como en escritorio.

La idea es sencilla: poder revisar el estado de una zona, localizar cámaras, consultar incidencias y explorar controles de velocidad publicados, sin ocultar de dónde viene cada dato ni cuándo se observó.

La experiencia está pensada para ofrecer una vista rápida y permitir profundizar en el mapa, los listados y el detalle de cada elemento.

## Qué puedes consultar

| Área | Qué ofrece |
| --- | --- |
| **Panel** | Resumen de incidencias, cámaras, controles publicados y estado de las fuentes. |
| **Mapa** | Capas geográficas de incidencias, cámaras y controles, con filtros y selección de elementos. |
| **Incidencias** | Listado y detalle con filtros por carretera, provincia, categoría, severidad y ciclo de vida. |
| **Cámaras** | Catálogo DGT, búsqueda por identificador/carretera/provincia, favoritos y distintas vistas. |
| **Controles** | Localizaciones publicadas de radares fijos y tramos de velocidad media. |
| **Rutas** | Consulta de trayectos y contexto de tráfico asociado al recorrido. |
| **Búsqueda** | Búsqueda global sobre los elementos disponibles en la plataforma. |
| **Administración** | Panel privado para consultar el estado operativo y gestionar ingestas. |

### Información con contexto

La frescura no equivale automáticamente a disponibilidad ni a confirmación de que un elemento siga activo. Nomecontroles diferencia, según el dominio, entre:

- Momento de observación por la plataforma.
- Fecha de publicación o actualización comunicada por la fuente.
- Estado de disponibilidad de una imagen cuando existe una comprobación.
- Datos parciales, antiguos, desconocidos o servidos mediante fallback.

Los elementos sin geometría válida no se colocan artificialmente en el mapa. Los datos de demostración, cuando se usan como fallback, deben identificarse como tales.

## Capturas

<p align="center">
  <img src="apps/web/public/og-image.png" alt="Vista previa de Nomecontroles" width="720">
</p>

## Arquitectura

```mermaid
flowchart LR
  U["Navegador"] --> W["apps/web<br/>Next.js + React"]
  A["Equipo administrador"] --> AD["apps/admin<br/>Next.js"]
  W -->|"HTTP / JSON"| API["apps/api<br/>FastAPI"]
  AD -->|"HTTP + sesión segura"| API
  API --> DB[("MongoDB")]
  API --> DGT["Fuentes DGT / NAP"]
  W --> MAP["MapLibre + proveedor cartográfico"]
```

El repositorio contiene tres aplicaciones:

- **`apps/web`** — aplicación pública Next.js App Router, React, TypeScript y Tailwind CSS.
- **`apps/api`** — API FastAPI con adaptadores de fuentes, normalización, ingestas y persistencia MongoDB.
- **`apps/admin`** — panel privado Next.js para operación y administración.

### Stack tecnológico

| Capa | Tecnologías |
| --- | --- |
| Web pública | Next.js 15, React 19, TypeScript, Tailwind CSS |
| Mapa | MapLibre GL JS |
| API | Python 3.11+, FastAPI, Pydantic, Uvicorn |
| Persistencia | MongoDB / MongoDB Atlas |
| Calidad | Vitest, pytest, TypeScript, ESLint |
| CI/CD | GitHub Actions |
| Despliegue | Web en Vercel · API en Render |

## Fuentes de datos y cobertura

La integración principal se apoya en publicaciones de la DGT disponibles a través del NAP:

- **Incidencias:** feed DATEX2 v3.7.
- **Cámaras:** catálogo DATEX2 v3.7; las imágenes se solicitan directamente al host de origen desde el navegador y no se almacenan ni se proxifican en la API.
- **Controles de velocidad publicados:** ubicaciones fijas y tramos de velocidad media publicados oficialmente.

Los feeds estatales utilizados no cubren Cataluña ni País Vasco. Por tanto, Nomecontroles no debe interpretarse como una cobertura homogénea de todo el territorio español.

La atribución y las condiciones de reutilización de cada fuente deben respetarse. La existencia de un dataset público no implica que todos sus recursos asociados —en especial las imágenes— tengan idénticas condiciones de uso.

Consulta el inventario, estado de validación y limitaciones en [docs/DATA-SOURCES.md](docs/DATA-SOURCES.md).

## Privacidad y seguridad

- La geolocalización se solicita únicamente cuando el usuario activa la función correspondiente; no hay seguimiento continuo.
- La posición del usuario se mantiene en memoria del navegador y no se envía a la API ni se persiste.
- El panel de administración es privado y utiliza sesión gestionada por la API mediante cookie `HttpOnly`.
- No se deben incluir credenciales, tokens ni datos personales en el repositorio.
- Las fuentes y sus estados deben mostrarse sin presentar información antigua o desconocida como actual.

Más detalles: [docs/SECURITY.md](docs/SECURITY.md) y [docs/ADMIN.md](docs/ADMIN.md).

## Desarrollo local

### Requisitos

- Node.js 22+
- npm
- Python 3.11+
- [uv](https://docs.astral.sh/uv/) (recomendado)
- MongoDB opcional para desarrollo local; sin `MONGODB_URI`, la API utiliza repositorio en memoria.

Clona el repositorio e instala cada aplicación por separado:

```bash
git clone https://github.com/josexs/nomecontroles.git
cd nomecontroles
```

**Frontend público**

```bash
cd apps/web
npm ci
npm run dev
```

Disponible en http://localhost:3100.

**Panel de administración**

```bash
cd apps/admin
npm ci
cp .env.example .env.local
npm run dev
```

Disponible en http://localhost:3101. Necesita una API configurada y las credenciales de administración correspondientes.

**API**

```bash
cd apps/api
uv venv --python python3 .venv
source .venv/bin/activate
uv pip install -e ".[dev]"
cp .env.example .env
uvicorn --factory nomecontroles_api.api.app:create_app --reload --port 8000
```

API local: http://localhost:8000. Health check: http://localhost:8000/health.

### Comandos útiles

**Web y Admin**

```bash
npm run dev
npm run test
npm run typecheck
npm run lint
npm run build
```

**API**

```bash
python -m pytest -q
python -m nomecontroles_api.ingest --once
```

La ingesta automática está desactivada por defecto. Los intervalos de polling se activan de forma explícita mediante configuración por fuente; revisa [apps/api/README.md](apps/api/README.md) antes de ejecutar ingestas.

## CI y despliegues

GitHub Actions contiene validaciones para web, administración y API. Los workflows de CI ejecutan comprobaciones de tests, tipos, lint y builds según el alcance de cada workflow.

Los procesos de despliegue están separados por aplicación y protegidos por verificaciones del commit esperado. La web se despliega en Vercel y la API en Render. Los workflows de despliegue no deben confundirse con una ejecución de CI ni lanzarse como parte del desarrollo local.

## Documentación

| Documento | Contenido |
| --- | --- |
| [Producto](docs/PRODUCT.md) | Visión, alcance y principios de producto. |
| [Arquitectura](docs/ARCHITECTURE.md) | Aplicaciones, flujos y decisiones técnicas. |
| [Fuentes de datos](docs/DATA-SOURCES.md) | Origen, cobertura, validación y restricciones de los feeds. |
| [Modelo de datos](docs/DATA-MODEL.md) | Entidades y normalización. |
| [API](docs/API.md) | Endpoints y contratos. |
| [Seguridad](docs/SECURITY.md) | Criterios y medidas de seguridad. |
| [Administración](docs/ADMIN.md) | Panel privado y operación. |
| [Monitorización de cámaras](docs/DGT-CAMERA-IMAGE-MONITORING.md) | Comprobaciones de disponibilidad de imágenes. |
| [MongoDB Atlas](docs/MONGODB-ATLAS.md) | Configuración de persistencia. |
| [Despliegue](docs/DEPLOYMENT.md) | Procedimientos de publicación. |

## Alcance y limitaciones

- La cobertura de los feeds estatales integrados excluye Cataluña y País Vasco.
- La disponibilidad de cámaras e imágenes depende de la fuente y del recurso concreto.
- La fecha de observación de un registro no confirma por sí sola que la incidencia siga activa.
- Los radares y tramos representan localizaciones publicadas; no confirman que un dispositivo esté operativo en ese momento.
- Los servicios públicos de geocodificación, cartografía o cálculo de rutas pueden aplicar límites y no ofrecen necesariamente SLA.
- Nomecontroles no es un sistema de navegación giro a giro ni un servicio de emergencia.

## Licencia y aviso

Este repositorio no declara por ahora una licencia open source. Todos los derechos quedan reservados por su titular salvo autorización expresa.

Nomecontroles es un proyecto independiente y no está afiliado, respaldado ni operado por la Dirección General de Tráfico (DGT). La información puede contener retrasos, errores o indisponibilidades. Sigue siempre la señalización oficial, las normas de circulación y las indicaciones de las autoridades.
