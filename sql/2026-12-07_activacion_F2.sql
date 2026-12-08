-- =====================================================================
-- F2 (parte de activación) — Activación del teléfono por solicitud
-- Fecha: 07/12/2026. Aplicación autorizada por Gustavo en el chat.
--
-- Qué agrega (todo ADITIVO: no borra ni cambia nada existente):
--   1. tenants.cuit (11 dígitos, único) y el CUIT de prueba del tenant demo.
--   2. mobile_activation_requests: una fila por solicitud (requestID).
--   3. mobile_devices: teléfonos aprobados, con el sha256 de su credencial.
--   4. mobile_login_attempts.installation_id y attempt_kind: límite y
--      auditoría por instalación, sin mezclar los intentos de activación
--      con el límite por IP del login.
--   5. Funciones de administración mientras no exista la UI web (F6):
--        mobile_approve_activation(request_id, driver_id, reviewed_by, reemplazar)
--        mobile_reject_activation(request_id, reason, reviewed_by)
--        mobile_revoke_device(device_id, reason)
--
-- Qué NO incluye: las columnas de autorización por viaje en
-- mobile_activation_codes (F2 de trip-authorizations). Esperan los ⚠️ 3, 4
-- y 5 de la auditoría F1.
--
-- El CUIT de prueba del tenant demo va aparte:
--   sql/2026-12-07_activacion_F2_datos_prueba.sql
-- Reversión: sql/2026-12-07_activacion_F2_reversion.sql
--
-- Se corre entero, en una transacción. Si algo falla, no queda nada a medias.
-- Si falla por lock_timeout (alguien tiene tomada una tabla), reintentar más
-- tarde: no quedó nada aplicado.
-- =====================================================================

begin;

-- No esperar bloqueos largos: mientras espera, la web y el login quedarían
-- encolados detrás de este ALTER.
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- ---------------------------------------------------------------------
-- 1. CUIT de la empresa cliente
-- ---------------------------------------------------------------------
alter table tenants add column if not exists cuit varchar(11);

alter table tenants drop constraint if exists tenants_cuit_formato;
alter table tenants add constraint tenants_cuit_formato
  check (cuit is null or cuit ~ '^[0-9]{11}$');

create unique index if not exists uq_tenants_cuit
  on tenants (cuit) where cuit is not null;

-- ---------------------------------------------------------------------
-- 2. Solicitudes de activación (historial completo)
-- ---------------------------------------------------------------------
create table if not exists mobile_activation_requests (
  id                     uuid primary key default gen_random_uuid(),  -- requestID
  tenant_id              uuid not null references tenants(id),        -- resuelto por tenants.cuit
  installation_id        varchar(64) not null,                        -- fcmUser
  document               varchar(20) not null,                        -- documentID
  full_name              varchar(200) not null,                       -- name
  company_cuit           varchar(11) not null
                         check (company_cuit ~ '^[0-9]{11}$'),        -- tenantID (CUIT)
  status                 varchar(10) not null default 'pending'
                         check (status in ('pending','approved','rejected','expired')),
  driver_id              uuid references drivers(id) on delete set null, -- lo fija el operador al aprobar
  device_id              uuid,                                        -- teléfono creado al aprobar
  reviewed_by            uuid references users(id) on delete set null,
  reviewed_at            timestamptz,
  reject_reason          text,
  expires_at             timestamptz not null default now() + interval '72 hours',
  last_polled_at         timestamptz,
  poll_window_started_at timestamptz,                                 -- límite de consultas por minuto
  poll_count             integer not null default 0,
  app_version            varchar(20),
  created_at             timestamptz not null default now(),
  -- Cada estado con sus datos: una aprobación sin teléfono dejaría al
  -- conductor en 404 sin explicación; un rechazo sin motivo, sin saber qué pasó.
  constraint mobile_activation_requests_aprobada_completa
    check (status <> 'approved' or device_id is not null),
  constraint mobile_activation_requests_rechazo_con_motivo
    check (status <> 'rejected' or reject_reason is not null)
);

-- Una sola solicitud pendiente por instalación (la API la devuelve de nuevo).
create unique index if not exists uq_activation_pending_por_instalacion
  on mobile_activation_requests (installation_id) where status = 'pending';

-- Límite de 3 solicitudes nuevas por instalación por hora.
create index if not exists ix_activation_requests_instalacion_fecha
  on mobile_activation_requests (installation_id, created_at);

-- Bandeja del operador: pendientes por tenant.
create index if not exists ix_activation_requests_tenant_estado
  on mobile_activation_requests (tenant_id, status, created_at);

