-- =====================================================================
-- REVERSIÓN de sql/2026-12-07_activacion_F2.sql
--
-- DESTRUCTIVA: borra todas las solicitudes de activación y los teléfonos
-- activados (sus credenciales dejan de existir). Correr solo con el código
-- de activate de la API ya revertido o sin desplegar: si no, POST y GET de
-- /mobile/activate pasan a dar 500.
--
-- Cuando F2-viajes agregue mobile_activation_codes.device_id (FK a
-- mobile_devices), esta reversión tiene que soltar antes esa FK.
-- =====================================================================

-- ORDEN: con F3 aplicado, primero 2026-12-08_autorizacion_F3_reversion.sql
-- (mobile_activation_codes.device_id apunta a mobile_devices).
begin;
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'mobile_activation_codes'
                and column_name = 'device_id') then
    raise exception 'F3 sigue aplicado: correr primero 2026-12-08_autorizacion_F3_reversion.sql';
  end if;
end $$;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

drop function if exists mobile_revoke_device(uuid, text);
drop function if exists mobile_reject_activation(uuid, text, uuid);
drop function if exists mobile_approve_activation(uuid, uuid, uuid, boolean);

-- Las dos juntas: tienen FK cruzadas (request.device_id ↔ device.request_id).
drop table if exists mobile_devices, mobile_activation_requests;

alter table mobile_login_attempts drop constraint if exists mobile_login_attempts_kind;
alter table mobile_login_attempts drop column if exists attempt_kind;
alter table mobile_login_attempts drop column if exists installation_id;

drop index if exists uq_tenants_cuit;
alter table tenants drop constraint if exists tenants_cuit_formato;
alter table tenants drop column if exists cuit;

commit;
