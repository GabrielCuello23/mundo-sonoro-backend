# Mundo Sonoro Backend

API principal de Mundo Sonoro: un monolito modular construido con Node.js, TypeScript, NestJS y Express.

La estructura está pensada para el MVP del marketplace musical multi-tenant. Los módulos mantienen sus responsabilidades separadas y pueden evolucionar hacia workers o servicios independientes sin mezclar reglas de negocio con infraestructura.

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
│   ├── catalog/
│   ├── files/
│   ├── health/
│   ├── identity/
│   ├── orders/
│   ├── payments/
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
- **Multi-tenancy desde el inicio:** las entidades de tienda incluyen `tenantId` y el aislamiento debe resolverse en una capa de contexto centralizada antes de sumar más endpoints.
- **API versionada:** todos los endpoints públicos parten de `/api/v1`.
- **Validación estricta:** DTOs con `class-validator`, transformación habilitada y rechazo de propiedades desconocidas.
- **Persistencia explícita:** PostgreSQL es la fuente de verdad; Redis queda reservado para cache y trabajos reintentables.
- **Seguridad por defecto:** Helmet, CORS configurable, límites de payload y documentación separada del tráfico de negocio.
- **Datos sensibles fuera del repositorio:** usar `.env` local y secretos del entorno en staging/producción.

## Próximos incrementos sugeridos

1. Agregar sesiones revocables y guards de autorización por rol/permisos.
2. Completar el contexto de tenant a partir de subdominio, dominio propio o sesión.
3. Agregar migraciones de catálogo, licencias, órdenes y descargas.
4. Separar más workers BullMQ para audio, imágenes, emails y webhooks.
5. Añadir adaptadores de Mercado Pago y Stripe detrás de una interfaz común.
