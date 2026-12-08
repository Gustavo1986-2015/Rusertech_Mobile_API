import { authenticateDevice } from '@/lib/auth';
import { guarded, json } from '@/lib/http';
import { findOpenAuthorization } from '@/lib/tripAuthorizations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/mobile/trip-authorizations/active — autorización abierta del
 * teléfono, o el literal null (método 16). Solo Bearer. 200 con cuerpo
 * `null`, no 204: la app espera un body.
 */
export const GET = guarded(async (req: Request) => {
  const auth = await authenticateDevice(req);
  if ('error' in auth) return auth.error;
  return json(await findOpenAuthorization(auth.ctx.device.id), 200);
});
