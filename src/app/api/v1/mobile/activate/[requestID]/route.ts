import { getActivationStatus } from '@/lib/activation';
import { ACTIVATION_CHECK_AFTER_SECONDS } from '@/lib/config';
import { guarded, json, notFound, tooManyRequests } from '@/lib/http';
import { fetchOperationalConfig } from '@/lib/operationalConfig';
import { UUID_RE } from '@/lib/payload';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/mobile/activate/{requestID} — estado de la activación (desde
 * 1.2.0). Header obligatorio `X-Installation-Id` = el fcmUser del pedido.
 * Contrato en docs/openapi.yaml.
 *
 *   200 → { status: pending | approved | rejected | expired, ... }
 *   404 → la solicitud no existe o el X-Installation-Id no coincide
 *         (indistinguibles a propósito)
 *   429 → más de 30 consultas por minuto de la misma solicitud
 *
 * En `approved`, cada consulta rota la credencial hasta su primer uso con
 * Bearer; después responde `deviceToken: null`.
 */
export const GET = guarded(
  async (req: Request, { params }: { params: { requestID: string } }) => {
    const installationId = req.headers.get('x-installation-id')?.trim() ?? '';
    const { requestID } = params;
    if (!UUID_RE.test(installationId) || !UUID_RE.test(requestID)) {
      return notFound('Solicitud no encontrada');
    }

    const r = await getActivationStatus(requestID, installationId);
    switch (r.kind) {
      case 'not_found':
        return notFound('Solicitud no encontrada');
      case 'rate_limited':
        return tooManyRequests('Demasiadas consultas', r.retryAfter);
      case 'pending':
        return json({ status: 'pending', checkAfterSeconds: ACTIVATION_CHECK_AFTER_SECONDS });
      case 'expired':
        return json({ status: 'expired' });
      case 'rejected':
        return json({ status: 'rejected', reason: r.reason });
      case 'approved': {
        if (r.deviceToken === null) {
          return json({ status: 'approved', deviceToken: null, driver: r.driver });
        }
        const config = await fetchOperationalConfig(r.tenantId, 'activate');
        return json({
          status: 'approved',
          deviceToken: r.deviceToken,
          driver: r.driver,
          ...(config ? { config } : {}),
        });
      }
    }
  },
);
