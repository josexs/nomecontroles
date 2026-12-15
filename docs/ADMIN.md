# Admin de Nomecontroles — alcance y roadmap

**Estado:** Fases 1 y 2 implementadas (ver §0 y §0.2); Fase 3 pendiente según uso real.
**Objetivo:** construir un panel privado, pequeño y útil para supervisar y operar Nomecontroles.
**Criterio principal:** implementar lo básico ahora y ampliar únicamente cuando exista una necesidad real.

## 0. Fase 1 — implementado

Un único administrador accede con usuario + contraseña a un dashboard operativo con datos reales. Sin fixtures, sin RBAC, sin acciones manuales.

### Arquitectura

```text
apps/
├── web/       # Aplicación pública (sin cambios en Fase 1)
├── admin/     # Nueva app Next.js privada (puerto 3101)
└── api/       # + auth por sesión y GET /api/v1/admin/overview
```

- `apps/admin` es una app Next.js independiente (App Router, React, TypeScript, Tailwind, Dark Command Center). En Fase 1 solo tiene `/login` y `/` (dashboard); la Fase 2 añade `/ingestas` y `/ingestas/[id]` (ver §0.2). `X-Robots-Tag: noindex, nofollow` global + `robots: noindex`.
- El navegador habla con la API directamente (`NEXT_PUBLIC_API_BASE_URL`, p. ej. `http://127.0.0.1:8000`) con `credentials: "include"`. La cookie de sesión vive en el origen de la API.
- El middleware de `apps/admin` redirige a `/login` cuando no hay cookie de sesión (vía rápida); cada página revalida la sesión en el backend vía `/me`. La API es la única autoridad.

### Autenticación y seguridad (backend)

- Login `POST /api/v1/admin/login` `{username, password}` → cookie `nome_admin_session` (`HttpOnly`, `SameSite=Lax`, `Secure` en producción, `Path=/`, 12 h). Logout `POST /api/v1/admin/logout` revoca en servidor y limpia la cookie (idempotente). `GET /api/v1/admin/me` devuelve la sesión.
- Contraseña verificada contra `ADMIN_PASSWORD_HASH` (PBKDF2-SHA256 de la stdlib, comparación constante). Usuario incorrecto y contraseña incorrecta devuelven el mismo `401 Invalid credentials`.
- Sin `ADMIN_USERNAME`/`ADMIN_PASSWORD_HASH` configurados, el login devuelve `503` y el resto de endpoints admin `401`.
- Rate limit de login por IP (defecto 10 intentos / 5 min, en memoria) → `429`. CSRF: los POST con cookie exigen `Origin` dentro de `CORS_ORIGINS` cuando el navegador lo envía.
- Sesiones en memoria del proceso (límite conocido: reiniciar la API invalida sesiones; sin sticky sessions no es multi-worker). Sin secretos en el navegador, ni en `localStorage`, ni en logs (los errores 500 son genéricos; `unhandled_error` solo registra tipo + endpoint normalizado).
- CORS con `allow_credentials=True` y orígenes explícitos (nunca `*`): el origen del admin debe estar en `CORS_ORIGINS`.

### Endpoints

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| POST | `/api/v1/admin/login` | no (rate limit) | Crea sesión |
| POST | `/api/v1/admin/logout` | no (idempotente) | Revoca sesión |
| GET | `/api/v1/admin/me` | sesión | Sesión actual |
| GET | `/api/v1/admin/overview` | sesión | API + Mongo + fuentes + recuentos |
| POST | `/api/v1/admin/ingest/*` | `X-Admin-Key` | Triggers manuales preexistentes (registran `manual`; `409` si ya hay ejecución en curso) |

### Dashboard (datos 100 % reales)

`GET /api/v1/admin/overview` devuelve: estado de la API; MongoDB con **ping real** (`{backend, connected, latencyMs}`; `memory` se muestra como Desconocido, nunca como sano); las 3 fuentes conocidas (`dgt_incidents_v37`, `dgt_cameras_v37`, `dgt_radars_v1`) con frescura recalculada al leer y última ejecución/resultado/error (fuente sin registro → `unavailable`/Desconocido); recuentos reales vía `count()` (`incidents`, `cameras`, `speed_controls`). Los recuentos son totales de colección sin filtrar por lifecycle. Estados: Correcto / Degradado / Desconocido / Error, siempre con texto además de color. Sin datos inventados.

### Acceso inicial

1. Generar el hash: `python3 -c "from nomecontroles_api.core.admin_auth import hash_password; print(hash_password('...'))"`.
2. Configurar en el servidor `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH` (y `CORS_ORIGINS` incluyendo el origen del admin). Ver `apps/api/.env.example` y `apps/admin/.env.example` (solo ficticios).
3. Arrancar API y `apps/admin` (`npm run dev`, puerto 3101), abrir `/`, entrar con las credenciales.

