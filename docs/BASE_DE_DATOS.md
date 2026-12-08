# Rusertech Mobile — Modelo de datos para integración con el HUB

Relevado el 05/12/2026 directamente del esquema de producción (proyecto
Supabase `rudaqsfgjorryuqayqyd`, PostgreSQL 17) y del código de
`Rusertech_Mobile_API` (commit `57b1f1e`).

La base es **compartida** con el SaaS Rusertech Web: tiene 69 tablas en
`public`. Este documento cubre las 12 que intervienen en el flujo mobile,
más las que importan para el HUB. Columnas marcadas **!** son NOT NULL.

## Cómo fluye un dato de la app

```
App Android ──POST /telemetry/ingest──▶ Mobile API ──INSERT──▶ telemetry  (todo punto y todo evento)
                                              │                    │ trigger trg_telemetry_fill_location → location
                                              │                    │ trigger trg_motor_encolar → motor del SaaS (solo vehículos monitoreados)
                                              ├── si Code + TripId válido ──▶ trip_events (+ trips.driver_state)
                                              └── después de responder ──▶ email (SMTP propio o Resend) / webhook según mobile_alert_channels
```

Identidad: la app se identifica con DNI + patente + código
(`mobile_activation_codes`). El login devuelve la `api_key` del avl_user
compartido `Rusertech_Mobile`; con esa key el backend sabe el tenant de cada
request. En la base, todo dato mobile lleva `avl_user_id` = ese avl_user.

---

## Compatibilidad con el HUB — lo que hay que saber primero

1. **`telemetry` ya tiene dos carriles de deduplicación**, separados por la
   presencia de la clave `MobileCode` en `raw_payload`:
   - `telemetry_mobile_dedupe`: único en `(vehicle_id, "timestamp", raw_payload->>'Code')`
     **cuando `raw_payload ? 'MobileCode'`**.
   - `telemetry_hub_dedupe`: único en `(vehicle_id, "timestamp", provider_code)`
     NULLS NOT DISTINCT **cuando NO hay `MobileCode`**.

   Regla para el HUB: sus filas **no deben** llevar la clave `MobileCode` en
   `raw_payload`; así caen en su propio carril. Hoy hay 619 filas mobile y
   0 del HUB.

2. **El endpoint de ingesta de la Mobile API no es un ingestor genérico de
   HUB.** Rechaza con 422 cualquier `Code` sin prefijo `MOB_`, exige que
   `Asset` sea una patente del tenant y agrega `MobileCode` a todo lo que
   recibe (o sea, lo manda al carril mobile). Un HUB con códigos propios de
   equipos AVL debe escribir en `telemetry` por su propio camino (o un
   endpoint propio), no reutilizar `/api/v1/telemetry/ingest`.

3. **Mapeo de vehículos**: la app identifica por `vehicles.plate`. Existe
   `vehicles.hub_asset_id` (varchar 100, sin uso por la app) para mapear el
   identificador de activo del HUB al vehículo.

4. **Mapeo de códigos de evento**: `avl_event_dictionary` traduce
   `raw_code` → `event_type` / `category` / `severity` por `avl_user_id`. Es
   el lugar natural para los códigos del HUB. La app no lo usa (sus códigos
   `MOB_` viajan tal cual en `provider_code`).

5. **Cada fuente de datos es un `avl_users`** con su `api_key` (única).
   `telemetry.avl_user_id` dice de qué fuente vino cada fila. La app usa el
   avl_user `Rusertech_Mobile`.

6. **`telemetry` no tiene foreign keys** (por performance): quien inserta
   resuelve `tenant_id` y `vehicle_id`. Está **particionada por mes** sobre
   `"timestamp"` (30 particiones, hasta 2028-12, más una DEFAULT) y un
   CHECK exige `"timestamp"` entre 2020-01-01 y 2035-01-01. La columna
   `location` la completa un trigger: no insertarla.

7. **Semántica de campos que difiere entre fuentes**: en filas mobile,
   `battery_pct` es la batería del **teléfono**, `ignition` es **inferida**
   (true si velocidad > 0) y `speed_kmh` viene en km/h convertida por la app.
   `event_type` queda NULL (reservado para el motor de eventos de la web).

8. **Estados de viaje**: la base tiene 10 (`motor_estados_viaje`):
   BORRADOR, PROGRAMADO, EN_ORIGEN, EN_CARGA, PREVIAJE, EN_CURSO,
   EN_DESTINO, EN_DESCARGA, FINALIZADO, CANCELADO. La Mobile API solo
   considera "activo" `EN_CURSO` (y el heredado `in_progress`), y el índice
   de un viaje activo por vehículo cubre solo esos dos. Un viaje en
   EN_ORIGEN/EN_CARGA/EN_DESTINO… no lo ve `GET /trips/active` ni bloquea
   la creación de otro.

