import { createHash, randomBytes } from 'crypto';
import { isUniqueViolation, query, withTransaction } from './db';
import {
  ACTIVATION_MAX_NEW_PER_INSTALLATION_HOUR,
  ACTIVATION_MAX_PER_IP,
  ACTIVATION_MAX_POLLS_PER_MINUTE,
  ACTIVATION_MAX_UNKNOWN_CUIT_PER_IP_HOUR,
  ACTIVATION_WINDOW_IP_MINUTES,
  DEVICE_TOKEN_PREFIX,
} from './config';
import type { ActivationInput } from './payload';

/**
 * Activación del teléfono por solicitud (desde 1.2.0).
 * Contrato: docs/openapi.yaml, POST y GET /api/v1/mobile/activate.
 * Tablas: mobile_activation_requests y mobile_devices
 * (sql/2026-12-07_activacion_F2.sql).
 */

// ---------------------------------------------------------------------
// Registro de intentos y límite por IP (mobile_login_attempts)
// ---------------------------------------------------------------------

/** Motivo con el que se registra la respuesta idempotente: no cuenta para el límite. */
export const REASON_SAME_PENDING = 'activate_same_pending';
/** Motivo del CUIT válido que no es de ningún cliente (límite propio por hora). */
export const REASON_UNKNOWN_CUIT = 'activate_unknown_cuit';

/**
 * Registra un intento de activación. Jamás tumba la respuesta: un fallo del
 * INSERT se loguea y se sigue (misma regla que el login).
 * `plate` va vacío: la activación no tiene patente.
 */
export async function recordActivationAttempt(a: {
  installationId: string;
  document: string;
  ipAddress: string;
  userAgent: string | null;
  success: boolean;
  reason?: string;
}): Promise<void> {
  try {
    await query(
      `insert into mobile_login_attempts
         (document_id, plate, ip_address, user_agent, success, failure_reason,
          installation_id, attempt_kind)
       values ($1, '', $2, $3, $4, $5, $6, 'activate')`,
      [
        a.document.slice(0, 20),
        (a.ipAddress || 'unknown').slice(0, 45),
        a.userAgent,
        a.success,
        a.reason?.slice(0, 50) ?? null,
        a.installationId.slice(0, 64) || null,
      ],
    );
  } catch (err) {
    console.error('[activate] no se pudo registrar el intento (se sigue):', (err as Error).message);
  }
}

/**
 * Límites por IP de la activación. Devuelve segundos de Retry-After o null.
 *  - 20 intentos cada 15 min (sin contar las respuestas idempotentes);
 *  - 5 CUIT válidos pero no registrados por hora.
 * Un pedido frenado acá NO se registra: si se registrara, un bucle de
 * pedidos llenaría la base aunque todos reciban 429.
 * FAIL-OPEN, como el login: una falla del límite no deja a nadie afuera.
 */
export async function activationIpRetryAfter(ipAddress: string): Promise<number | null> {
  try {
    const { rows } = await query<{
      n: string; oldest: string | null; unknown_n: string; unknown_oldest: string | null;
    }>(
      `select count(*) filter (where created_at > now() - ($2 || ' minutes')::interval
                                 and failure_reason is distinct from $3)          as n,
              min(created_at) filter (where created_at > now() - ($2 || ' minutes')::interval
                                        and failure_reason is distinct from $3)   as oldest,
              count(*) filter (where failure_reason = $4)                         as unknown_n,
              min(created_at) filter (where failure_reason = $4)                  as unknown_oldest
         from mobile_login_attempts
        where attempt_kind = 'activate'
          and ip_address = $1
          and created_at > now() - interval '1 hour'`,
      [ipAddress, String(ACTIVATION_WINDOW_IP_MINUTES), REASON_SAME_PENDING, REASON_UNKNOWN_CUIT],
    );
    const r = rows[0];
    if (Number(r.unknown_n) >= ACTIVATION_MAX_UNKNOWN_CUIT_PER_IP_HOUR) {
      return retryAfterFrom(r.unknown_oldest, 60);
    }
    if (Number(r.n) >= ACTIVATION_MAX_PER_IP) {
      return retryAfterFrom(r.oldest, ACTIVATION_WINDOW_IP_MINUTES);
    }
    return null;
  } catch (err) {
    console.error('[activate] límite por IP no disponible (se sigue):', (err as Error).message);
    return null;
  }
}

