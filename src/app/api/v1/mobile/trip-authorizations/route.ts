import { authenticateDevice, extractClientContext } from '@/lib/auth';
import {
  guarded,
  json,
  notFound,
  readJson,
  serverError,
  tooManyRequests,
  unprocessable,
} from '@/lib/http';
import { TRIP_CODE_RE } from '@/lib/config';
import { fetchOperationalConfig } from '@/lib/operationalConfig';
import {
  REASON_TRIP_CODE_NOT_FOUND,
  recordTripCodeAttempt,
  redeemTripCode,
  tripCodeRetryAfter,
} from '@/lib/tripAuthorizations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/mobile/trip-authorizations — canje del código de viaje o de
 * seguimiento libre (método 14). Solo Bearer.
 *
 * 404 único para inexistente, vencido, revocado o de otro conductor (no
 * revela qué códigos existen). 5 errados por teléfono o 20 por IP en 15 min
 * → 429.
 */
export const POST = guarded(async (req: Request) => {
  const auth = await authenticateDevice(req);
  if ('error' in auth) return auth.error;
  const { ctx } = auth;
  const client = extractClientContext(req);
  const attempt = { installationId: ctx.device.installationId, ...client };

  const retryAfter = await tripCodeRetryAfter(ctx.device.installationId, client.ipAddress);
  if (retryAfter) return tooManyRequests('Demasiados intentos, esperá unos minutos', retryAfter);

  const body = await readJson<{ tripCode?: unknown }>(req);
  const raw = typeof body?.tripCode === 'string' ? body.tripCode : '';
  if (!raw.trim()) {
    await recordTripCodeAttempt({ ...attempt, success: false, failureReason: 'trip_code_invalid' });
    return unprocessable('tripCode es obligatorio');
  }
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  if (!TRIP_CODE_RE.test(code)) {
    await recordTripCodeAttempt({ ...attempt, success: false, failureReason: 'trip_code_invalid' });
    return unprocessable('tripCode debe tener 8 caracteres');
  }

  const result = await redeemTripCode(ctx, code);
  switch (result.kind) {
    case 'redeemed': {
      await recordTripCodeAttempt({ ...attempt, success: true });
      const config = await fetchOperationalConfig(ctx.tenantId, 'trip-authorizations');
      return json(config ? { ...result.authorization, config } : result.authorization, 200);
    }
    case 'not_found':
      await recordTripCodeAttempt({
        ...attempt,
        success: false,
        failureReason: REASON_TRIP_CODE_NOT_FOUND,
      });
      return notFound('Código inválido o vencido');
    case 'code_used':
      await recordTripCodeAttempt({ ...attempt, success: false, failureReason: 'trip_code_used' });
      return json(
        { error: 'conflict', reason: 'code_used', message: 'Ese código ya se usó' },
        409,
      );
    case 'open_authorization':
      await recordTripCodeAttempt({ ...attempt, success: false, failureReason: 'trip_code_open' });
      return json(
        {
          error: 'conflict',
          reason: 'open_authorization',
          message: 'Ya hay un viaje o seguimiento en curso',
          authorization: result.authorization,
        },
        409,
      );
    case 'locked':
      await recordTripCodeAttempt({ ...attempt, success: false, failureReason: 'trip_code_locked' });
      return json(
        { error: 'locked', message: result.reason ?? 'El operador bloqueó este vehículo' },
        423,
      );
    case 'system_user_missing':
      console.error('[trip-auth] falta mobile@system.rusertech en el tenant', ctx.tenantId);
      return serverError('El operador no tiene configurado el usuario de sistema mobile');
  }
});