9. **`position_forwarders`** existe para reenviar posiciones a terceros
   (`target_url`, `auth_type`, `payload_format`, circuito abierto/cerrado).
   La Mobile API no lo usa.

---

## Tablas del flujo mobile

Uso por la Mobile API: **L** = lee · **E** = escribe.

### `telemetry` — puntos y eventos (L/E)

Particionada por rango mensual de `"timestamp"`. PK `(id, "timestamp")`.

| Columna | Tipo | Notas | Origen en el payload |
|---|---|---|---|
| id ! | uuid | default `uuid_generate_v4()` | — |
| tenant_id ! | uuid | sin FK | key → tenant |
| vehicle_id ! | uuid | sin FK | `Asset` (patente) → vehicles.id |
| avl_user_id ! | uuid | sin FK | key → avl_users.id |
| timestamp ! | timestamptz | CHECK 2020–2035; clave de partición | `Date` |
| latitude ! | double precision | | `Latitude` |
| longitude ! | double precision | | `Longitude` |
| odometer_km | double precision | no la usa la app | — |
| speed_kmh | real | | `Speed` (km/h) |
| altitude_meters | real | la app no la envía | — |
| battery_pct | real | batería del teléfono | `Battery` |
| temperature_c | real | no la usa la app | — |
| humidity_pct | real | no la usa la app | — |
| heading_degrees | smallint | 0..359 | `Course` |
| ignition | boolean | inferida en la app | `Ignition` (1/0) |
| is_duplicate ! | boolean | default false | — |
| direction_label | varchar(10) | no la usa la app | — |
| provider_code | varchar(50) | código de evento o NULL | `Code` |
| event_type | varchar(100) | NULL desde mobile (motor de la web) | — |
| location | geography(Point,4326) | la completa `trg_telemetry_fill_location` | — |
| raw_payload ! | jsonb | **payload completo**, incluido `Meta` | todo |

Índices: `idx_telemetry_vehicle_time (vehicle_id, timestamp desc)` ·
`idx_telemetry_tenant_time (tenant_id, timestamp desc)` ·
`idx_telemetry_provider_evento (provider_code, timestamp desc) where provider_code is not null` ·
`telemetry_mobile_dedupe` · `telemetry_hub_dedupe` (ver arriba).
Triggers: `trg_telemetry_fill_location` (fn_fill_location),
`trg_motor_encolar` (fn_motor_encolar: encola al motor del SaaS solo si el
vehículo está en `motor_vehiculos_activos`).

Consultas útiles:
```sql
-- Metadata de un evento
select raw_payload->'Meta'->>'tipo' from telemetry where provider_code = 'MOB_CHKPT';
-- Puntos de presencia (heartbeat)
select * from telemetry where raw_payload->'Meta'->>'heartbeat' = 'true';
-- Solo filas de la app
select * from telemetry where raw_payload ? 'MobileCode';
```

### `trips` — viajes (L/E)

| Columna | Tipo | Notas | Lo escribe la API |
|---|---|---|---|
| id ! | uuid | PK | — |
| tenant_id ! | uuid | FK tenants | sí |
| created_by_user_id ! | uuid | FK users | usuario `mobile@system.rusertech` |
| vehicle_id | uuid | FK vehicles | sí |
| driver_id | uuid | FK drivers | sí |
| operation_id, route_id, carrier_id, device_id | uuid | FKs | no |
| origin_name / destination_name | varchar(300) | | no |
| origin_address / destination_address | varchar(500) | | sí |
| origin_lat/lng, destination_lat/lng | numeric(10,7) | | sí |
| planned_start ! / planned_end ! | timestamptz | | now() / now()+horas |
| actual_start / actual_end | timestamptz | | al crear / al cerrar |
| planned_route_geojson | jsonb | | no |
| corridor_meters ! | integer | default 500 | no (default) |
| criticality ! | varchar(20) | default 'normal' | no (default) |
| reinforced_monitoring ! | boolean | default false | no (default) |
| status ! | varchar(30) | default 'BORRADOR' | EN_CURSO → FINALIZADO |
| cancel_reason | text | | no |
| notes | text | | "Carga: X. " + notas |
| vehicle_changes_count ! / driver_changes_count ! | smallint | sin escritor (comentario en la base) | no |
| created_at ! / updated_at ! | timestamptz | | default |
| name ! | varchar(300) | | "Viaje móvil PATENTE dd/MM HH:mm" |
| trip_code | varchar(100) | lo asigna `trg_trips_asignar_trip_code` | no |
| origin_location_id / destination_location_id | uuid | FK saved_locations | no |
| metadata_json | jsonb | | duración asumida si no se declaró |
| driver_state | varchar(30) | CHECK en_route / stopped_waypoint / stopped_authorized / stopped_sanitary | sí |
| trip_type ! | varchar(20) | CHECK planned / free; default planned | no (queda planned) |

