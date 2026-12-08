-- =====================================================================
-- Datos de prueba de la activación (F2) — solo el tenant de staging 'demo'.
-- Correr DESPUÉS de sql/2026-12-07_activacion_F2.sql.
--
-- CUIT de prueba con dígito verificador válido (3×5 = 15; 15 mod 11 = 4;
-- 11 − 4 = 7). Es el que usan los ejemplos del contrato (docs/openapi.yaml).
-- tenants.slug es único (tenants_slug_key): afecta a una sola fila.
-- =====================================================================

update tenants set cuit = '30000000007'
 where slug = 'demo' and cuit is null;

-- Verificación:
--   select slug, cuit from tenants where slug = 'demo';   -- 30000000007

-- Borrado (si hace falta sacar el dato de prueba):
--   update tenants set cuit = null where slug = 'demo' and cuit = '30000000007';
