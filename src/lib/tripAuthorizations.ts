import type { PoolClient } from 'pg';
import { getPool, isUniqueViolation, query, withTransaction } from './db';
import type { AuthContext, DeviceContext } from './auth';
import type { CreateTripInput } from './payload';
import {
  AUTH_WINDOW_TOLERANCE_MINUTES,
  FREE_TRIP_CREATES_TRIP,
  TRIP_CODE_MAX_NOT_FOUND_PER_DEVICE,
  TRIP_CODE_MAX_NOT_FOUND_PER_IP,
  TRIP_CODE_WINDOW_MINUTES,
  TRIP_STATUS_ACTIVE,
  TRIP_STATUS_ACTIVE_SET,
  TRIP_STATUS_COMPLETED,
  toApiTripStatus,
} from './config';
import { insertTripRow, type TripResponse } from './trips';

type DeviceAuth = AuthContext & { device: DeviceContext };

/** Lo que ve la app (schema TripAuthorization, sin `config`). */
export interface TripAuthorization {
  authorizationID: string;
  operationType: 'trip' | 'free';
  profile: 'truck' | 'custody';
  plate: string;
  tripID: string | null;
  expiresAt: string;
}

interface AuthRow {
  id: string;
  operation_type: 'trip' | 'free';
  profile: 'truck' | 'custody';
  plate: string;
  trip_id: string | null;
  expires_at: Date;
}

const toAuthorization = (r: AuthRow): TripAuthorization => ({
  authorizationID: r.id,
  operationType: r.operation_type,
  profile: r.profile,
  plate: r.plate,
  tripID: r.trip_id,
  expiresAt: new Date(r.expires_at).toISOString(),
});

const AUTH_COLUMNS = `mac.id, mac.operation_type, mac.profile, v.plate, mac.trip_id, mac.expires_at`;

/** Autorización abierta del teléfono (canjeada y sin cerrar), o null. */
export async function findOpenAuthorization(
  deviceId: string,
  db: { query: PoolClient['query'] } = getPool(),
): Promise<TripAuthorization | null> {
  const { rows } = await db.query<AuthRow>(
    `select ${AUTH_COLUMNS}
       from mobile_activation_codes mac
       join vehicles v on v.id = mac.vehicle_id
      where mac.device_id = $1
        and mac.redeemed_at is not null and mac.closed_at is null
      limit 1`,
    [deviceId],
  );
  return rows[0] ? toAuthorization(rows[0]) : null;
}

// ---------------------------------------------------------------------
// Rate limit del canje: códigos errados (404) por teléfono o por IP.
// Reutiliza mobile_login_attempts con attempt_kind = 'trip_code'.
// ---------------------------------------------------------------------
export const REASON_TRIP_CODE_NOT_FOUND = 'trip_code_not_found';

export async function recordTripCodeAttempt(a: {
  installationId: string;
  ipAddress: string;
  userAgent: string | null;
  success: boolean;
  failureReason?: string;
}): Promise<void> {
  try {
    await query(
      `insert into mobile_login_attempts
         (document_id, plate, ip_address, user_agent, success, failure_reason,
          installation_id, attempt_kind)
       values ('', '', $1, $2, $3, $4, $5, 'trip_code')`,
      [
        (a.ipAddress || 'unknown').slice(0, 45),
        a.userAgent,
        a.success,
        a.failureReason?.slice(0, 50) ?? null,
        a.installationId.slice(0, 64),
      ],
    );
  } catch (err) {
    console.error('[trip-auth] no se pudo registrar el intento (se sigue):', (err as Error).message);
  }
}