-- ---------------------------------------------------------------------
-- 3. Teléfonos activados
-- ---------------------------------------------------------------------
create table if not exists mobile_devices (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id),
  driver_id       uuid not null references drivers(id),
  installation_id varchar(64) not null,                               -- fcmUser
  request_id      uuid references mobile_activation_requests(id),     -- solicitud que lo creó
  token_hash      varchar(64) unique
                  check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$'), -- sha256 del deviceToken; nulo hasta la primera entrega
  status          varchar(10) not null default 'active'
                  check (status in ('active','revoked')),
  activated_at    timestamptz not null default now(),
  revoked_at      timestamptz,
  revoked_reason  text,
  last_seen_at    timestamptz,                                        -- primera y última llamada con Bearer (F3)
  app_version     varchar(20),
  constraint mobile_devices_baja_con_fecha
    check (status <> 'revoked' or revoked_at is not null)
);

-- Una solicitud crea como mucho un teléfono.
create unique index if not exists uq_device_por_solicitud
  on mobile_devices (request_id) where request_id is not null;

-- Un teléfono activo por conductor y tenant: aprobar otro da de baja el anterior.
create unique index if not exists uq_device_activo_por_conductor
  on mobile_devices (tenant_id, driver_id) where status = 'active';

alter table mobile_activation_requests
  drop constraint if exists mobile_activation_requests_device_fk;
alter table mobile_activation_requests
  add constraint mobile_activation_requests_device_fk
  foreign key (device_id) references mobile_devices(id);

-- ---------------------------------------------------------------------
-- 4. Intentos: instalación que pidió la activación
-- ---------------------------------------------------------------------
-- attempt_kind: nulo = login (todas las filas de hoy y la API 1.1.x);
-- 'activate' = POST /mobile/activate; 'trip_code' queda para el canje de F3.
-- El límite por IP del login cuenta solo nulo/'login', y el de la
-- activación solo 'activate'. (El índice existente (ip_address, created_at)
-- cubre las dos consultas.)
alter table mobile_login_attempts add column if not exists installation_id varchar(64);
alter table mobile_login_attempts add column if not exists attempt_kind varchar(12);
alter table mobile_login_attempts drop constraint if exists mobile_login_attempts_kind;
alter table mobile_login_attempts add constraint mobile_login_attempts_kind
  check (attempt_kind is null or attempt_kind in ('login','activate','trip_code'));

-- ---------------------------------------------------------------------
-- 5. Funciones de administración (hasta que exista la UI web, F6)
-- ---------------------------------------------------------------------

-- Aprueba una solicitud pendiente y crea el teléfono.
--  - p_driver_id nulo: busca el conductor activo del tenant por documento
--    (sin puntos, guiones ni espacios). Si no hay exactamente uno, falla.
--  - Con p_driver_id, el documento de ese conductor tiene que coincidir con
--    el de la solicitud.
--  - Si el conductor ya tiene un teléfono activo, FALLA: alguien con su DNI,
--    su nombre y el CUIT (datos fáciles de conseguir) podría quedarse con su
--    credencial y dejar al teléfono real afuera. Para reemplazarlo a
--    propósito (cambió de teléfono), confirmar con el conductor y pasar
--    p_reemplazar => true: el anterior se da de baja.
-- Devuelve el id del teléfono (mobile_devices.id).
--
-- Uso: select mobile_approve_activation('<requestID>');
--      select mobile_approve_activation('<requestID>', p_reemplazar => true);
drop function if exists mobile_approve_activation(uuid, uuid, uuid);
create or replace function mobile_approve_activation(
  p_request_id  uuid,
  p_driver_id   uuid default null,
  p_reviewed_by uuid default null,
  p_reemplazar  boolean default false
) returns uuid
language plpgsql
set search_path = public, pg_temp
as $$
declare
  r          mobile_activation_requests%rowtype;
  v_driver   uuid;
  v_count    integer;
  v_device   uuid;
  v_doc      text;
  v_drv_doc  text;
