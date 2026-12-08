import { query } from './db';
import { forbidden, serverError, unauthorized } from './http';
import { sha256Hex } from './activation';
import {
  DEVICE_SEEN_THROTTLE_SECONDS,
  DEVICE_TOKEN_RE,
  MOBILE_AVL_USER_CODE,
  LOGIN_MAX_FAILURES_IDENTITY,
  LOGIN_MAX_FAILURES_IP,
  LOGIN_WINDOW_MINUTES,
} from './config';

export const API_KEY_HEADER = 'x-hub-api-key';

export interface AuthContext {
  avlUserId: string;
  tenantId: string;
  userAvlCode: string;
  /** Solo con Bearer (app 1.2.0): el teléfono activado y su conductor. */
  device?: DeviceContext;
}

export interface DeviceContext {
  id: string;
  driverId: string;
  installationId: string;
}

interface DeviceRow {
  id: string;
  tenant_id: string;
  driver_id: string;
  installation_id: string;
  status: string;
  avl_id: string | null;
  avl_code: string | null;
  avl_active: boolean | null;
  driver_status: string | null;
}

/** Versión de la app del header X-App-Version (opcional, recortada). */
export function appVersionOf(req: Request): string | null {
  return req.headers.get('x-app-version')?.trim().slice(0, 20) || null;
}

/** Token del header `Authorization: Bearer ...`, o null si no vino. */
function bearerToken(req: Request): string | null {
  const h = req.headers.get('authorization')?.trim();
  if (!h) return null;
  // Otro esquema (por ejemplo Basic de un proxy) no es la credencial del
  // teléfono: se ignora y sigue el camino de X-Hub-Api-Key.
  if (!/^bearer(\s|$)/i.test(h)) return null;
  return h.slice(6).trim();
}

/**
 * Credencial propia del teléfono (1.2.0). Misma regla 401 ≠ 403:
 *   - token mal formado o cuyo sha256 no está en mobile_devices → 401;
 *   - teléfono dado de baja (status revoked) → 403.
 * La ingesta firma con el avl_user compartido del tenant, igual que la 1.1.x.
 */
async function authenticateBearer(
  req: Request,
  token: string,
): Promise<{ ctx: AuthContext } | { error: Response }> {
  if (!DEVICE_TOKEN_RE.test(token)) {
    return { error: unauthorized('Credencial del teléfono desconocida') };
  }
  const { rows } = await query<DeviceRow>(
    `select md.id, md.tenant_id, md.driver_id, md.installation_id, md.status,
            au.id as avl_id, au.user_avl_code as avl_code, au.is_active as avl_active,
            d.status as driver_status
       from mobile_devices md
       left join drivers d on d.id = md.driver_id
       left join avl_users au
         on au.tenant_id = md.tenant_id and au.user_avl_code = $2
      where md.token_hash = $1
      limit 1`,
    [sha256Hex(token), MOBILE_AVL_USER_CODE],
  );
  const dev = rows[0];
  if (!dev) return { error: unauthorized('Credencial del teléfono desconocida') };
  if (dev.status !== 'active') return { error: forbidden('Este teléfono fue dado de baja') };
  // Bajas del operador que también cortan al teléfono: el conductor inactivo,
  // o el avl_user compartido desactivado (el mismo corte que la 1.1.x).
  if (dev.driver_status !== 'active') {
    return { error: forbidden('Conductor dado de baja por el operador') };
  }
  if (dev.avl_active === false) return { error: forbidden('Credencial revocada por el operador') };
  if (!dev.avl_id || !dev.avl_code) {
    console.error('[auth] tenant sin avl_user', MOBILE_AVL_USER_CODE, dev.tenant_id);
    return { error: serverError('El operador no tiene configurado el usuario de ingesta mobile') };
  }

  // Primer uso: desde acá activationStatus deja de entregar credenciales.
  // Nunca tumba el pedido.
  try {
    await query(
      `update mobile_devices
          set last_seen_at = now(), app_version = coalesce($2, app_version)
        where id = $1
          and (last_seen_at is null
               or last_seen_at < now() - ($3 || ' seconds')::interval
               or ($2::text is not null and app_version is distinct from $2))`,
      [dev.id, appVersionOf(req), String(DEVICE_SEEN_THROTTLE_SECONDS)],
    );
  } catch (err) {
    console.error('[auth] no se pudo actualizar last_seen_at (se sigue):', (err as Error).message);
  }

  return {
    ctx: {
      avlUserId: dev.avl_id,
      tenantId: dev.tenant_id,
      userAvlCode: dev.avl_code,
      device: { id: dev.id, driverId: dev.driver_id, installationId: dev.installation_id },
    },
  };
}