Índices: `trips_one_in_progress_per_vehicle` único `(vehicle_id) where status in ('EN_CURSO','in_progress')`
· `uq_trips_tenant_trip_code`. Triggers: `trg_trips_asignar_trip_code`,
`trg_motor_viaje_cerrado`.

### `trip_events` — eventos dentro de un viaje (E)

Solo se crea si el punto trae `Code` **y** un `TripId` válido del tenant.
Eventos del Seguimiento Libre van solo a `telemetry` (`trip_id` es NOT NULL).

| Columna | Tipo | Notas |
|---|---|---|
| id ! | uuid | PK |
| trip_id ! | uuid | FK trips |
| tenant_id ! | uuid | FK tenants |
| event_type ! | varchar(100) | el código `MOB_` |
| severity ! | varchar(20) | critical (MOB_SOS), warning (MOB_STOP), info (resto) |
| timestamp ! | timestamptz | `Date` del payload |
| latitude / longitude | numeric(10,7) | |
| location | geography | la completa `trg_trip_events_fill_location` |
| metadata_json ! | jsonb | el `raw_payload` completo (la Meta está en `metadata_json->'Meta'`) |

### `trip_attachments` — fotos de carga (E)

| Columna | Tipo | Notas |
|---|---|---|
| id ! | uuid | PK |
| tenant_id ! | uuid | FK |
| trip_id | uuid | FK trips; NULL si se sacó fuera de un viaje |
| vehicle_id ! | uuid | FK vehicles |
| driver_document | varchar(50) | DNI |
| type ! | varchar(50) | categoría (ej. OTHER) |
| notes | text | |
| latitude / longitude | double precision | |
| storage_path ! | text | `{tenant_id}/{PATENTE}/{yyyy-MM}/{uuid}.jpg` en el bucket privado `cargo-photos` |
| created_at ! | timestamptz | |

### `mobile_activation_codes` — códigos de alta del conductor (L/E)

| Columna | Tipo | Notas |
|---|---|---|
| id ! | uuid | PK |
| tenant_id ! | uuid | FK |
| driver_id ! | uuid | FK drivers |
| vehicle_id | uuid | FK vehicles |
| code_hash / code_prefix | varchar | no los usa la Mobile API |
| activation_code | varchar(20) | código legible; único por tenant mientras no esté revocado |
| expires_at ! | timestamptz | vigencia |
| used_at | timestamptz | primer login exitoso (lo escribe la API) |
| revoked_at | timestamptz | revocación |
| created_by ! | uuid | FK users |
| created_at ! | timestamptz | |

### `mobile_login_attempts` — auditoría y rate limit del login (E)

`document_id` ! varchar(20) · `plate` ! varchar(10) · `ip_address` ! varchar(45)
· `success` ! boolean · `failure_reason` varchar(50)
(invalid_code / identity_mismatch / avl_disabled / rate_limited /
invalid_payload / tenant_misprovisioned) · `user_agent` text · `created_at` !.
Índices por `(document_id, plate, created_at)` y `(ip_address, created_at)`.

### `tenant_mobile_config` — configuración operativa por tenant (L)

PK `tenant_id`. Todas smallint NOT NULL con CHECK de rango:
`heartbeat_interval_minutes` (5; 1–120) · `stop_threshold_minutes` (5; 1–120)
· `interval_moving_seconds` (5; 1–300) · `interval_idle_seconds` (30; 1–600)
· `min_displacement_meters` (10; 0–500) · `max_accuracy_meters` (50; 5–1000)
· `auto_resume_minutes` (3; 1–60) · `updated_at`.
El login la devuelve en camelCase (`config`).

### `mobile_alert_channels` — destinos de avisos (L)

`channel_type` ! (CHECK email / webhook) · `target` ! (email o URL) ·
`secret` (HMAC del webhook) · `notify_codes` ! text[] (default `{MOB_SOS}`)
· `is_active` !. Operaciones (`RUSERTECH_OPS_EMAIL`) recibe copia de todo
código que escuche algún canal, y siempre del SOS.

## Tablas maestras que la API lee

| Tabla | Columnas que usa la API | Notas para el HUB |
|---|---|---|
| `tenants` | id | `slug` único (el piloto es `demo`) |
| `avl_users` | id, tenant_id, user_avl_code, api_key, is_active | `api_key` única; `(tenant_id, user_avl_code)` único; tiene datos del proveedor (`provider_*`) y `last_data_at` |
| `vehicles` | id, tenant_id, plate, is_blocked, block_reason, avl_user_id | `(tenant_id, plate)` único; **`hub_asset_id`** para el HUB; `avl_user_id` = fuente asignada (su `is_active=false` bloquea el login: 403) |
| `drivers` | id, tenant_id, document | `document` nullable; `status` active/suspended |
| `users` | id (usuario de sistema) | `mobile@system.rusertech` firma los viajes de la app |

