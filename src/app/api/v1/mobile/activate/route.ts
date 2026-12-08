import { extractClientContext } from '@/lib/auth';
import {
  REASON_SAME_PENDING,
  REASON_UNKNOWN_CUIT,
  activationIpRetryAfter,
  createActivationRequest,
  findPendingRequest,
  recordActivationAttempt,
} from '@/lib/activation';
import { isValidCuit } from '@/lib/cuit';
import { guarded, json, readJson, tooManyRequests, unprocessable } from '@/lib/http';
import { validateActivation } from '@/lib/payload';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/mobile/activate — pedir la activación del teléfono (desde
 * 1.2.0). Sin autenticación. Contrato en docs/openapi.yaml.
 *
 *   200 → { requestID } (nueva, o la pendiente que ya tenía ese fcmUser)
 *   422 → falta un campo, "CUIT inválido" o "CUIT no registrado"
 *   429 → 3 solicitudes nuevas por fcmUser por hora, 20 intentos por IP
 *         cada 15 min (las respuestas idempotentes no cuentan) o 5 CUIT no
 *         registrados por IP por hora
 *   422 también si el Content-Type no es application/json
 *
 * Cada intento queda en mobile_login_attempts con installation_id.
 */
export const POST = guarded(async (req: Request) => {
  // Solo JSON. Un sitio web cualquiera puede mandar un POST "simple"
  // (text/plain, sin consulta CORS previa) desde el navegador de cada
  // visitante; con application/json el navegador pide permiso antes y la
  // API no lo da (activate no tiene CORS). La app, Postman y curl lo mandan.
  const contentType = req.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.startsWith('application/json')) {
    return unprocessable('Content-Type debe ser application/json');
  }

  const { ipAddress, userAgent } = extractClientContext(req);
  const appVersion = req.headers.get('x-app-version')?.trim() || null;

  const parsed = validateActivation(await readJson(req));

  // Reintento de una solicitud que ya existe: la misma, sin pasar por el
  // límite por IP y sin registrar otra fila (no cuenta para el límite, y
  // registrarla dejaría escribir sin tope reusando un fcmUser).
  if (parsed.ok) {
    const pendingId = await findPendingRequest(parsed.value.installationId);
    if (pendingId) return json({ requestID: pendingId }, 200);
  }

  // Límite por IP antes de cualquier escritura. El pedido frenado no se
  // registra: si se registrara, un bucle llenaría la base aunque reciba 429.
  const ipRetry = await activationIpRetryAfter(ipAddress);
  if (ipRetry !== null) {
    return tooManyRequests('Demasiados intentos, esperá unos minutos', ipRetry);
  }

  if (!parsed.ok) {
    await recordActivationAttempt({
      installationId: '-', document: '', ipAddress, userAgent,
      success: false, reason: 'activate_invalid_payload',
    });
    return unprocessable(parsed.message);
  }
  const input = parsed.value;
  const attempt = { installationId: input.installationId, document: input.document, ipAddress, userAgent };

  if (!isValidCuit(input.cuit)) {
    await recordActivationAttempt({ ...attempt, success: false, reason: 'activate_invalid_cuit' });
    return unprocessable('CUIT inválido');
  }

  const result = await createActivationRequest(input, appVersion);
  switch (result.kind) {
    case 'cuit_not_registered':
      await recordActivationAttempt({ ...attempt, success: false, reason: REASON_UNKNOWN_CUIT });
      return unprocessable('CUIT no registrado');
    case 'rate_limited':
      await recordActivationAttempt({ ...attempt, success: false, reason: 'activate_rate_limited' });
      return tooManyRequests('Demasiados intentos, esperá unos minutos', result.retryAfter);
    case 'same_pending':
      await recordActivationAttempt({ ...attempt, success: true, reason: REASON_SAME_PENDING });
      return json({ requestID: result.requestId }, 200);
    case 'created':
      await recordActivationAttempt({ ...attempt, success: true });
      return json({ requestID: result.requestId }, 200);
  }
});