/** Endpoints que aceptan SOLO Bearer (trip-authorizations). */
export async function authenticateDevice(
  req: Request,
): Promise<{ ctx: AuthContext & { device: DeviceContext } } | { error: Response }> {
  const token = bearerToken(req);
  if (token === null) {
    return { error: unauthorized('Falta la credencial del teléfono (Authorization: Bearer)') };
  }
  const r = await authenticateBearer(req, token);
  if ('error' in r) return r;
  return { ctx: r.ctx as AuthContext & { device: DeviceContext } };
}

interface AvlUserRow {
  id: string;
  tenant_id: string;
  user_avl_code: string;
  is_active: boolean;
}

/**
 * Autenticación de todos los endpoints salvo login.
 *
 * Distinción DELIBERADA y no negociable (§0.1):
 *   - header ausente o api_key que NO EXISTE  → 401 (la app sigue trackeando)
 *   - api_key que EXISTE con is_active=false  → 403 (la app detiene el tracking)
 *
 * Devuelve el contexto, o una Response de error lista para retornar.
 */
export async function authenticate(
  req: Request,
): Promise<{ ctx: AuthContext } | { error: Response }> {
  // Si llegan los dos headers, manda el Bearer (contrato 1.2.0).
  const token = bearerToken(req);
  if (token !== null) return authenticateBearer(req, token);

  const apiKey = req.headers.get(API_KEY_HEADER)?.trim();
  if (!apiKey) {
    return { error: unauthorized('Falta el header X-Hub-Api-Key') };
  }

  const { rows } = await query<AvlUserRow>(
    `select id, tenant_id, user_avl_code, is_active
       from avl_users
      where api_key = $1
      limit 1`,
    [apiKey],
  );

  const user = rows[0];

  // La key no existe: typo o credencial vieja. NUNCA 403 acá.
  if (!user) {
    return { error: unauthorized('API Key desconocida') };
  }

  // La key existe pero el operador la dio de baja: esto SÍ es 403.
  if (!user.is_active) {
    return { error: forbidden('Credencial revocada por el operador') };
  }

  return {
    ctx: {
      avlUserId: user.id,
      tenantId: user.tenant_id,
      userAvlCode: user.user_avl_code,
    },
  };
}

// ---------------------------------------------------------------------
// Rate limit de login — contra mobile_login_attempts.
//
// Reemplaza el conteo en memoria del proceso (que era por instancia de
// Vercel, no global). La tabla registra CADA intento, exitoso o fallido, y
// el bloqueo cuenta solo los fallidos de la ventana: 5 por documento+patente
// o 20 por IP en 15 minutos.
// ---------------------------------------------------------------------

/** IP y user agent del request. En Vercel la IP viene en x-forwarded-for
 *  (primer salto); si falta, centinela 'unknown' — la columna es NOT NULL y
 *  un header ausente jamás puede tumbar un login. */