begin
  select * into r from mobile_activation_requests where id = p_request_id for update;
  if not found then
    raise exception 'La solicitud % no existe', p_request_id;
  end if;
  if r.status <> 'pending' then
    raise exception 'La solicitud está en estado %, solo se aprueba una pendiente', r.status;
  end if;
  if r.expires_at < now() then
    raise exception 'La solicitud venció el %', r.expires_at;
  end if;

  -- Documento normalizado (sin puntos, guiones ni espacios). Uno vacío o
  -- sin números ("-", "S/N") no sirve para buscar: podría coincidir con un
  -- conductor cargado sin documento.
  v_doc := upper(regexp_replace(r.document, '[^0-9A-Za-z]', '', 'g'));

  if p_driver_id is not null then
    select upper(regexp_replace(coalesce(document, ''), '[^0-9A-Za-z]', '', 'g'))
      into v_drv_doc
      from drivers
     where id = p_driver_id and tenant_id = r.tenant_id;
    if not found then
      raise exception 'El conductor % no es del tenant de la solicitud', p_driver_id;
    end if;
    if v_drv_doc is distinct from v_doc then
      raise exception 'El documento del conductor (%) no coincide con el de la solicitud (%)',
        v_drv_doc, v_doc;
    end if;
    v_driver := p_driver_id;
  else
    if length(v_doc) < 6 or v_doc !~ '[0-9]' then
      raise exception 'El documento "%" no sirve para buscar al conductor: pasar p_driver_id', r.document;
    end if;
    select count(*), min(id::text)::uuid into v_count, v_driver from drivers
     where tenant_id = r.tenant_id
       and status = 'active'
       and document is not null
       and upper(regexp_replace(document, '[^0-9A-Za-z]', '', 'g')) = v_doc;
    if v_count = 0 then
      raise exception 'No hay conductor activo con documento % en el tenant: crearlo o pasar p_driver_id', r.document;
    elsif v_count > 1 then
      raise exception 'Hay % conductores activos con documento %: pasar p_driver_id', v_count, r.document;
    end if;
  end if;

  if exists (select 1 from mobile_devices
              where tenant_id = r.tenant_id and driver_id = v_driver and status = 'active') then
    if not p_reemplazar then
      raise exception 'El conductor ya tiene un teléfono activo. Confirmar con él y aprobar con p_reemplazar => true';
    end if;
    update mobile_devices
       set status = 'revoked',
           revoked_at = now(),
           revoked_reason = 'Reemplazado por la solicitud ' || p_request_id
     where tenant_id = r.tenant_id and driver_id = v_driver and status = 'active';
  end if;

  insert into mobile_devices (tenant_id, driver_id, installation_id, request_id, app_version)
  values (r.tenant_id, v_driver, r.installation_id, r.id, r.app_version)
  returning id into v_device;

  update mobile_activation_requests
     set status = 'approved',
         driver_id = v_driver,
         device_id = v_device,
         reviewed_by = p_reviewed_by,
         reviewed_at = now()
   where id = r.id;

  return v_device;
end $$;

-- Rechaza una solicitud pendiente con un motivo que ve el conductor.
create or replace function mobile_reject_activation(
  p_request_id  uuid,
  p_reason      text,
  p_reviewed_by uuid default null
) returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_status varchar(10);
begin
  select status into v_status from mobile_activation_requests where id = p_request_id for update;
  if not found then
    raise exception 'La solicitud % no existe', p_request_id;
  end if;
  if v_status <> 'pending' then
    raise exception 'La solicitud está en estado %, solo se rechaza una pendiente', v_status;
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'El motivo es obligatorio (lo ve el conductor)';
  end if;

  update mobile_activation_requests
     set status = 'rejected',
         reject_reason = btrim(p_reason),
         reviewed_by = p_reviewed_by,
         reviewed_at = now()
   where id = p_request_id;
end $$;

-- Da de baja un teléfono. Con Bearer (F3) su credencial pasa a dar 403.
create or replace function mobile_revoke_device(
  p_device_id uuid,
  p_reason    text
) returns void
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update mobile_devices
     set status = 'revoked',
         revoked_at = now(),
         revoked_reason = coalesce(nullif(btrim(p_reason), ''), 'Baja manual')
   where id = p_device_id and status = 'active';
  if not found then
    raise exception 'El teléfono % no existe o ya está dado de baja', p_device_id;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. Acceso: solo el servidor (rol postgres, que no pasa por RLS).
--    Hoy el esquema public no da permisos automáticos a anon/authenticated;
--    esto lo deja explícito por si cambia: la clave pública de Supabase no
--    lee solicitudes ni hashes, ni ejecuta las funciones de administración.
-- ---------------------------------------------------------------------
alter table mobile_activation_requests enable row level security;
alter table mobile_devices enable row level security;

revoke all on mobile_activation_requests, mobile_devices from public;
do $$
begin
  revoke execute on function mobile_approve_activation(uuid, uuid, uuid, boolean) from public;
  revoke execute on function mobile_reject_activation(uuid, text, uuid) from public;
  revoke execute on function mobile_revoke_device(uuid, text) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on mobile_activation_requests, mobile_devices from anon';
    execute 'revoke execute on function mobile_approve_activation(uuid, uuid, uuid, boolean), '
         || 'mobile_reject_activation(uuid, text, uuid), mobile_revoke_device(uuid, text) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on mobile_activation_requests, mobile_devices from authenticated';
    execute 'revoke execute on function mobile_approve_activation(uuid, uuid, uuid, boolean), '
         || 'mobile_reject_activation(uuid, text, uuid), mobile_revoke_device(uuid, text) from authenticated';
  end if;
end $$;

commit;

-- ---------------------------------------------------------------------
-- Verificación (solo lectura), después del commit:
--   select tablename, tableowner from pg_tables
--    where tablename in ('mobile_activation_requests','mobile_devices');  -- postgres
--   select count(*) from mobile_activation_requests;               -- 0
--   select count(*) from mobile_devices;                           -- 0
--   select proname from pg_proc where proname like 'mobile_%activation' or proname = 'mobile_revoke_device';
-- ---------------------------------------------------------------------