/** Segundos de Retry-After si el teléfono o la IP superaron el límite; fail-open. */
export async function tripCodeRetryAfter(
  installationId: string,
  ipAddress: string,
): Promise<number | null> {
  try {
    const { rows } = await query<{
      dev: string;
      ip: string;
      dev_oldest: string | null;
      ip_oldest: string | null;
    }>(
      `select count(*) filter (where installation_id = $1) as dev,
              count(*) filter (where ip_address = $2)      as ip,
              min(created_at) filter (where installation_id = $1) as dev_oldest,
              min(created_at) filter (where ip_address = $2)      as ip_oldest
         from mobile_login_attempts
        where attempt_kind = 'trip_code' and success = false and failure_reason = $3
          and created_at > now() - ($4 || ' minutes')::interval
          and (installation_id = $1 or ip_address = $2)`,
      [installationId, ipAddress, REASON_TRIP_CODE_NOT_FOUND, String(TRIP_CODE_WINDOW_MINUTES)],
    );
    const r = rows[0];
    const devBlocked = Number(r.dev) >= TRIP_CODE_MAX_NOT_FOUND_PER_DEVICE;
    const ipBlocked = Number(r.ip) >= TRIP_CODE_MAX_NOT_FOUND_PER_IP;
    if (!devBlocked && !ipBlocked) return null;
    const oldest = devBlocked ? r.dev_oldest : r.ip_oldest;
    if (!oldest) return TRIP_CODE_WINDOW_MINUTES * 60;
    const liftMs = new Date(oldest).getTime() + TRIP_CODE_WINDOW_MINUTES * 60_000 - Date.now();
    return Math.max(1, Math.ceil(liftMs / 1000));
  } catch (err) {
    console.error('[trip-auth] rate limit no disponible (se sigue):', (err as Error).message);
    return null;
  }
}

// ---------------------------------------------------------------------
// Canje (método 14)
// ---------------------------------------------------------------------
export type RedeemResult =
  | { kind: 'redeemed'; authorization: TripAuthorization; tenantId: string }
  | { kind: 'not_found' }
  | { kind: 'code_used' }
  | { kind: 'open_authorization'; authorization: TripAuthorization }
  | { kind: 'locked'; reason: string | null }
  | { kind: 'system_user_missing' };

interface CodeRow extends AuthRow {
  driver_id: string;
  vehicle_id: string | null;
  device_id: string | null;
  redeemed_at: Date | null;
  closed_at: Date | null;
  vigente: boolean;
  is_blocked: boolean | null;
  block_reason: string | null;
}

/** Corta la transacción del canje para que el código no quede consumido. */
class SystemUserMissing extends Error {}

export async function redeemTripCode(ctx: DeviceAuth, code: string): Promise<RedeemResult> {
  try {
    return await withTransaction((client) => redeemInTx(client, ctx, code));
  } catch (err) {
    if (err instanceof SystemUserMissing) return { kind: 'system_user_missing' };
    // Dos canjes simultáneos del mismo teléfono: el índice
    // uq_autorizacion_abierta_por_device deja pasar uno solo.
    if (!isUniqueViolation(err, 'uq_autorizacion_abierta_por_device')) throw err;
    const open = await findOpenAuthorization(ctx.device.id);
    if (!open) throw err;
    return { kind: 'open_authorization', authorization: open };
  }
}

async function redeemInTx(
  client: PoolClient,
  ctx: DeviceAuth,
  code: string,
): Promise<RedeemResult> {
  // Dentro del tenant del teléfono: el código es único por tenant, no global.
  const { rows } = await client.query<CodeRow>(
    `select mac.id, mac.operation_type, mac.profile, v.plate, mac.trip_id, mac.expires_at,
            mac.driver_id, mac.vehicle_id, mac.device_id, mac.redeemed_at, mac.closed_at,
            (mac.expires_at > now()) as vigente, v.is_blocked, v.block_reason
       from mobile_activation_codes mac
       left join vehicles v on v.id = mac.vehicle_id
      where mac.tenant_id = $1 and mac.activation_code = $2
        and mac.operation_type is not null and mac.revoked_at is null
      limit 1
      for update of mac`,
    [ctx.tenantId, code],
  );
  const c = rows[0];

  // Inexistente, vencido, de otro conductor o sin vehículo: mismo 404.
  if (!c || !c.vehicle_id || c.driver_id !== ctx.device.driverId) return { kind: 'not_found' };

  if (c.redeemed_at) {
    // Reintento del mismo canje (la respuesta anterior pudo perderse).
    if (c.device_id === ctx.device.id && !c.closed_at) {
      return { kind: 'redeemed', authorization: toAuthorization(c), tenantId: ctx.tenantId };
    }
    return { kind: 'code_used' };
  }
  if (!c.vigente) return { kind: 'not_found' };

  // Viaje cargado por la web: tiene que seguir programado o en curso y ser
  // de este conductor (o no tener conductor todavía).
  if (c.trip_id) {
    const { rows: tr } = await client.query<{ status: string; driver_id: string | null }>(
      `select status, driver_id from trips where id = $1 and tenant_id = $2 for update`,
      [c.trip_id, ctx.tenantId],
    );
    const t = tr[0];
    const vivo = t && (t.status === 'PROGRAMADO' || TRIP_STATUS_ACTIVE_SET.includes(t.status));
    if (!vivo || (t.driver_id && t.driver_id !== c.driver_id)) return { kind: 'not_found' };
  }

  // Otra autorización abierta en este teléfono: no se consume el código.
  const open = await findOpenAuthorization(ctx.device.id, client);
  if (open) return { kind: 'open_authorization', authorization: open };

  if (c.is_blocked) return { kind: 'locked', reason: c.block_reason };

  await client.query(
    `update mobile_activation_codes
        set redeemed_at = now(), device_id = $2, used_at = coalesce(used_at, now())
      where id = $1`,
    [c.id, ctx.device.id],
  );

  let tripId = c.trip_id;
  if (tripId) await startPlannedTrip(client, ctx.tenantId, tripId, c.driver_id);
  if (c.operation_type === 'free' && FREE_TRIP_CREATES_TRIP && !tripId) {
    tripId = await tripForFree(client, ctx.tenantId, c);
    if (tripId) {
      await client.query(`update mobile_activation_codes set trip_id = $2 where id = $1`, [
        c.id,
        tripId,
      ]);
    }
  }

  return {
    kind: 'redeemed',
    authorization: toAuthorization({ ...c, trip_id: tripId }),
    tenantId: ctx.tenantId,
  };
}