/** Segundos hasta que el registro más viejo sale de la ventana (mínimo 1). */
function retryAfterFrom(oldest: string | null, windowMinutes: number): number {
  if (!oldest) return windowMinutes * 60;
  const ms = new Date(oldest).getTime() + windowMinutes * 60_000 - Date.now();
  return Math.max(1, Math.ceil(ms / 1000));
}

// ---------------------------------------------------------------------
// POST: crear la solicitud (o devolver la pendiente)
// ---------------------------------------------------------------------

/**
 * Solicitud pendiente y vigente de esta instalación, o null. Se mira ANTES
 * del límite por IP: el reintento de un teléfono que ya tiene su solicitud
 * (se le cortó la red después del 200) no recibe 429.
 */
export async function findPendingRequest(installationId: string): Promise<string | null> {
  const { rows } = await query<{ id: string }>(
    `select id from mobile_activation_requests
      where installation_id = $1 and status = 'pending' and expires_at > now()
      limit 1`,
    [installationId],
  );
  return rows[0]?.id ?? null;
}

export type CreateResult =
  | { kind: 'created' | 'same_pending'; requestId: string }
  | { kind: 'cuit_not_registered' }
  | { kind: 'rate_limited'; retryAfter: number };

interface PendingRow {
  id: string;
  vencida: boolean;
}

