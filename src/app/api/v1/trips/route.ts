import { authenticate } from '@/lib/auth';
import {
  conflict,
  forbidden,
  guarded,
  notFound,
  json,
  readJson,
  serverError,
  unprocessable,
} from '@/lib/http';
import { validateCreateTrip } from '@/lib/payload';
import { createTrip } from '@/lib/trips';
import { createTripForAuthorization } from '@/lib/tripAuthorizations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/trips — crea el viaje y devuelve el tripId REAL del servidor.
 *
 * La app exige red para crear viaje (decisión de producto, FIX-2): solo con
 * un 200 acá se persiste ActiveTrip en DataStore.
 */
export const POST = guarded(async (req: Request) => {
  const auth = await authenticate(req);
  if ('error' in auth) return auth.error;

  const { ctx } = auth;
  const parsed = validateCreateTrip(await readJson(req), { bearer: !!ctx.device });
  if (!parsed.ok) return unprocessable(parsed.message);

  // Con Bearer (1.2.0): el viaje sale de la autorización abierta del teléfono.
  if (ctx.device) {
    const r = await createTripForAuthorization(
      { ...ctx, device: ctx.device },
      parsed.value.authorizationId!,
      parsed.value,
    );
    switch (r.kind) {
      case 'created':
        return json(r.trip, 200);
      case 'not_found':
        return notFound('Autorización no encontrada');
      case 'free_authorization':
        return unprocessable('La autorización es de seguimiento libre: no lleva viaje');
      case 'already_has_trip':
        return conflict('La autorización ya tiene un viaje', {
          tripId: r.trip.tripId,
          status: r.trip.status,
        });
      case 'already_active':
        return conflict('El vehículo ya tiene un viaje en curso', {
          tripId: r.trip.tripId,
          status: r.trip.status,
        });
      case 'other_driver_trip':
        return conflict('El vehículo tiene un viaje en curso de otro conductor');
      case 'locked':
        return json(
          { error: 'locked', message: r.reason ?? 'El operador bloqueó este vehículo' },
          423,
        );
      case 'system_user_missing':
        console.error('[trips] falta mobile@system.rusertech en el tenant', ctx.tenantId);
        return serverError('El operador no tiene configurado el usuario de sistema mobile');
    }
  }

  const result = await createTrip(auth.ctx, parsed.value);

  switch (result.kind) {
    case 'created':
      return json(result.trip, 200);

    // La base es la autoridad: ya había un viaje en curso para ese vehículo.
    // Se devuelve para que la app lo adopte en vez de crear uno nuevo.
    case 'already_active':
      return conflict('El vehículo ya tiene un viaje en curso', {
        tripId: result.trip.tripId,
        status: result.trip.status,
      });

    case 'vehicle_not_found':
      return unprocessable(
        `Patente no registrada para este operador: ${result.plate}`,
      );

    case 'vehicle_blocked':
      return forbidden(
        result.reason ?? 'El operador bloqueó este vehículo',
      );

    case 'driver_not_found':
      return unprocessable('Conductor no registrado por el operador');

    case 'system_user_missing':
      // Falta correr seed_staging.sql en este tenant.
      console.error(
        '[trips] falta el usuario de sistema mobile@system.rusertech en el tenant',
        auth.ctx.tenantId,
      );
      return serverError(
        'El operador no tiene configurado el usuario de sistema mobile',
      );
  }
});
