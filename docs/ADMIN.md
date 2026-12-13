# Admin de Nomecontroles — alcance y roadmap

**Estado:** definición inicial aprobada  
**Objetivo:** construir un panel privado, pequeño y útil para supervisar y operar Nomecontroles.  
**Criterio principal:** implementar lo básico ahora y ampliar únicamente cuando exista una necesidad real.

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

### Fase 2 — Operaciones de ingesta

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
