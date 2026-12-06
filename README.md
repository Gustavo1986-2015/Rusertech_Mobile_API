# Rusertech Mobile API

Backend de ingesta de la app Android **Rusertech Mobile**. Next.js 14 (App
Router, solo route handlers) en Vercel, contra la base PostgreSQL
**compartida** con el SaaS Rusertech Web.

## Documentación

| Archivo | Qué tiene |
|---|---|
| [`docs/referencia_api.html`](docs/referencia_api.html) | Referencia navegable offline: métodos, ejemplos, tecnología, Swagger y base. Se abre con doble clic. |
| [`docs/openapi.yaml`](docs/openapi.yaml) | Contrato OpenAPI 3.1 (**fuente de verdad**) |
| [`docs/METODOS_APP.md`](docs/METODOS_APP.md) | Cada método: entrada, salida y cómo probarlo con curl |
| [`docs/BASE_DE_DATOS.md`](docs/BASE_DE_DATOS.md) | Tablas del flujo mobile |
| [`docs/TECNOLOGIA.md`](docs/TECNOLOGIA.md) | Stack, librerías, variables de entorno, estructura |
| [`docs/SERVIDOR_PROPIO.md`](docs/SERVIDOR_PROPIO.md) | Cómo pasar API, base, fotos y correo a un servidor propio (sin Vercel ni Supabase) |
| [`docs/ESQUEMA_PROPUESTO.md`](docs/ESQUEMA_PROPUESTO.md) | **Propuesta** de tablas nuevas: correo por cliente, mensajes, perfiles camión/custodia. Script: [`sql/propuesta_esquema_v2.sql`](sql/propuesta_esquema_v2.sql) (no aplicado) |

La carpeta `docs/` está copiada en el repo de la app. Si cambia un endpoint,
se actualiza primero acá y después se copia allá.

## Endpoints

| Método | Path | Auth | Descripción |
|---|---|---|---|
| POST | `/api/v1/mobile/login` | no | DNI + patente + código de activación → credenciales y config operativa |
| POST | `/api/v1/telemetry/ingest` | key | 1 punto o evento (camino rápido del SOS) |
| POST | `/api/v1/telemetry/ingest/batch` | key | Lote de 1 a 50 |
| POST | `/api/v1/trips` | key | Crea un viaje |
| POST | `/api/v1/trips/{tripId}/complete` | key | Cierra un viaje (idempotente) |
| GET | `/api/v1/trips/active?plate=XXX` | key | Viaje en curso o `null` |
| POST | `/api/v1/trips/attachments` | key | Foto de carga (multipart) |
| GET | `/api/v1/health` | key | Valida esquema y variables de entorno |

Autenticación con el header `X-Hub-Api-Key`, salvo el login.

### Códigos de estado (no negociables)

| Código | Significado | Qué hace la app |
|---|---|---|
| `401` | Header ausente o API Key que **no existe** | **Sigue trackeando**, banner ámbar |
| `403` | API Key que existe pero el operador **revocó** | **Detiene el tracking** |
| `404` | Código válido con documento/patente que no coinciden | Muestra el error |
| `409` | Conflicto idempotente | Lo trata como éxito |
| `422` | Payload inválido | **No reintenta** |
| `429` | Rate limit del login | Pide esperar |

## Acceso a datos

`pg` directo (sin ORM) por un pooler en **modo transacción**, puerto 6543.
Pool a nivel de módulo, `max: 3`, idle 10 s, **sin prepared statements con
nombre**. `supabase-js` solo para Storage. Motivo: el dedupe de telemetría
necesita `ON CONFLICT` contra un índice parcial con expresión
(`telemetry_mobile_dedupe`), y un evento con viaje son tres escrituras en una
sola transacción.

## Email

`src/lib/mailer.ts`: con `SMTP_HOST` definido envía por el servidor de correo
propio (nodemailer); si no, por Resend. Cambiar de proveedor es cambiar
variables en Vercel. Los destinatarios de cada cliente están en la tabla
`mobile_alert_channels` (por tenant); `RUSERTECH_OPS_EMAIL` recibe copia.

## Variables de entorno

Ver [`.env.example`](.env.example) y `docs/TECNOLOGIA.md`. Ninguna lleva
prefijo `NEXT_PUBLIC_`.

## Comandos

```powershell
npm install
npm run dev        # http://localhost:3000 (necesita .env.local)
npm run typecheck
npm run build      # lo mismo que compila Vercel
```

## Verificación

- `GET /api/v1/health` con una API Key válida → `{"ok":true,"problems":[]}`.
  Si no, `problems` dice qué falta por nombre.
- `verify/verify.sh`: suite de bash + curl + jq. **No se corre contra
  producción** (escribe datos falsos y manda emails reales); solo contra la
  réplica local (`sql/schema_local.sql` + `sql/seed_staging.sql`).

## Limitaciones conocidas

- Sin EventEngine mientras el SaaS web no esté activo: el notificador de
  email/webhook hace de puente.
- `MobileCode` garantizado por la API: sin esa clave el índice de dedupe no
  aplica.
