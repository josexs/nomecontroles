# Admin Nomecontroles (privado)

Panel privado de operación — Fase 1: login/logout con sesión del backend y dashboard con datos reales (estado de API/MongoDB/fuentes + recuentos). Sin RBAC, sin acciones manuales, sin fixtures.

## Desarrollo local

```bash
npm install
cp .env.example .env.local   # ajusta NEXT_PUBLIC_API_BASE_URL si hace falta
npm run dev                  # http://localhost:3101
```

La API debe estar en marcha con el admin configurado (`ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH` y el origen del admin en `CORS_ORIGINS`). Ver `../api/.env.example` y `docs/ADMIN.md`.

## Comandos

```bash
npm run dev        # desarrollo (puerto 3101)
npm run build      # build de producción
npm run start      # sirve el build (puerto 3101)
npm run lint       # ESLint
npm run typecheck  # tsc --noEmit
npm run test       # vitest run
```

## Notas

- Privado: `X-Robots-Tag: noindex, nofollow` y metadata `noindex`.
- La sesión vive en la API (cookie `HttpOnly`); el middleware solo mira presencia y cada página revalida vía `/me`.
- Solo `NEXT_PUBLIC_API_BASE_URL` es público. Ningún secreto en el navegador.