export function extractClientContext(req: Request): { ipAddress: string; userAgent: string | null } {
  const forwarded = req.headers.get('x-forwarded-for');
  const ipAddress = forwarded?.split(',')[0]?.trim() || 'unknown';
  // El user agent se recorta: la columna es text y cada intento escribe una
  // fila, así que un valor enorme por pedido llenaría la base.
  return {
    ipAddress: ipAddress.slice(0, 45),
    userAgent: req.headers.get('user-agent')?.slice(0, 200) ?? null,
  };
}

/**
 * @returns segundos de Retry-After si está bloqueado, o null si puede seguir.
 *
 * FAIL-OPEN deliberado: si la consulta falla (base inaccesible), se loguea y
 * el login continúa. Dejar a todos los conductores afuera por una falla del
 * anti-fuerza-bruta sería peor que el riesgo que mitiga.
 */
export async function isLoginRateLimited(
  documentId: string,
  plate: string,
  ipAddress: string,
): Promise<number | null> {
  try {
    const { rows } = await query<{
      ident_failures: string;
      ip_failures: string;
      ident_oldest: string | null;
      ip_oldest: string | null;
    }>(
      `select
         count(*) filter (where document_id = $1 and plate = $2)          as ident_failures,
         count(*) filter (where ip_address = $3)                          as ip_failures,
         min(created_at) filter (where document_id = $1 and plate = $2)   as ident_oldest,
         min(created_at) filter (where ip_address = $3)                   as ip_oldest
       from mobile_login_attempts
      where success = false
        -- Sin los fallos de la activación (todos sus motivos empiezan con
        -- 'activate_'). Por el motivo y no por attempt_kind: así el límite
        -- del login no depende de una columna nueva.
        and left(coalesce(failure_reason, ''), 9) <> 'activate_'
        -- Ni los del canje de códigos de viaje (límite propio, ver
        -- tripAuthorizations.ts): no pueden bloquear el login de la 1.1.x.
        and left(coalesce(failure_reason, ''), 10) <> 'trip_code_'
        and created_at > now() - ($4 || ' minutes')::interval
        and ((document_id = $1 and plate = $2) or ip_address = $3)`,
      [documentId, plate, ipAddress, String(LOGIN_WINDOW_MINUTES)],
    );
    const r = rows[0];
    const identBlocked = Number(r.ident_failures) >= LOGIN_MAX_FAILURES_IDENTITY;
    const ipBlocked = Number(r.ip_failures) >= LOGIN_MAX_FAILURES_IP;
    if (!identBlocked && !ipBlocked) return null;

    // El bloqueo se levanta cuando el fallo más viejo sale de la ventana.
    const oldest = identBlocked ? r.ident_oldest : r.ip_oldest;
    if (!oldest) return LOGIN_WINDOW_MINUTES * 60;
    const liftMs = new Date(oldest).getTime() + LOGIN_WINDOW_MINUTES * 60_000 - Date.now();
    return Math.max(1, Math.ceil(liftMs / 1000));
  } catch (err) {
    console.error('[auth] rate limit no disponible (el login sigue):', (err as Error).message);
    return null;
  }
}

/**
 * Registra un intento de login. NUNCA puede tumbar el login: cualquier fallo
 * del INSERT se loguea y se sigue — misma regla que la config operativa.
 * Los valores se truncan al ancho real de cada columna para que un input
 * largo no convierta el registro en un error.
 */
export async function recordLoginAttempt(attempt: {
  documentId: string;
  plate: string;
  ipAddress: string;
  userAgent: string | null;
  success: boolean;
  failureReason?: string;
}): Promise<void> {
  try {
    await query(
      `insert into mobile_login_attempts
         (document_id, plate, ip_address, user_agent, success, failure_reason)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        attempt.documentId.slice(0, 20),
        attempt.plate.slice(0, 10),
        (attempt.ipAddress || 'unknown').slice(0, 45),
        attempt.userAgent,
        attempt.success,
        attempt.failureReason?.slice(0, 50) ?? null,
      ],
    );
  } catch (err) {
    console.error('[auth] no se pudo registrar el intento de login (se sigue):', (err as Error).message);
  }
}
