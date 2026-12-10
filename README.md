# Mundo Sonoro Backend

API principal de Mundo Sonoro: un monolito modular construido con Node.js, TypeScript, NestJS y Express.

La API da servicio al marketplace multi-tenant y sus herramientas de administración. Los módulos mantienen sus responsabilidades separadas y pueden evolucionar hacia workers o servicios independientes sin mezclar reglas de negocio con infraestructura. Revisado el 7 de diciembre de 2026; las migraciones Prisma y los controladores son la referencia para los cambios posteriores.

## Stack

- Node.js 22+
- TypeScript
- NestJS sobre Express
- PostgreSQL + Prisma
- Redis + BullMQ (preparado para jobs asíncronos)
- REST + OpenAPI/Swagger
- Docker Compose para desarrollo local

## Inicio rápido

```bash
cp .env.example .env
npm install
npm run db:generate
npm run db:migrate -- --name init
npm run start:dev
```

La API queda disponible en `http://localhost:3001/api/v1` y la documentación OpenAPI en `http://localhost:3001/docs`.

Para levantar las dependencias locales:

```bash
docker compose up -d postgres redis
```

El análisis antivirus usa ClamAV. Para levantarlo localmente junto con las dependencias:

```bash
docker compose up -d postgres redis clamav
npm run build
npm run start:scan
```

Los archivos se suben primero a cuarentena, pasan a estado `SCANNING` y solo se publican cuando ClamAV devuelve `CLEAN`. El worker puede escalarse horizontalmente en producción con `docker compose -f docker-compose.deploy.yml up -d file-scan-worker`.

### Conexión desde TablePlus

- Host: `127.0.0.1`
- Port: `5432`
- Database: `mundo_sonoro`
- User: `mundo_sonoro`
- Password: `mundo_sonoro`

### Identidad

Los endpoints disponibles son:

| Método | Endpoint | Uso |
|---|---|---|
| `POST` | `/api/v1/auth/register` | Crear cuenta con email, nombre y contraseña |
| `POST` | `/api/v1/auth/login/password` | Login con email y contraseña |
| `POST` | `/api/v1/auth/login/code/request` | Solicitar código de acceso por email |
| `POST` | `/api/v1/auth/login/code/verify` | Verificar código y crear sesión |
| `GET` | `/api/v1/auth/google` | Iniciar Google OAuth |
| `GET` | `/api/v1/auth/google/callback` | Callback de Google OAuth |
| `GET` | `/api/v1/auth/me` | Obtener la sesión actual |
| `POST` | `/api/v1/auth/logout` | Limpiar la cookie de sesión |

La sesión se guarda en una cookie `HttpOnly` y `SameSite=Lax`. El login por código usa Resend y envía un email HTML responsive con fallback de texto plano. En desarrollo, si Resend no está configurado, `AUTH_EXPOSE_DEV_CODE=true` devuelve `devCode` en la respuesta para poder probar el flujo sin proveedor de email. Cuando Resend está configurado, el código nunca se devuelve por la API.

### Compras

Las compras se pueden asociar a una cuenta o permanecer anónimas. El checkout público `POST /api/v1/payments/mercadopago` detecta una sesión válida de forma opcional: con sesión guarda `buyerId`; sin sesión devuelve un `purchaseAccessToken` de un solo uso lógico para consultar esa compra. El token se almacena hasheado y nunca se persiste en texto plano.

| Método | Endpoint | Acceso | Uso |
|---|---|---|---|
| `GET` | `/api/v1/purchases` | Comprador autenticado | Lista las compras asociadas a la cuenta (`page`, `pageSize`) |
| `GET` | `/api/v1/purchases/:id` | Sesión propietaria o token | Consulta el detalle de una compra |
| `POST` | `/api/v1/purchases/:id/claim` | Comprador autenticado | Asocia una compra anónima usando `{ "accessToken": "..." }` |

Para consultar una compra anónima, enviar el token únicamente en el header `x-purchase-access-token`; nunca se acepta en la URL para evitar filtraciones en historiales, proxies y logs. También se mantiene `/api/v1/payments/orders/:id` para consultar el estado, con la misma validación de propiedad o token.

Para enviar a usuarios reales hay que configurar `RESEND_API_KEY` y usar en `EMAIL_FROM` una dirección de un dominio verificado dentro de Resend. El remitente de prueba `onboarding@resend.dev` está limitado por Resend y no sirve para un envío general a cuentas como Yopmail.

## Descubrimiento de productores en YouTube

