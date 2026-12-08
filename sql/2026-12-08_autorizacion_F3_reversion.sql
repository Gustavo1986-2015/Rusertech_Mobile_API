-- Reversión de 2026-12-08_autorizacion_F3.sql. Borra los códigos de viaje
-- (operation_type no nulo) antes de quitar las columnas: sin ellas pasarían
-- a parecer códigos de login de la 1.1.x.
-- ORDEN: primero redeploy de la API anterior (6d49639), después esta reversión
-- (el login y el health nuevos leen operation_type).
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
drop trigger if exists trg_mobile_devices_baja_cierra_autorizaciones on mobile_devices;
drop function if exists fn_mobile_cerrar_autorizaciones_de_baja();
drop function if exists fn_mobile_generar_codigo_viaje(uuid, uuid, uuid, text, text, uuid, integer, uuid);
-- Los viajes en curso de autorizaciones abiertas se finalizan antes de borrar.
update trips t set status = 'FINALIZADO', actual_end = now(), driver_state = null
  from mobile_activation_codes mac
 where mac.trip_id = t.id and mac.redeemed_at is not null and mac.closed_at is null
   and t.driver_id = mac.driver_id and t.status in ('EN_CURSO', 'in_progress');
delete from mobile_activation_codes where operation_type is not null;
drop index if exists uq_autorizacion_abierta_por_device;
drop index if exists ix_activation_codes_device;
drop index if exists ix_activation_codes_trip;
alter table mobile_activation_codes
  drop constraint if exists mobile_activation_codes_operation_type,
  drop constraint if exists mobile_activation_codes_cierre_tras_canje,
  drop constraint if exists mobile_activation_codes_canje_solo_viaje,
  drop column if exists operation_type,
  drop column if exists trip_id,
  drop column if exists device_id,
  drop column if exists redeemed_at,
  drop column if exists closed_at;
commit;
