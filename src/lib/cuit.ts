/**
 * CUIT / CUIL argentino: 11 dígitos con dígito verificador módulo 11.
 *
 * Regla del contrato (docs/openapi.yaml, `ActivationRequest.tenantID`), la
 * misma que usa la app:
 *   - pesos 5,4,3,2,7,6,5,4,3,2 sobre los 10 primeros dígitos;
 *   - dígito = 11 − (suma mod 11); si da 11 es 0; si da 10 el CUIT es inválido.
 */

const WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

/** Quita guiones, puntos y espacios (el conductor lo tipea como quiere). */
export function normalizeCuit(raw: string): string {
  return raw.replace(/[\s.\-]/g, '');
}

/** true si son 11 dígitos con el verificador correcto. */
export function isValidCuit(cuit: string): boolean {
  if (!/^[0-9]{11}$/.test(cuit)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(cuit[i]) * WEIGHTS[i];
  const check = 11 - (sum % 11);
  if (check === 10) return false;
  const expected = check === 11 ? 0 : check;
  return Number(cuit[10]) === expected;
}
