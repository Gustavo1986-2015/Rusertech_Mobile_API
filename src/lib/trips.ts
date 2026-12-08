import type { PoolClient } from 'pg';
import { getPool, isUniqueViolation, query, withTransaction } from './db';
import type { AuthContext } from './auth';
import type { CreateTripInput } from './payload';
import {
  PLANNED_HOURS_FALLBACK,
  TRIP_STATUS_ACTIVE,
  TRIP_STATUS_ACTIVE_SET,
  TRIP_STATUS_COMPLETED,
  toApiTripStatus,
} from './config';

/** Lo que ve la app. Se mantiene MÍNIMO a propósito: el modelo Kotlin es la
 *  referencia y campos de más pueden romper la deserialización si el Json
 *  de la app no ignora claves desconocidas. */
export interface TripResponse {
  tripId: string;
  status: string; // "active" | "completed"
}

export const SYSTEM_USER_EMAIL = 'mobile@system.rusertech';

export type CreateTripResult =
  | { kind: 'created'; trip: TripResponse }
  | { kind: 'already_active'; trip: TripResponse }
  | { kind: 'vehicle_not_found'; plate: string }
  | { kind: 'vehicle_blocked'; reason: string | null }
  | { kind: 'driver_not_found'; document: string }
  | { kind: 'system_user_missing' };

interface VehicleRow {
  id: string;
  is_blocked: boolean;
  block_reason: string | null;
}

export async function createTrip(
  ctx: AuthContext,
  input: CreateTripInput,
): Promise<CreateTripResult> {
  // --- vehículo -----------------------------------------------------------
  const { rows: vehicles } = await query<VehicleRow>(
    `select id, is_blocked, block_reason
       from vehicles where tenant_id = $1 and plate = $2 limit 1`,
    [ctx.tenantId, input.plate],
  );
  const vehicle = vehicles[0];
  if (!vehicle) return { kind: 'vehicle_not_found', plate: input.plate };
  if (vehicle.is_blocked) {
    return { kind: 'vehicle_blocked', reason: vehicle.block_reason };
  }

  // --- conductor ----------------------------------------------------------
  const { rows: drivers } = await query<{ id: string }>(
    `select id from drivers where tenant_id = $1 and document = $2 limit 1`,
    [ctx.tenantId, input.driverDocument],
  );
  const driver = drivers[0];
  if (!driver) return { kind: 'driver_not_found', document: input.driverDocument };

  const res = await insertTripRow(getPool(), ctx.tenantId, {
    vehicleId: vehicle.id,
    driverId: driver.id,
    plate: input.plate,
    input,
    tripType: 'planned',
  });
  if (res.kind !== 'unique_violation') return res;

  // La BASE es la autoridad: el índice único parcial
  // trips_one_in_progress_per_vehicle garantiza un solo viaje en curso por
  // vehículo. Sin chequeo previo: se captura el 23505 y se devuelve el
  // viaje existente para que la app lo adopte.
  const existing = await findActiveTripByVehicle(ctx.tenantId, vehicle.id);
  if (!existing) throw res.error; // no era ese índice: que suba como 500
  return { kind: 'already_active', trip: existing };
}

/** Lo mínimo que necesita un INSERT: pool o cliente de una transacción. */
export interface Queryable {
  query: PoolClient['query'];
}

export type InsertTripResult =
  | { kind: 'created'; trip: TripResponse }
  | { kind: 'system_user_missing' }
  | { kind: 'unique_violation'; error: unknown };

/**
 * Inserta el viaje. Común a createTrip (1.1.x), a createTrip con
 * autorización y al canje de un código `free` (trip_type = free).
 * Un 23505 vuelve como `unique_violation` para que el llamador decida.
 */
