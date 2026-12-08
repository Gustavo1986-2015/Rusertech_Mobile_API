-- =====================================================================
-- F3: autorización por viaje (contrato 1.2.0, métodos 14 a 16).
--
-- Aditivo: los códigos de login de la 1.1.x (operation_type nulo) siguen
-- igual. Un código de viaje es una fila de mobile_activation_codes con
-- operation_type 'trip' o 'free'; al canjearlo queda atada al teléfono
-- (device_id) y abierta hasta closed_at.
-- Reversión: 2026-12-08_autorizacion_F3_reversion.sql
--
-- ORDEN (el login y el health de la API leen operation_type):
--   ida:    primero este SQL, después el push/deploy de la API;
--   vuelta: primero redeploy de la API anterior (6d49639), después la reversión.
-- =====================================================================
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

alter table mobile_activation_codes
  add column if not exists operation_type varchar(10),
  add column if not exists trip_id uuid references trips(id) on delete set null,
  add column if not exists device_id uuid references mobile_devices(id) on delete set null,
  add column if not exists redeemed_at timestamptz,
  add column if not exists closed_at timestamptz;

alter table mobile_activation_codes
  drop constraint if exists mobile_activation_codes_operation_type,
  drop constraint if exists mobile_activation_codes_cierre_tras_canje,
  drop constraint if exists mobile_activation_codes_canje_solo_viaje,
  add constraint mobile_activation_codes_operation_type
    check (operation_type is null or operation_type in ('trip', 'free')),
  add constraint mobile_activation_codes_cierre_tras_canje
    check (closed_at is null or redeemed_at is not null),
  -- Un código de login (operation_type nulo) nunca se canjea ni lleva viaje.
  add constraint mobile_activation_codes_canje_solo_viaje
    check (operation_type is not null
           or (redeemed_at is null and trip_id is null and device_id is null));

-- Una sola autorización abierta por teléfono (la base es la autoridad).
create unique index if not exists uq_autorizacion_abierta_por_device
  on mobile_activation_codes (device_id)
  where redeemed_at is not null and closed_at is null;

-- FK de trip_id: sin índice, cada delete en trips recorre la tabla.
create index if not exists ix_activation_codes_trip
  on mobile_activation_codes (trip_id)
  where trip_id is not null;

-- Búsqueda de las autorizaciones de un teléfono (ingesta y cierre).
create index if not exists ix_activation_codes_device
  on mobile_activation_codes (device_id)
  where device_id is not null;

-- ---------------------------------------------------------------------
-- Baja o reemplazo del teléfono: sus autorizaciones abiertas se cierran y el
-- viaje vinculado (del mismo conductor) se finaliza. Sin esto quedarían
-- abiertas para siempre: el teléfono nuevo no puede cerrarlas (404).
-- Cubre mobile_revoke_device y el reemplazo de mobile_approve_activation.
-- ---------------------------------------------------------------------
create or replace function fn_mobile_cerrar_autorizaciones_de_baja()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  with cerradas as (
    update mobile_activation_codes
       set closed_at = now()
     where device_id = new.id
       and redeemed_at is not null and closed_at is null
    returning trip_id, driver_id
  )
  update trips t
     set status = 'FINALIZADO', actual_end = now(), driver_state = null
    from cerradas c
   where t.id = c.trip_id and t.driver_id = c.driver_id
     and t.status in ('EN_CURSO', 'in_progress');
  return new;
end;
$$;

drop trigger if exists trg_mobile_devices_baja_cierra_autorizaciones on mobile_devices;
create trigger trg_mobile_devices_baja_cierra_autorizaciones
  after update of status on mobile_devices
  for each row
  when (old.status = 'active' and new.status = 'revoked')
  execute function fn_mobile_cerrar_autorizaciones_de_baja();

revoke execute on function fn_mobile_cerrar_autorizaciones_de_baja() from public;