/**
 * Un viaje PROGRAMADO por la web arranca con el canje: pasa a EN_CURSO con
 * su conductor. Si el vehículo ya tiene otro viaje en curso, queda
 * programado (el índice de un viaje activo por vehículo manda) y se registra.
 */
async function startPlannedTrip(
  client: PoolClient,
  tenantId: string,
  tripId: string,
  driverId: string,
): Promise<void> {
  await client.query('savepoint iniciar_viaje_programado');
  try {
    await client.query(
      `update trips
          set status = $3, actual_start = coalesce(actual_start, now()),
              driver_id = coalesce(driver_id, $4), driver_state = 'en_route'
        where id = $1 and tenant_id = $2 and status = 'PROGRAMADO'`,
      [tripId, tenantId, TRIP_STATUS_ACTIVE, driverId],
    );
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    await client.query('rollback to savepoint iniciar_viaje_programado');
    console.error('[trip-auth] el vehículo ya tiene otro viaje en curso; el programado sigue igual', tripId);
  }
}

/**
 * Viaje del seguimiento libre. Un viaje activo por vehículo: si ya hay uno en
 * curso del MISMO conductor, se vincula ese; si es de otro conductor, no se
 * vincula (el cierre de esta autorización no puede terminar un viaje ajeno)
 * y el seguimiento sigue sin viaje (tripID null).
 */
async function tripForFree(
  client: PoolClient,
  tenantId: string,
  c: { vehicle_id: string | null; driver_id: string; plate: string },
): Promise<string | null> {
  const vehicleId = c.vehicle_id!;
  const existing = await activeTrip(client, tenantId, vehicleId);
  if (existing) return existing.driver_id === c.driver_id ? existing.id : null;

  await client.query('savepoint crear_viaje_libre');
  const res = await insertTripRow(client, tenantId, {
    vehicleId,
    driverId: c.driver_id,
    plate: c.plate,
    input: {},
    tripType: 'free',
  });
  if (res.kind === 'system_user_missing') throw new SystemUserMissing();
  if (res.kind === 'created') return res.trip.tripId;

  await client.query('rollback to savepoint crear_viaje_libre');
  const other = await activeTrip(client, tenantId, vehicleId);
  if (!other) throw res.error;
  return other.driver_id === c.driver_id ? other.id : null;
}