El SuperAdmin puede ejecutar búsquedas desde **Prospectos de YouTube** (`/youtube-producers`). Se configuran el tipo de beat o artista, el rango de publicación y hasta 50 resultados por ejecución. Las fechas incluyen ambos días completos en UTC. Se usa la [API de búsqueda de YouTube](https://developers.google.com/youtube/data/reference/rest/v3/search/list), ordenando por fecha; los resultados no garantizan cubrir todos los videos de YouTube ni clasifican automáticamente el género musical.

Para habilitarlo, aplicar las migraciones con `npm run db:deploy`, configurar `YOUTUBE_API_KEY` en el entorno del backend y habilitar YouTube Data API v3 en el proyecto de Google correspondiente. La clave permanece en el servidor. Reiniciar la API después de configurar el entorno; sin la clave, la consulta de productores existentes sigue disponible y la interfaz explica por qué no se pueden iniciar búsquedas.

`POST /api/v1/admin/youtube-producers/searches` acepta `{ "beatType": "boom bap", "dateFrom": "2026-11-01", "dateTo": "2026-11-30", "maxResults": 25 }` y devuelve `202` con una ejecución persistida. `GET` sobre la misma ruta devuelve disponibilidad e historial de las diez últimas ejecuciones. Ambos endpoints requieren `SUPERADMIN`, sesión y las protecciones habituales del backend. El proceso corre dentro de la API, con solicitudes acotadas por timeout; una ejecución interrumpida por reinicio queda como fallida al consultar o iniciar búsquedas después de diez minutos. Puede volver a ejecutarse sin duplicar los videos reconocidos.

Solo se permite una búsqueda activa entre todas las instancias de la API. La importación del lote es transaccional; el historial muestra videos encontrados, videos nuevos y productores nuevos, o un error sin detalles sensibles. Los canales se identifican por su ID o URL/handle conocido, no solo por su nombre. Los emails públicos de la descripción del canal se agregan a los existentes; las notas y el estado comercial se conservan. Los videos importados previamente mantienen sus números de fila y el nuevo descubrimiento no necesita inventarlos. El tipo guardado en cada video representa el término de su primera búsqueda, no una clasificación verificada.

## Comandos principales

| Comando | Uso |
|---|---|
| `npm run start:dev` | Desarrollo con recarga |
| `npm run build` | Compilación de producción |
| `npm run start:prod` | Ejecutar el build de la API |
| `npm run start:scan` | Ejecutar el worker antivirus |
| `npm run lint` | ESLint con corrección automática |
| `npm run test` | Tests unitarios |
| `npm run test:e2e` | Tests end-to-end |
| `npm run db:generate` | Generar cliente Prisma |
| `npm run db:migrate -- --name nombre` | Crear/aplicar migración local |
| `npm run db:studio` | Abrir Prisma Studio |

## Estructura

```text
src/
├── common/              # piezas transversales: filtros, guards, pipes, tipos
├── config/              # configuración y validación de entorno
├── database/            # Prisma y acceso a PostgreSQL
├── modules/             # límites funcionales del dominio
│   ├── admin/
│   ├── assistant/
│   ├── catalog/
│   ├── files/
│   ├── health/
│   ├── identity/
│   ├── landing-recommendations/
│   ├── memberships/
│   ├── notifications/
│   ├── offers/
│   ├── orders/
│   ├── payments/
│   ├── playlists/
│   ├── products/
│   ├── purchases/
│   ├── rankings/
│   ├── rewards/
│   ├── settings/
│   ├── subscriptions/
│   ├── tenants/
│   └── users/
├── app.module.ts
└── main.ts
prisma/
└── schema.prisma
test/
└── app.e2e-spec.ts
```

## Criterios de arquitectura

- **Monolito modular:** cada módulo posee su controller, service y module; las reglas de negocio no se colocan en `main.ts` ni en infraestructura.
- **Multi-tenancy:** existen tenants, tiendas y rutas por productor. Antes de ampliar una ruta, verificar que el acceso al recurso esté limitado al propietario/tenant en su service y guard; no asumir que la presencia de `tenantId` por sí sola garantiza aislamiento.
- **API versionada:** todos los endpoints públicos parten de `/api/v1`.
- **Validación estricta:** DTOs con `class-validator`, transformación habilitada y rechazo de propiedades desconocidas.
- **Persistencia explícita:** PostgreSQL es la fuente de verdad; Redis queda reservado para cache y trabajos reintentables.
- **Seguridad por defecto:** Helmet, CORS configurable, límites de payload y documentación separada del tráfico de negocio.
- **Datos sensibles fuera del repositorio:** usar `.env` local y secretos del entorno en staging/producción.

## Límites y trabajo pendiente observado

- La aplicación tiene sesiones revocables, guards globales, rate limits, CSRF, OAuth con Google y roles; revisar estas reglas al crear nuevos controladores.
- El checkout funciona por productor. El split 1:N entre productores/colaboradores y un adaptador Stripe no forman parte del flujo actual.
- ClamAV y BullMQ procesan escaneos de archivos. La generación de previews de audio e imágenes y la entrega por CDN todavía requieren completar y validar su flujo operativo.
- Las membresías tienen modelo y endpoints de planes/contenidos; confirmar el estado de cobros recurrentes y gestión de suscripciones antes de presentarlas como un flujo de pago completo.
- En producción, consultar las migraciones Prisma pendientes/aplicadas y desplegarlas con `prisma migrate deploy`; no inferir el estado de la base solamente por el schema local.
