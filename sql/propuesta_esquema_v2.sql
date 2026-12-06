-- =============================================================================
-- Esquema v2 del flujo mobile — APLICADO en producción el 06/12/2026.
--
-- La base es del SaaS y la comparte con la web (regla 9 del CLAUDE.md): la API
-- no crea tablas. Este script se revisa, lo aprueba Gustavo y lo aplica quien
-- administre la base (en la base real y en sql/schema_local.sql).
--
-- Todo es ADITIVO: tablas nuevas y columnas nuevas (con default o nulas).
-- Sin borrados en cascada: mensajes y avisos son evidencia; borrar un cliente o
-- un vehículo con historial falla a propósito (restrict). Nada existente
-- cambia de tipo ni se borra, así que la API y la app actuales siguen
-- funcionando con o sin este script aplicado.
--
-- Detalle y motivos: docs/ESQUEMA_PROPUESTO.md
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Correo por cliente (tenant): remitente propio y, opcional, SMTP propio.
--    Sin fila → se usa el remitente y el SMTP globales (env vars del servidor).
-- -----------------------------------------------------------------------------
create table if not exists tenant_mail_settings (
  tenant_id            uuid primary key references tenants(id) on delete restrict,
  from_name            varchar(120) not null,          -- "Logística Pérez - Alertas"
  from_email           varchar(254) not null,          -- alertas@logisticaperez.com
  reply_to             varchar(254),                   -- a dónde van las respuestas
  -- SMTP propio del cliente (opcional). Null = SMTP global de Rusertech.
  smtp_host            varchar(253),
  smtp_port            integer check (smtp_port in (25, 465, 587, 2525)),
  smtp_secure          boolean not null default false, -- true = TLS directo (465)
  smtp_user            varchar(254),
  -- Contraseña CIFRADA por la API (AES-256-GCM con MAIL_SECRET_KEY, que vive
  -- solo en el servidor). Nunca en texto plano.
  smtp_pass_encrypted  text,
  is_active            boolean not null default true,
  -- Última prueba de envío exitosa (la pantalla de admin la muestra).
  verified_at          timestamptz,
  updated_at           timestamptz not null default now(),
  check (smtp_host is null or (smtp_port is not null and smtp_user is not null))
);

-- Registro de cada aviso despachado (email o webhook): responde "¿le llegó el
-- email al operador?" sin depender de los logs del servidor.
create table if not exists mobile_alert_log (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict,
  vehicle_id   uuid references vehicles(id) on delete set null,
  event_code   varchar(40) not null,                   -- MOB_SOS, MOB_STOP, ...
  event_time   timestamptz not null,                   -- hora del evento (GPS)
  channel_type varchar(10) not null check (channel_type in ('email', 'webhook')),
  target       text not null,
  status       varchar(10) not null check (status in ('sent', 'failed')),
  error        text,
  -- Demora entre la hora del evento y el envío del aviso: si el teléfono
  -- estuvo sin red, se ve acá (y el email lo dice).
  delay_seconds integer,
  created_at   timestamptz not null default now()
);
create index if not exists mobile_alert_log_tenant_time
  on mobile_alert_log (tenant_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 2. Mensajes operador ↔ conductor (chat), sin servicios pagos.
--    La app los consulta en cada sincronización (polling); más adelante se
--    puede sumar Firebase Cloud Messaging (gratuito) para que lleguen al
--    instante. El conductor responde solo con el vehículo detenido.
-- -----------------------------------------------------------------------------
create table if not exists mobile_messages (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete restrict,
  vehicle_id        uuid not null references vehicles(id) on delete restrict,
  driver_id         uuid references drivers(id) on delete set null,
  trip_id           uuid references trips(id) on delete set null,
  direction         varchar(12) not null check (direction in ('to_driver', 'to_operator')),
  -- Quién escribió del lado web (users.id). Null cuando escribe el conductor.
  sender_user_id    uuid references users(id) on delete set null,
  kind              varchar(12) not null default 'text'
                      check (kind in ('text', 'quick_reply', 'system')),
  body              text not null check (char_length(body) between 1 and 1000),
  -- Idempotencia del lado app: el mismo mensaje reenviado no se duplica.
  client_message_id varchar(64),
  created_at        timestamptz not null default now(),
  delivered_at      timestamptz,                       -- la app lo descargó
  read_at           timestamptz                        -- el destinatario lo abrió
);
create index if not exists mobile_messages_vehicle_time
  on mobile_messages (vehicle_id, created_at desc);
create unique index if not exists mobile_messages_client_dedupe
  on mobile_messages (vehicle_id, client_message_id)
  where client_message_id is not null;

-- Respuestas rápidas por cliente ("Llegando", "Demorado", "Llamame"): el
-- conductor contesta con un toque, sin escribir.
create table if not exists mobile_quick_replies (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict,
  label      varchar(60) not null,
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 3. Perfil del conductor: camión o custodia ("dos mundos").
--    Lo define el código de activación: la misma persona puede hacer un turno
--    de camión y otro de custodia con códigos distintos. El login lo devuelve
--    y la app arma la pantalla según el perfil.
-- -----------------------------------------------------------------------------
alter table mobile_activation_codes
  add column if not exists profile varchar(10) not null default 'truck'
    check (profile in ('truck', 'custody'));

-- -----------------------------------------------------------------------------
-- 4. Custodia: hombre muerto (check-in periódico) en la config operativa.
--    Null = desactivado. Viaja en el login junto con los 7 parámetros actuales.
-- -----------------------------------------------------------------------------
alter table tenant_mobile_config
  add column if not exists dead_man_interval_minutes integer
    check (dead_man_interval_minutes between 5 and 240),
  add column if not exists dead_man_grace_seconds integer not null default 120
    check (dead_man_grace_seconds between 30 and 900);

-- -----------------------------------------------------------------------------
-- Sin tabla (a propósito):
--  - PIN de coacción: lo define el custodio en el teléfono y se guarda ahí
--    (hash). El servidor solo recibe el evento MOB_DURESS. Tiene que funcionar
--    sin red, en el peor momento.
--  - Watchdog de silencio: la última posición ya está en telemetry; el aviso
--    se registra como evento MOB_SILENCE y en mobile_alert_log.
--  - Fotos en servidor propio: trip_attachments.storage_path no cambia; solo
--    cambia dónde se guarda el archivo (docs/SERVIDOR_PROPIO.md).
-- -----------------------------------------------------------------------------
