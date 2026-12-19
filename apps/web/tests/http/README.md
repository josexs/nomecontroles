# HTTP status regression test (Next.js real server)

Prueba de integración aislada para el detalle de incidencias (`/incidencias/[id]`).

## Qué valida
- ID existente (API 200) => HTTP 200 real.
- ID inexistente (API 404) => HTTP 404 real (no 200 con cuerpo not-found).
- API 500 => HTTP 200 con UI de error (no 404 falso).
- Timeout de API => HTTP 200 con UI de error (no 404 falso).
- `/incidencias` (listado) sigue respondiendo 200.

## Cómo se ejecuta
Desde `apps/web`:

```bash
npm run test:http
```

## Aislamiento/robustez
- No forma parte de `npm test` / `vitest run` ordinario (config separada).
- Elimina `.next` y ejecuta `next build` fresco antes de arrancar `next start`.
- Usa mock API local en puerto dinámico; no accede a Render/Vercel/Atlas/servicios externos.
- Arranca `next start` en puerto dinámico y limpia procesos/servidor en `afterAll`.
