-- Reversión de 2026-12-08_autorizacion_F3b.sql. Quita mobile_close_authorization.
-- fn_mobile_generar_codigo_viaje vuelve a la versión de F3 corriendo de nuevo
-- su bloque "create or replace function fn_mobile_generar_codigo_viaje" de
-- 2026-12-08_autorizacion_F3.sql (el resto de F3 no hace falta repetirlo).
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
drop function if exists mobile_close_authorization(uuid, text);
commit;