export async function createActivationRequest(
  input: ActivationInput,
  appVersion: string | null,
): Promise<CreateResult> {
  const { rows: tenants } = await query<{ id: string }>(
    `select id from tenants where cuit = $1 limit 1`,
    [input.cuit],
  );
  const tenant = tenants[0];
  if (!tenant) return { kind: 'cuit_not_registered' };

  // Pendiente de esta instalación: la misma se devuelve (idempotente, sin
  // cambiar sus datos). Si ya venció, se marca vencida y se crea otra.
  const { rows: pend } = await query<PendingRow>(
    `select id, (expires_at < now()) as vencida
       from mobile_activation_requests
      where installation_id = $1 and status = 'pending'
      limit 1`,
    [input.installationId],
  );
  if (pend[0] && !pend[0].vencida) {
    return { kind: 'same_pending', requestId: pend[0].id };
  }
  if (pend[0]?.vencida) {
    await query(
      `update mobile_activation_requests set status = 'expired'
        where id = $1 and status = 'pending'`,
      [pend[0].id],
    );
  }

  // 3 solicitudes nuevas por instalación por hora.
  const { rows: cnt } = await query<{ n: string; oldest: string | null }>(
    `select count(*) as n, min(created_at) as oldest
       from mobile_activation_requests
      where installation_id = $1 and created_at > now() - interval '1 hour'`,
    [input.installationId],
  );
  if (Number(cnt[0].n) >= ACTIVATION_MAX_NEW_PER_INSTALLATION_HOUR) {
    return { kind: 'rate_limited', retryAfter: retryAfterFrom(cnt[0].oldest, 60) };
  }

  try {
    const { rows } = await query<{ id: string }>(
      `insert into mobile_activation_requests
         (tenant_id, installation_id, document, full_name, company_cuit, app_version)
       values ($1, $2, $3, $4, $5, $6)
       returning id`,
      [
        tenant.id,
        input.installationId,
        input.document,
        input.fullName,
        input.cuit,
        appVersion?.slice(0, 20) || null,
      ],
    );
    return { kind: 'created', requestId: rows[0].id };
  } catch (err) {
    // Dos pedidos simultáneos de la misma instalación: el índice único de
    // pendientes deja pasar uno; el otro devuelve esa misma solicitud.
    if (isUniqueViolation(err, 'uq_activation_pending_por_instalacion')) {
      const { rows } = await query<{ id: string }>(
        `select id from mobile_activation_requests
          where installation_id = $1 and status = 'pending' limit 1`,
        [input.installationId],
      );
      if (rows[0]) return { kind: 'same_pending', requestId: rows[0].id };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------
// GET: estado de la solicitud y entrega de la credencial
// ---------------------------------------------------------------------

export type StatusResult =
  | { kind: 'not_found' }
  | { kind: 'rate_limited'; retryAfter: number }
  | { kind: 'pending' }
  | { kind: 'expired' }
  | { kind: 'rejected'; reason: string }
  | {
      kind: 'approved';
      tenantId: string;
      deviceToken: string | null;
      driver: { documentID: string; name: string };
    };

interface RequestRow {
  id: string;
  tenant_id: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  vencida: boolean;
  full_name: string;
  reject_reason: string | null;
  device_id: string | null;
  poll_count: number;
  poll_retry_after: number;
}

interface DeviceRow {
  status: 'active' | 'revoked';
  last_seen_at: string | null;
  driver_document: string | null;
  driver_name: string | null;
}

/** `rtd_` + 40 caracteres base64url (30 bytes aleatorios). */
function newDeviceToken(): string {
  return DEVICE_TOKEN_PREFIX + randomBytes(30).toString('base64url');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Lee la solicitud de `requestId` que pidió `installationId` y responde su
 * estado. Todo en una transacción con la fila bloqueada: dos consultas
 * simultáneas no generan dos credenciales válidas a la vez (la segunda ve el
 * hash que dejó la primera y lo reemplaza, como dice el contrato).
 */
export async function getActivationStatus(
  requestId: string,
  installationId: string,
): Promise<StatusResult> {
  return withTransaction(async (client) => {
    // Contador de consultas por minuto, en la misma fila (sin tabla aparte).
    const { rows } = await client.query<RequestRow>(
      `update mobile_activation_requests
          set last_polled_at = now(),
              poll_count = case
                when poll_window_started_at > now() - interval '1 minute' then poll_count + 1
                else 1 end,
              poll_window_started_at = case
                when poll_window_started_at > now() - interval '1 minute' then poll_window_started_at
                else now() end
        where id = $1 and installation_id = $2
        returning id, tenant_id, status, (expires_at < now()) as vencida, full_name,
                  reject_reason, device_id, poll_count,
                  greatest(1, ceil(extract(epoch from
                    (poll_window_started_at + interval '1 minute' - now()))))::int
                    as poll_retry_after`,
      [requestId, installationId],
    );
    const req = rows[0];
    if (!req) return { kind: 'not_found' };

    if (req.poll_count > ACTIVATION_MAX_POLLS_PER_MINUTE) {
      return { kind: 'rate_limited', retryAfter: req.poll_retry_after };
    }

    if (req.status === 'pending' && req.vencida) {
      await client.query(
        `update mobile_activation_requests set status = 'expired' where id = $1`,
        [req.id],
      );
      return { kind: 'expired' };
    }
    if (req.status === 'pending') return { kind: 'pending' };
    if (req.status === 'expired') return { kind: 'expired' };
    if (req.status === 'rejected') {
      return { kind: 'rejected', reason: req.reject_reason ?? '' };
    }

    // approved
    const { rows: devs } = await client.query<DeviceRow>(
      `select md.status, md.last_seen_at,
              d.document as driver_document, d.full_name as driver_name
         from mobile_devices md
         join drivers d on d.id = md.driver_id
        where md.id = $1
        for update of md`,
      [req.device_id],
    );
    const dev = devs[0];
    if (!dev) {
      // Aprobada sin teléfono: no debería pasar (la función de aprobación
      // crea los dos juntos). Sin teléfono no hay credencial que entregar.
      console.error('[activate] solicitud aprobada sin teléfono:', req.id);
      return { kind: 'not_found' };
    }
    // El nombre del conductor de la base; si está vacío, el que tipeó en la
    // solicitud (el contrato lo declara string, nunca null).
    const driver = {
      documentID: (dev.driver_document ?? '').trim(),
      name: dev.driver_name?.trim() || req.full_name,
    };

    // Teléfono dado de baja, o credencial ya usada (primer uso con Bearer):
    // approved sin credencial. No se entrega una que daría 403 ni se pisa
    // la que el teléfono ya guardó.
    if (dev.status !== 'active' || dev.last_seen_at !== null) {
      return { kind: 'approved', tenantId: req.tenant_id, deviceToken: null, driver };
    }

    const token = newDeviceToken();
    await client.query(`update mobile_devices set token_hash = $1 where id = $2`, [
      sha256Hex(token),
      req.device_id,
    ]);
    return { kind: 'approved', tenantId: req.tenant_id, deviceToken: token, driver };
  });
}