### Limitaciones conocidas (Fase 1)

- Un único administrador; sin RBAC, MFA ni gestión de usuarios.
- Sesiones en memoria: se pierden al reiniciar y no se comparten entre workers.
- Sin historial de ejecuciones (solo última por fuente vía `source_status`), sin lanzamiento manual desde el panel, sin consulta de catálogos (Fases 2 y 3).
- Producción exige mismo-site entre admin y API para la cookie `Lax` (o servir ambos bajo el mismo dominio).

## 0.2. Fase 2 — implementado

Historial consultable de ejecuciones y lanzamiento manual de las ingestas que el backend ya soporta. Sin colas, workers, Redis ni infraestructura nueva.

### Qué incluye

- **Historial** (`/ingestas`): ejecuciones en orden cronológico inverso con paginación real (`limit`/`offset`, `total`), filtros por fuente y resultado, y estados de carga/vacío/error. Sin campos inventados: solo lo persistido.
- **Detalle** (`/ingestas/[id]`): identificador, fuente, inicio/fin, duración, resultado, contadores (procesados/insertados/actualizados) y error sanitizado. `404` claro si no existe. Sin stack traces ni datos sensibles.
- **Lanzamiento manual**: botones por fuente con confirmación explícita, estado "en curso", prevención de doble envío en la UI y refresco del historial + estado de la fuente tras ejecutar.