async function activeTrip(
  client: PoolClient,
  tenantId: string,
  vehicleId: string,
): Promise<{ id: string; driver_id: string | null; status: string } | null> {
  const { rows } = await client.query<{ id: string; driver_id: string | null; status: string }>(
    `select id, driver_id, status from trips
      where tenant_id = $1 and vehicle_id = $2 and status = any($3::text[])
      limit 1`,
    [tenantId, vehicleId, TRIP_STATUS_ACTIVE_SET],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------
// Cierre (método 15), idempotente
// ---------------------------------------------------------------------
export type CloseResult =
  | { kind: 'closed'; authorizationID: string; closedAt: string; tripID: string | null }
  | { kind: 'already_closed' }
  | { kind: 'not_found' };

export async function closeAuthorization(
  ctx: DeviceAuth,
  authorizationId: string,
  closedAt: Date | null,
): Promise<CloseResult> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<{
      id: string;
      trip_id: string | null;
      driver_id: string;
      redeemed_at: Date;
      closed_at: Date | null;
    }>(
      `select id, trip_id, driver_id, redeemed_at, closed_at
         from mobile_activation_codes
        where id = $1 and device_id = $2 and redeemed_at is not null
        for update`,
      [authorizationId, ctx.device.id],
    );
    const a = rows[0];
    if (!a) return { kind: 'not_found' as const };
    if (a.closed_at) return { kind: 'already_closed' as const };

    // La hora del teléfono se usa solo si cae entre el canje y ahora.
    const { rows: upd } = await client.query<{ closed_at: Date }>(
      `update mobile_activation_codes
          set closed_at = case
                when $2::timestamptz is not null
                 and $2::timestamptz >= redeemed_at and $2::timestamptz <= now()
                then $2::timestamptz else now() end
        where id = $1
        returning closed_at`,
      [a.id, closedAt ? closedAt.toISOString() : null],
    );
    const closed = upd[0].closed_at;

    if (a.trip_id) {
      await client.query(
        `update trips
            set status = $1, actual_end = $2, driver_state = null
          where id = $3 and tenant_id = $4 and status = any($5::text[])
            and driver_id = $6`,
        [TRIP_STATUS_COMPLETED, closed, a.trip_id, ctx.tenantId, TRIP_STATUS_ACTIVE_SET, a.driver_id],
      );
    }

    return {
      kind: 'closed' as const,
      authorizationID: a.id,
      closedAt: new Date(closed).toISOString(),
      tripID: a.trip_id,
    };
  });
}

// ---------------------------------------------------------------------
// createTrip con Bearer: el viaje sale de la autorización
// ---------------------------------------------------------------------
export type CreateTripForAuthResult =
  | { kind: 'created'; trip: TripResponse }
  | { kind: 'not_found' }
  | { kind: 'free_authorization' }
  | { kind: 'already_has_trip'; trip: TripResponse }
  | { kind: 'already_active'; trip: TripResponse }
  | { kind: 'other_driver_trip' }
  | { kind: 'locked'; reason: string | null }
  | { kind: 'system_user_missing' };

/**
 * En una transacción con la autorización bloqueada (for update): un cierre
 * simultáneo espera a que el viaje quede vinculado, y lo finaliza.
 */
export async function createTripForAuthorization(
  ctx: DeviceAuth,
  authorizationId: string,
  input: Partial<CreateTripInput>,
): Promise<CreateTripForAuthResult> {
  try {
    return await withTransaction((client) => createTripInTx(client, ctx, authorizationId, input));
  } catch (err) {
    if (err instanceof SystemUserMissing) return { kind: 'system_user_missing' };
    throw err;
  }
}

