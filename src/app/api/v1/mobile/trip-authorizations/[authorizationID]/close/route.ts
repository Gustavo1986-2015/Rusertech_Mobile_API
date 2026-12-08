import { authenticateDevice } from '@/lib/auth';
import { conflict, guarded, json, notFound, readJson, unprocessable } from '@/lib/http';
import { UUID_RE } from '@/lib/payload';
import { closeAuthorization } from '@/lib/tripAuthorizations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * POST /api/v1/mobile/trip-authorizations/{authorizationID}/close — cierre
 * idempotente (método 15). Solo Bearer.
 *   200 cerrada ahora · 409 ya estaba cerrada · 404 no existe o es de otro
 *   teléfono (la app trata los tres como cerrada).
 */
export const POST = guarded(
  async (req: Request, { params }: { params: { authorizationID: string } }) => {
    const auth = await authenticateDevice(req);
    if ('error' in auth) return auth.error;

    const id = params.authorizationID;
    if (!UUID_RE.test(id)) return unprocessable('authorizationID debe ser un UUID válido');

    // El body es opcional: vacío o sin closedAt = ahora.
    const body = await readJson<{ closedAt?: unknown }>(req);
    let closedAt: Date | null = null;
    if (body && body.closedAt != null) {
      const v = body.closedAt;
      if (typeof v !== 'string' || !ISO_RE.test(v) || Number.isNaN(Date.parse(v))) {
        return unprocessable('closedAt debe ser una fecha ISO-8601');
      }
      closedAt = new Date(v);
    }

    const result = await closeAuthorization(auth.ctx, id, closedAt);
    switch (result.kind) {
      case 'closed':
        return json(
          { authorizationID: result.authorizationID, closedAt: result.closedAt, tripID: result.tripID },
          200,
        );
      case 'already_closed':
        return conflict('La autorización ya estaba cerrada');
      case 'not_found':
        return notFound('Autorización no encontrada');
    }
  },
);