### Endpoints nuevos (todos con sesión de administrador)

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/v1/admin/runs?source=&status=&limit=&offset=` | Historial paginado (status ∈ `running\|ok\|error`, si no → `422`) |
| GET | `/api/v1/admin/runs/{id}` | Detalle (`404` si no existe) |
| POST | `/api/v1/admin/ingest/{source_key}` | Ejecuta una ingesta; devuelve la ejecución registrada |

Los triggers legacy `X-Admin-Key` (`/ingest/dgt-*`) siguen intactos y ahora también registran su ejecución como `trigger="manual"`.

### Fuentes con ejecución manual

Las tres (`dgt_incidents_v37`, `dgt_cameras_v37`, `dgt_radars_v1`): reutilizan los servicios y adaptadores existentes sin duplicar lógica. No hay fuentes solo-lectura en esta fase porque las tres comparten el mismo patrón seguro.

### Concurrencia

- Cada servicio mantiene su `threading.Lock` en proceso (no bloqueante). Una segunda ejecución concurrente de la misma fuente **no se ejecuta**: el servicio lanza `AlreadyRunningError`; los bucles periódicos la capturan y saltan el ciclo; el endpoint manual la traduce a **`409`**. El frontend nunca es la garantía (también deshabilita el botón).
- Una ejecución se registra como `running` al empezar y solo pasa a `ok`/`error` al terminar de verdad (con contadores o error sanitizado).
- La ejecución lanzada por `POST /ingest/{source_key}` se identifica por un id generado en la petición: si su registro exacto no puede recuperarse se devuelve un `500` controlado, nunca una ejecución anterior.
- **Limitación:** la exclusión es en proceso (válida con un único worker). Con múltiples workers habría que añadir un lock externo; documentado, no implementado (coste cero).

### Persistencia

Nueva colección `ingestion_runs` (índices: `id` único; `(sourceKey, startedAt)`; `(status, startedAt)`), reutilizando MongoDB Atlas / memoria según el backend activo. `source_status` y la semántica de frescura no cambian. Fallos al registrar un run se registran en el log y nunca rompen la ingesta.

### Limitaciones conocidas (Fase 2)

- Sin "parcial": los servicios son todo-o-nada por ejecución (los adaptadores no reportan omitidos), así que los estados son `running`/`ok`/`error`.
- El historial empieza a existir desde el despliegue de esta fase (sin backfill de ejecuciones anteriores).
- `trigger` distingue `scheduled`/`manual` desde esta fase; ejecuciones anteriores no existen como registros.

## 1. Objetivo del MVP

El admin debe permitir responder a dos preguntas:

1. ¿Está funcionando Nomecontroles y están llegando los datos?
2. Si algo falla, ¿puedo entender qué ha pasado y actuar?

El MVP tendrá solo tres áreas:

### 1. Dashboard

Vista general del estado del sistema:

- Estado de la API.
- Conectividad con MongoDB.
- Estado y frescura de cada fuente de datos.
- Última ejecución de cada ingesta.
- Últimos errores o ejecuciones fallidas.
- Recuentos básicos de registros almacenados.

Priorizar información operativa y estados claros. No añadir gráficas si no ayudan a tomar una decisión.

### 2. Fuentes e ingestas

- Listado de las fuentes integradas.
- Estado, última ejecución y última actualización conocida.
- Historial de ejecuciones con resultado, duración, recuentos y errores disponibles.
- Lanzamiento manual de una ingesta cuando el backend lo permita.
- Confirmación antes de ejecutar y protección frente a ejecuciones simultáneas.

Reutilizar los adaptadores, procesos y endpoints de ingesta existentes. No duplicar la lógica en el admin.

### 3. Datos

Consulta de los catálogos que ya ofrece Nomecontroles:

- Incidencias.
- Cámaras.
- Controles oficiales publicados.

Incluir búsqueda, filtros y una vista de detalle con identificador, fuente, fechas y ubicación cuando exista.

**Solo lectura en el MVP.** Los registros oficiales se actualizan desde sus fuentes; el admin no debe editarlos manualmente.

## 2. Arquitectura acordada

Mantener el monorepo y los servicios actuales:

```text
apps/
├── web/       # Aplicación pública existente
├── admin/     # Nueva aplicación privada
└── api/       # FastAPI existente
```

- **Frontend:** aplicación independiente en `apps/admin`, con Next.js, React, TypeScript y Tailwind, siguiendo la identidad visual Dark Command Center de Nomecontroles.
- **Backend:** reutilizar `apps/api`. Añadir endpoints administrativos bajo `/api/v1/admin` solo cuando sean necesarios.
- **Persistencia:** reutilizar MongoDB Atlas y las colecciones existentes, especialmente el estado e historial de ingestas si ya cubren la necesidad.
- **Seguridad:** acceso privado desde el inicio. La autenticación y autorización deben validarse en backend; ningún secreto administrativo puede exponerse al navegador. Empezar con un único administrador, sin construir un sistema complejo de roles.
- **Infraestructura:** no introducir servicios, bases de datos ni proveedores de pago adicionales.

Antes de implementar cada endpoint, revisar qué capacidades existen ya en la API. Ampliar lo mínimo imprescindible.

## 3. Roadmap incremental

### Fase 1 — Admin básico

- Crear `apps/admin` y su configuración.
- Layout, navegación y diseño responsive.
- Acceso privado y cierre de sesión.
- Protección de rutas y endpoints administrativos.
- Dashboard con estado real de API, MongoDB y fuentes.
- Mostrar frescura, últimas ingestas y errores disponibles.

**Criterio de finalización:** el administrador puede entrar de forma segura y conocer el estado real del sistema. Los estados desconocidos o fallidos se muestran como tales; nunca se sustituyen por datos ficticios.

### Fase 2 — Operaciones de ingesta (implementada, ver §0.2)

- Historial consultable de ejecuciones.
- Detalle de resultado, duración, recuentos y errores.
- Lanzamiento manual de las ingestas que ya estén soportadas por el backend.
- Confirmación de la acción y protección contra concurrencia.
- Resultado visible para el administrador.

**Criterio de finalización:** se puede investigar una ingesta fallida y ejecutar manualmente una recuperación permitida.

### Fase 3 — Consulta de catálogos

- Listados de incidencias, cámaras y controles.
- Búsqueda y filtros útiles.
- Paginación.
- Detalle técnico de cada registro.
- Fuente, identificador y fechas disponibles.

**Criterio de finalización:** se puede inspeccionar qué datos están almacenados sin modificar registros oficiales.

Las fases posteriores se decidirán según el uso real. No forman parte del alcance actual.

## 4. Fuera de alcance por ahora

No implementar en este proyecto inicial:

- Gestión de usuarios, invitaciones o múltiples roles.
- RBAC granular.
- MFA como proyecto independiente.
- Moderación de reportes ciudadanos.
- Edición manual de datos oficiales.
- Sistema avanzado de auditoría.
- Alertas, notificaciones o analítica avanzada.
- Herramientas de calidad de datos complejas.
- Microservicios, nuevas bases de datos o infraestructura adicional.

Si aparece una necesidad concreta, se definirá y añadirá en una fase posterior.

## 5. Requisitos de calidad y seguridad

- El panel nunca debe mostrar fixtures o datos de demostración como si fueran datos reales.
- Diferenciar claramente estado correcto, degradado, desconocido y error.
- No exponer claves, tokens ni credenciales al frontend.
- Proteger cada operación administrativa en el backend, no solo ocultar botones.
- Las acciones manuales deben validar permisos, confirmar la intención y evitar ejecuciones concurrentes.
- No introducir operaciones destructivas en el MVP.
- Reutilizar contratos, modelos y lógica existentes siempre que sea razonable.
- Añadir tests para acceso no autorizado, estados de error y operaciones administrativas.

## 6. Regla para futuras ampliaciones

Antes de añadir una sección o capacidad nueva, debe existir una necesidad operativa identificada. Se añadirá de forma incremental, sin anticipar sistemas completos que todavía no hacen falta.

**Definición de éxito:** un panel privado, sencillo y fiable con tres áreas —Dashboard, Fuentes e ingestas y Datos— que permita mantener Nomecontroles bajo control sin añadir complejidad innecesaria.