export async function insertTripRow(
  db: Queryable,
  tenantId: string,
  t: {
    vehicleId: string;
    driverId: string;
    plate: string;
    input: Partial<CreateTripInput>;
    tripType: 'planned' | 'free';
  },
): Promise<InsertTripResult> {
  const input = t.input;
  // --- usuario de sistema que firma el viaje ------------------------------
  const { rows: sysUsers } = await db.query<{ id: string }>(
    `select id from users where tenant_id = $1 and email = $2 limit 1`,
    [tenantId, SYSTEM_USER_EMAIL],
  );
  const systemUser = sysUsers[0];
  if (!systemUser) return { kind: 'system_user_missing' };

  // --- nombre y notas -----------------------------------------------------
  const stamp = new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Argentina/Buenos_Aires',
  })
    .format(new Date())
    .replace(',', '');
  const name =
    t.tripType === 'free'
      ? `Seguimiento libre ${t.plate} ${stamp}`
      : `Viaje móvil ${t.plate} ${stamp}`;

  // `trips` no tiene columna cargo_type: se antepone a notes (§4.4).
  const notes = input.cargoType
    ? `Carga: ${input.cargoType}.${input.notes ? ` ${input.notes}` : ''}`
    : input.notes ?? null;

  // planned_start / planned_end son NOT NULL y la app no los manda: los
  // calcula la API. planned_start = ahora; planned_end = ahora + duración
  // declarada por el conductor; si no declaró ninguna, se asume el fallback
  // y queda REGISTRADO en metadata_json (una duración asumida no puede
  // confundirse con una declarada).
  const plannedHours = input.plannedHours ?? PLANNED_HOURS_FALLBACK;
  const metadata =
    input.plannedHours == null
      ? JSON.stringify({
          duracion_asumida_horas: PLANNED_HOURS_FALLBACK,
          motivo: 'el conductor no declaró duración estimada',
        })
      : null;

  // corridor_meters / criticality / reinforced_monitoring NO se envían:
  // la base ya tiene defaults (500 / 'normal' / false). No inventar valores.
  try {
    const { rows } = await db.query<{ id: string; status: string }>(
      `insert into trips (
         tenant_id, vehicle_id, driver_id, created_by_user_id, name,
         origin_address, origin_lat, origin_lng,
         destination_address, destination_lat, destination_lng,
         notes, planned_start, planned_end, actual_start, status, driver_state,
         metadata_json, trip_type)
       values (
         $1, $2, $3, $4, $5,
         $6, $7, $8,
         $9, $10, $11,
         $12, now(), now() + ($13 || ' hours')::interval, now(), $14, 'en_route',
         $15::jsonb, $16)
       returning id, status`,
      [
        tenantId,
        t.vehicleId,
        t.driverId,
        systemUser.id,
        name,
        input.originAddress ?? null,
        input.originLat ?? null,
        input.originLng ?? null,
        input.destinationAddress ?? null,
        input.destinationLat ?? null,
        input.destinationLng ?? null,
        notes,
        String(plannedHours),
        TRIP_STATUS_ACTIVE,
        metadata,
        t.tripType,
      ],
    );
    return {
      kind: 'created',
      trip: { tripId: rows[0].id, status: toApiTripStatus(rows[0].status) },
    };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    return { kind: 'unique_violation', error: err };
  }
}

export async function findActiveTripByVehicle(
  tenantId: string,
  vehicleId: string,
): Promise<TripResponse | null> {
  // Lectura tolerante: la base del SaaS mezcla 'EN_CURSO' (demo de la web) e
  // 'in_progress' (heredado) — el índice único de viaje activo cubre ambos.
  const { rows } = await query<{ id: string; status: string }>(
    `select id, status from trips
      where tenant_id = $1 and vehicle_id = $2 and status = any($3::text[])
      limit 1`,
    [tenantId, vehicleId, TRIP_STATUS_ACTIVE_SET],
  );
  if (!rows[0]) return null;
  return { tripId: rows[0].id, status: toApiTripStatus(rows[0].status) };
}

export async function findActiveTripByPlate(
  ctx: AuthContext,
  plate: string,
): Promise<TripResponse | null> {
  const { rows } = await query<{ id: string; status: string }>(
    `select t.id, t.status
       from trips t
       join vehicles v on v.id = t.vehicle_id
      where t.tenant_id = $1 and v.plate = $2 and t.status = any($3::text[])
        -- Con Bearer, solo los viajes del conductor del teléfono.
        and ($4::uuid is null or t.driver_id = $4)
      limit 1`,
    [ctx.tenantId, plate, TRIP_STATUS_ACTIVE_SET, ctx.device?.driverId ?? null],
  );
  if (!rows[0]) return null;
  return { tripId: rows[0].id, status: toApiTripStatus(rows[0].status) };
}

export type CompleteTripResult =
  | { kind: 'completed'; trip: TripResponse }
  | { kind: 'already_completed'; trip: TripResponse }
  | { kind: 'not_found' };

/**
 * Cierre idempotente. Se resuelve en una sola transacción para que dos
 * reintentos simultáneos del SyncWorker no puedan pisarse.
 */
export async function completeTrip(
  ctx: AuthContext,
  tripId: string,
): Promise<CompleteTripResult> {
  return withTransaction(async (client) => {
    const { rows: updated } = await client.query<{ id: string; status: string }>(
      `update trips
          set status = $1, actual_end = now(), driver_state = null
        where id = $2 and tenant_id = $3 and status = any($4::text[])
          -- Con Bearer, un teléfono solo cierra viajes de su conductor.
          and ($5::uuid is null or driver_id = $5)
        returning id, status`,
      [TRIP_STATUS_COMPLETED, tripId, ctx.tenantId, TRIP_STATUS_ACTIVE_SET, ctx.device?.driverId ?? null],
    );

    if (updated[0]) {
      return {
        kind: 'completed' as const,
        trip: { tripId: updated[0].id, status: toApiTripStatus(updated[0].status) },
      };
    }

    const { rows: existing } = await client.query<{ id: string; status: string }>(
      `select id, status from trips
        where id = $1 and tenant_id = $2 and ($3::uuid is null or driver_id = $3)
        limit 1`,
      [tripId, ctx.tenantId, ctx.device?.driverId ?? null],
    );
    if (!existing[0]) return { kind: 'not_found' as const };

    // Ya estaba cerrado (o cancelado): 409, que la app trata como éxito.
    return {
      kind: 'already_completed' as const,
      trip: { tripId: existing[0].id, status: toApiTripStatus(existing[0].status) },
    };
  });
}
