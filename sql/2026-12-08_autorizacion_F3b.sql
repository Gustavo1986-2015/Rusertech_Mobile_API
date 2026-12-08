-- =====================================================================
-- F3b: ajustes de la revisión externa de F3 (08/12/2026). Aditivo.
--  1. fn_mobile_generar_codigo_viaje: un viaje cargado por la web tiene que
--     estar PROGRAMADO o EN_CURSO y ser del mismo conductor (o sin conductor).
--  2. mobile_close_authorization: el operador cierra una autorización abierta
--     (teléfono perdido, viaje cerrado en la web) sin dar de baja el teléfono.
-- Requiere F3 aplicado. Reversión: 2026-12-08_autorizacion_F3b_reversion.sql
-- =====================================================================
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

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
  -- Viaje cargado por la web: programado o en curso, de este vehículo y de
  -- este conductor (o todavía sin conductor; el canje lo completa).
  if p_trip_id is not null and not exists (
       select 1 from trips where id = p_trip_id and tenant_id = p_tenant_id
                             and vehicle_id = p_vehicle_id
                             and status in ('PROGRAMADO', 'EN_CURSO', 'in_progress')
                             and (driver_id is null or driver_id = p_driver_id)) then
    raise exception 'El viaje no es de este vehículo y conductor, o no está programado ni en curso';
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

-- ---------------------------------------------------------------------
-- Cierre por el operador. Misma lógica que el trigger de baja: cierra la
-- autorización y finaliza su viaje en curso si es del mismo conductor. El
-- teléfono se entera en su próxima consulta (active → null). Devuelve true
-- si la cerró, false si ya estaba cerrada o no se canjeó.
--   select mobile_close_authorization('<authorization_id>', 'Teléfono perdido');
-- ---------------------------------------------------------------------
create or replace function mobile_close_authorization(p_id uuid, p_reason text)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_trip uuid;
  v_driver uuid;
begin
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'El motivo es obligatorio';
  end if;
  update mobile_activation_codes
     set closed_at = now()
   where id = p_id and redeemed_at is not null and closed_at is null
  returning trip_id, driver_id into v_trip, v_driver;
  if not found then
    return false;
  end if;
  if v_trip is not null then
    update trips
       set status = 'FINALIZADO', actual_end = now(), driver_state = null,
           metadata_json = coalesce(metadata_json, '{}'::jsonb)
                           || jsonb_build_object('cierre_operador', left(trim(p_reason), 200))
     where id = v_trip and driver_id = v_driver
       and status in ('EN_CURSO', 'in_progress');
  end if;
  return true;
end;
$$;

revoke execute on function mobile_close_authorization(uuid, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function mobile_close_authorization(uuid, text) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke execute on function mobile_close_authorization(uuid, text) from authenticated';
  end if;
end $$;

commit;