async function createTripInTx(
  client: PoolClient,
  ctx: DeviceAuth,
  authorizationId: string,
  input: Partial<CreateTripInput>,
): Promise<CreateTripForAuthResult> {
  const { rows } = await client.query<{
    id: string;
    operation_type: string;
    trip_id: string | null;
    driver_id: string;
    vehicle_id: string;
    plate: string;
    is_blocked: boolean;
    block_reason: string | null;
  }>(
    `select mac.id, mac.operation_type, mac.trip_id, mac.driver_id, mac.vehicle_id,
            v.plate, v.is_blocked, v.block_reason
       from mobile_activation_codes mac
       join vehicles v on v.id = mac.vehicle_id
      where mac.id = $1 and mac.device_id = $2
        and mac.redeemed_at is not null and mac.closed_at is null
      limit 1
      for update of mac`,
    [authorizationId, ctx.device.id],
  );
  const a = rows[0];
  if (!a) return { kind: 'not_found' };
  if (a.operation_type === 'free') return { kind: 'free_authorization' };
  if (a.trip_id) {
    const { rows: t } = await client.query<{ status: string }>(
      `select status from trips where id = $1 and tenant_id = $2`,
      [a.trip_id, ctx.tenantId],
    );
    return {
      kind: 'already_has_trip',
      trip: { tripId: a.trip_id, status: t[0] ? toApiTripStatus(t[0].status) : 'active' },
    };
  }
  if (a.is_blocked) return { kind: 'locked', reason: a.block_reason };

  await client.query('savepoint crear_viaje');
  const res = await insertTripRow(client, ctx.tenantId, {
    vehicleId: a.vehicle_id,
    driverId: a.driver_id,
    plate: a.plate,
    input,
    tripType: 'planned',
  });
  if (res.kind === 'system_user_missing') throw new SystemUserMissing();

  let trip: TripResponse;
  let kind: 'created' | 'already_active';
  if (res.kind === 'created') {
    trip = res.trip;
    kind = 'created';
  } else {
    // El vehículo ya tiene un viaje en curso. Si es del mismo conductor se
    // vincula (el cierre de la autorización lo finaliza); si es de otro, no:
    // un teléfono no puede terminar el viaje de otro conductor.
    await client.query('rollback to savepoint crear_viaje');
    const existing = await activeTrip(client, ctx.tenantId, a.vehicle_id);
    if (!existing) throw res.error;
    if (existing.driver_id !== a.driver_id) return { kind: 'other_driver_trip' };
    trip = { tripId: existing.id, status: toApiTripStatus(existing.status) };
    kind = 'already_active';
  }

  await client.query(`update mobile_activation_codes set trip_id = $2 where id = $1`, [
    a.id,
    trip.tripId,
  ]);
  return { kind, trip };
}

// ---------------------------------------------------------------------
// Ingesta con Bearer: DeviceId y AuthWarning en raw_payload (nunca 422)
// ---------------------------------------------------------------------
const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Marca cada punto con el teléfono que lo mandó y, si no encaja en una
 * autorización de ese teléfono, con el motivo. El punto se guarda igual
 * (R2). Sin Bearer (1.1.x) se quitan las dos claves: solo la API las pone.
 */
export async function annotateAuthorization(
  ctx: AuthContext,
  points: { plate: string; timestamp: Date; raw: Record<string, unknown> }[],
): Promise<void> {
  if (!ctx.device) {
    for (const p of points) {
      delete p.raw.DeviceId;
      delete p.raw.AuthWarning;
    }
    return;
  }

  // Lo que mandó el cliente nunca queda: si la consulta falla, el punto se
  // guarda sin estas claves (solo la API las pone).
  for (const p of points) {
    delete p.raw.DeviceId;
    delete p.raw.AuthWarning;
  }

  const ids = [
    ...new Set(
      points
        .map((p) => p.raw.AuthorizationId)
        .filter((v): v is string => typeof v === 'string' && UUID_LIKE.test(v)),
    ),
  ];
  const byId = new Map<string, { plate: string; from: number; to: number | null }>();
  if (ids.length > 0) {
    const { rows } = await query<{
      id: string;
      plate: string;
      redeemed_at: Date;
      closed_at: Date | null;
    }>(
      `select mac.id, v.plate, mac.redeemed_at, mac.closed_at
         from mobile_activation_codes mac
         join vehicles v on v.id = mac.vehicle_id
        where mac.device_id = $1 and mac.redeemed_at is not null and mac.id = any($2::uuid[])`,
      [ctx.device.id, ids],
    );
    for (const r of rows) {
      byId.set(r.id.toLowerCase(), {
        plate: r.plate.trim().toUpperCase(),
        from: new Date(r.redeemed_at).getTime(),
        to: r.closed_at ? new Date(r.closed_at).getTime() : null,
      });
    }
  }

  const tol = AUTH_WINDOW_TOLERANCE_MINUTES * 60_000;
  const now = Date.now();
  for (const p of points) {
    p.raw.DeviceId = ctx.device.id;
    delete p.raw.AuthWarning;
    const id = p.raw.AuthorizationId;
    let warning: string | null = null;
    if (id == null || id === '') {
      warning = 'sin_autorizacion';
    } else {
      const a = typeof id === 'string' ? byId.get(id.toLowerCase()) : undefined;
      const t = p.timestamp.getTime();
      if (!a) warning = 'autorizacion_desconocida';
      else if (t < a.from - tol || t > (a.to ?? now) + tol) warning = 'fuera_de_ventana';
      else if (p.plate !== a.plate) warning = 'patente_distinta';
    }
    if (warning) p.raw.AuthWarning = warning;
  }
}