-- ---------------------------------------------------------------------
-- Genera un código de viaje o de seguimiento libre. Lo usa el operador por
-- SQL hasta que exista la web (F6). Devuelve el id y el código en claro.
--   select * from fn_mobile_generar_codigo_viaje(
--     '<tenant_id>', '<driver_id>', '<vehicle_id>', 'trip');
-- ---------------------------------------------------------------------
create or replace function fn_mobile_generar_codigo_viaje(
  p_tenant_id uuid,
  p_driver_id uuid,
  p_vehicle_id uuid,
  p_operation_type text,
  p_profile text default 'truck',
  p_trip_id uuid default null,
  p_horas integer default 24,
  p_created_by uuid default null
) returns table (authorization_id uuid, codigo text)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_alfabeto constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_codigo text;
  v_creador uuid := p_created_by;
  v_id uuid;
  i integer;
  intento integer := 0;
begin
  -- Con null, "not in" da null y no saltaría: se crearía un código de login.
  if p_operation_type is null or p_operation_type not in ('trip', 'free') then
    raise exception 'p_operation_type debe ser trip o free';
  end if;
  if p_horas is null or p_horas < 1 or p_horas > 720 then
    raise exception 'p_horas debe estar entre 1 y 720';
  end if;
  if not exists (select 1 from drivers where id = p_driver_id and tenant_id = p_tenant_id) then
    raise exception 'El conductor no es de este tenant';
  end if;
  if not exists (select 1 from vehicles where id = p_vehicle_id and tenant_id = p_tenant_id) then
    raise exception 'El vehículo no es de este tenant';
  end if;
  if p_trip_id is not null and not exists (
       select 1 from trips where id = p_trip_id and tenant_id = p_tenant_id
                             and vehicle_id = p_vehicle_id
                             and status not in ('FINALIZADO', 'CANCELADO', 'completed', 'cancelled')) then
    raise exception 'El viaje no es de este tenant y vehículo, o ya terminó';
  end if;
  if p_operation_type = 'free' and p_trip_id is not null then
    raise exception 'Un código free no lleva viaje cargado (el canje lo crea)';
  end if;
  if p_created_by is not null and not exists (
       select 1 from users where id = p_created_by and tenant_id = p_tenant_id) then
    raise exception 'p_created_by no es un usuario de este tenant';
  end if;
  if v_creador is null then
    select id into v_creador from users
     where tenant_id = p_tenant_id and email = 'mobile@system.rusertech' limit 1;
    if v_creador is null then
      raise exception 'Falta el usuario de sistema mobile@system.rusertech en el tenant';
    end if;
  end if;

  loop
    intento := intento + 1;
    v_bytes := extensions.gen_random_bytes(8);
    v_codigo := '';
    for i in 0..7 loop
      v_codigo := v_codigo || substr(v_alfabeto, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    begin
      insert into mobile_activation_codes
        (tenant_id, driver_id, vehicle_id, activation_code, expires_at, created_by,
         profile, operation_type, trip_id)
      values
        (p_tenant_id, p_driver_id, p_vehicle_id, v_codigo,
         now() + make_interval(hours => p_horas), v_creador,
         p_profile, p_operation_type, p_trip_id)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if intento >= 5 then raise; end if;
    end;
  end loop;

  authorization_id := v_id;
  codigo := v_codigo;
  return next;
end;
$$;

revoke execute on function fn_mobile_generar_codigo_viaje(uuid, uuid, uuid, text, text, uuid, integer, uuid)
  from public;
do $$
begin
  -- En el servidor propio estos roles de Supabase no existen.
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function fn_mobile_generar_codigo_viaje(uuid, uuid, uuid, text, text, uuid, integer, uuid) from anon';
    execute 'revoke execute on function fn_mobile_cerrar_autorizaciones_de_baja() from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke execute on function fn_mobile_generar_codigo_viaje(uuid, uuid, uuid, text, text, uuid, integer, uuid) from authenticated';
    execute 'revoke execute on function fn_mobile_cerrar_autorizaciones_de_baja() from authenticated';
  end if;
end $$;

commit;
