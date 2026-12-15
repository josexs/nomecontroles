# MongoDB Atlas (Free M0) para Nomecontroles

Esta guía explica cómo conectar el backend a MongoDB Atlas para persistir
incidencias, cámaras y estado de fuentes entre reinicios. Sin `MONGODB_URI`,
la API usa el repositorio en memoria (solo desarrollo/tests; los datos se
pierden al reiniciar).

> Nunca pongas credenciales en ficheros versionados, en el chat ni en logs.
> La URI vive únicamente en tu `.env` local (ignorado por Git).

## 1. Crear la cuenta y el clúster

1. Crea una cuenta en https://www.mongodb.com/cloud/atlas (no requiere tarjeta para M0).
2. Crea un proyecto (p. ej. `nomecontroles`).
3. **Build a Database → M0 Free** (512 MB, RAM y conexiones compartidas: suficiente para miles de incidencias/cámaras, que ocupan unos pocos MB).
4. **Región europea**: elige la más cercana disponible, p. ej. `eu-central-1` (Fráncfort) o `eu-west-1` (Irlanda).
5. Deja el resto de opciones por defecto. No habilites backups de pago (M0 no los ofrece).

## 2. Usuario de base de datos

1. **Database Access → Add New Database User**.
2. Usuario específico para la app (p. ej. `nome_app`), contraseña larga generada.
3. Permisos mínimos: **Read and write to any database** (o un rol acotado a la base `nomecontroles`).

## 3. Acceso de red (importante)

1. **Network Access → Add IP Address**.
2. Añade **únicamente tu IP actual** («Add Current IP Address»).
3. **No uses `0.0.0.0/0` como solución permanente**: expone el clúster a todo internet. Úsalo como máximo de forma temporal para diagnosticar y vuelve a restringirlo después.

## 4. Obtener la URI de conexión

1. **Database → Connect → Drivers → Python**.
2. Copia la cadena, que tiene esta forma (ejemplo falso, no usable):
   `mongodb+srv://nome_app:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`
3. Sustituye `<password>` por la contraseña del usuario.

## 5. Configuración local

Crea `apps/api/.env` (nunca versionado; `apps/api/.env.example` solo tiene placeholders):

```bash
MONGODB_URI=mongodb+srv://nome_app:<tu-password>@<tu-cluster>.mongodb.net/?retryWrites=true&w=majority
MONGODB_DATABASE=nomecontroles
```

(`MONGODB_DB` se acepta como alternativa histórica; `MONGODB_DATABASE` tiene prioridad.)

## 6. Verificar la conexión (sin exponer secretos)

```bash
cd apps/api
source .venv/bin/activate
python -m nomecontroles_api.ingest --check-db
```

Muestra solo host, base de datos y conteo de documentos por colección
(`incidents`, `cameras`, `speed_controls`, `source_status`, `ingestion_runs`). Si falla, el mensaje indica
el host, nunca la URI ni las credenciales.

Después arranca la API con normalidad: usará MongoDB automáticamente.
Comprueba:

```bash
curl http://localhost:8000/api/v1/cameras?limit=1
curl http://localhost:8000/api/v1/status
```

## 7. Qué esperar al reiniciar

- Los documentos persisten: tras `Ctrl+C` y volver a arrancar, los totales de `/api/v1/cameras` y `/api/v1/incidents` se conservan.
- Los índices (únicos + `2dsphere`) se crean al arrancar.
- El cliente MongoDB se cierra limpiamente al apagar FastAPI.
- Sin `MONGODB_URI` (o con `APP_ENV=test`), se usa memoria: útil para desarrollo aislado, pero los datos se pierden al reiniciar.
- Con `APP_ENV=production` y sin `MONGODB_URI`, la API **no arranca**: es un error explícito para evitar un despliegue que parezca sano con un repositorio vacío.
- Si MongoDB está configurado pero inaccesible, la API **falla al arrancar** con un error que indica el host (nunca sustituye silenciosamente por memoria).

## 8. Ingestas con MongoDB

Las ingestas puntuales funcionan igual que con memoria:

```bash
python -m nomecontroles_api.ingest --once            # incidencias
python -m nomecontroles_api.ingest --once --cameras  # cámaras
```

Son idempotentes: repetirlas actualiza documentos existentes (mismo total, sin duplicados) gracias al índice único `(source.name, sourceId)` y al merge conservador (los campos válidos no se pierden ante snapshots incompletos). Cada ejecución queda registrada en `ingestion_runs` y sella su id en las incidencias observadas (`lastRunId`).

## 9. Límites del plan gratuito

- M0: ~512 MB de almacenamiento, conexiones y rendimiento compartidos. El catálogo actual (miles de registros pequeños) cabe con holgura.
- Sin backups automáticos de pago; para este volumen basta con re-ejecutar las ingestas puntuales desde el feed público.
- Las consultas geoespaciales (`2dsphere`) están disponibles en M0; la validación exhaustiva de operadores geo se hará contra un clúster real cuando se configure.

## 10. Qué NO se almacena

- Imágenes de cámaras (ni bytes, ni URLs, ni caché, ni proxy).
- Secretos o credenciales (solo viven en tu `.env` local).