## Otras tablas presentes (no las toca la Mobile API)

Motor del SaaS: `motor_*` (cola, estado por vehículo, catálogos),
`trip_conditions`, `trip_tracking_state`, `trip_state_history`,
`no_signal_zones`, `tenant_engine_config`. Monitoreo y reglas:
`event_logs`, `event_rules`, `geofences`, `route_geofences`, `routes`,
`control_zones`. HUB y dispositivos: `avl_event_dictionary`, `devices`,
`position_forwarders`, `sensor_configs`. Además: `carriers`, `operations`,
`saved_locations`, `trip_summary`, `outbox_messages`,
`notification_channels`, permisos de usuarios y huella de carbono.


## Esquema v2 (06/12/2026)

Aplicado en producción: `tenant_mail_settings`, `mobile_alert_log`, `mobile_messages`, `mobile_quick_replies`, `mobile_activation_codes.profile` y `tenant_mobile_config.dead_man_*`. Detalle y motivos en `docs/ESQUEMA_PROPUESTO.md` (solo en el repo de la API). Todavía no los usa ningún endpoint.

## Activación por teléfono y autorización por viaje (contrato 1.2.0)

Lo que necesitan los métodos 12 a 16 de `METODOS_APP.md`. **La parte de activación (CUIT, solicitudes, teléfonos e intentos) se aplicó en producción el 08/12/2026** con `sql/2026-12-07_activacion_F2.sql` (autorizado por Gustavo; reversión en `..._reversion.sql`, CUIT de prueba de `demo` en `..._datos_prueba.sql`). Las columnas de autorización por viaje en `mobile_activation_codes` y `fn_mobile_generar_codigo_viaje` **se aplicaron el 08/12/2026** con `sql/2026-12-08_autorizacion_F3.sql` (reversión en `..._reversion.sql`). La API no crea esquema (regla 9). Todo es aditivo: ninguna columna ni tabla actual cambia de significado y la app 1.1.x sigue funcionando con `login`. Diseño completo en `PLAN_ACTIVACION_Y_AUTORIZACION.md` (carpeta de auditoría).

| Cambio | Para qué |
|---|---|
| `tenants.cuit` varchar(11), único, CHECK 11 dígitos (aplicado) | El chofer se identifica con el CUIT de la empresa: así se resuelve el tenant en la activación. La API además valida el dígito verificador (módulo 11). |
| Tabla nueva `mobile_activation_requests` (aplicada) | Una fila por solicitud de activación (`requestID`): instalación, DNI, nombre, CUIT, estado `pending` / `approved` / `rejected` / `expired`, quién la revisó y cuándo, vencimiento (72 h), contador de consultas por minuto. Una sola pendiente por instalación. RLS activado sin políticas: solo el servidor. |
| Tabla nueva `mobile_devices` | Un teléfono activado: tenant, conductor, instalación, `token_hash` (sha256 del `deviceToken`; el token nunca se guarda en claro), estado `active` / `revoked`, `last_seen_at`, versión de la app. Un solo teléfono activo por conductor y tenant. Aplicada; se crea con `mobile_approve_activation()` (si el conductor ya tiene uno activo, falla salvo `p_reemplazar => true`), se da de baja con `mobile_revoke_device()`. |
| `mobile_activation_codes` + `operation_type` (`trip` / `free`), `trip_id`, `device_id`, `redeemed_at`, `closed_at` (aplicado; índice `uq_autorizacion_abierta_por_device`, función `fn_mobile_generar_codigo_viaje`) | El código de viaje reutiliza la tabla de códigos que ya genera la web. Las filas con `operation_type` nulo son los códigos de `login` de la 1.1.x. Una sola autorización abierta por teléfono. El código es **único por tenant** (`uq_activation_code_por_tenant`), así que el canje lo busca dentro del tenant del teléfono. `profile` (esquema v2) define camión o custodia por viaje. |
| `mobile_login_attempts` + `installation_id` y `attempt_kind` (aplicado) | El rate limit de la activación y del canje reutiliza la auditoría del login. `attempt_kind`: nulo = login, `activate`, `trip_code`. El límite del login descarta los motivos `activate_*`. |

Relación: `tenants ← mobile_devices → drivers`; cada autorización (`mobile_activation_codes`) apunta a teléfono, conductor, vehículo y viaje. El historial completo queda en las tres tablas: solicitudes, altas y bajas de teléfonos, y cada canje con su cierre.
