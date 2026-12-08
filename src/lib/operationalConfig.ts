import { query } from './db';

/** Fila de tenant_mobile_config (los CHECK de rango viven en la base). */
interface ConfigRow {
  heartbeat_interval_minutes: number;
  stop_threshold_minutes: number;
  interval_moving_seconds: number;
  interval_idle_seconds: number;
  min_displacement_meters: number;
  max_accuracy_meters: number;
  auto_resume_minutes: number;
}

/** Objeto `config` de la respuesta — contrato en CONTRATO_CONFIG_OPERATIVA.md. */
export interface OperationalConfig {
  heartbeatIntervalMinutes: number;
  stopThresholdMinutes: number;
  intervalMovingSeconds: number;
  intervalIdleSeconds: number;
  minDisplacementMeters: number;
  maxAccuracyMeters: number;
  autoResumeMinutes: number;
}

/**
 * Configuración operativa del tenant (login y activación aprobada).
 *
 * - Sin fila para el tenant → undefined → la clave `config` se OMITE de la
 *   respuesta (ni null ni objeto vacío). Los defaults viven en la app:
 *   duplicarlos acá crearía dos fuentes de verdad.
 * - Cualquier fallo (tabla inaccesible, timeout) → undefined + error en el
 *   log. Un problema de configuración jamás deja a un conductor sin poder
 *   trabajar: la respuesta sale igual.
 *
 * Query SEPARADA y no LEFT JOIN a propósito: con un JOIN, un problema en
 * tenant_mobile_config voltearía la consulta principal.
 *
 * @param logTag prefijo del log (`login`, `activate`).
 */
export async function fetchOperationalConfig(
  tenantId: string,
  logTag: string,
): Promise<OperationalConfig | undefined> {
  try {
    const { rows } = await query<ConfigRow>(
      `select heartbeat_interval_minutes,
              stop_threshold_minutes,
              interval_moving_seconds,
              interval_idle_seconds,
              min_displacement_meters,
              max_accuracy_meters,
              auto_resume_minutes
         from tenant_mobile_config
        where tenant_id = $1
        limit 1`,
      [tenantId],
    );
    const row = rows[0];
    if (!row) return undefined;
    // snake_case (base) → camelCase (JSON), uno a uno.
    return {
      heartbeatIntervalMinutes: row.heartbeat_interval_minutes,
      stopThresholdMinutes: row.stop_threshold_minutes,
      intervalMovingSeconds: row.interval_moving_seconds,
      intervalIdleSeconds: row.interval_idle_seconds,
      minDisplacementMeters: row.min_displacement_meters,
      maxAccuracyMeters: row.max_accuracy_meters,
      autoResumeMinutes: row.auto_resume_minutes,
    };
  } catch (err) {
    console.error(
      `[${logTag}] config operativa no disponible (la respuesta sale sin config):`,
      (err as Error).message,
    );
    return undefined;
  }
}
