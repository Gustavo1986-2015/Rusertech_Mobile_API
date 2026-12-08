/**
 * Constantes del contrato. TODO valor que la app o la base graban en piedra
 * vive acá y en ningún otro lado: si mañana cambia el vocabulario de la base
 * o el backend se reemplaza por Rusertech Web, este es el único archivo a tocar.
 */

// --- Vocabulario de trips.status (base del SaaS) -----------------------
// La web usa el vocabulario en ESPAÑOL (verificado en su repo):
// PROGRAMADO / EN_CURSO / FINALIZADO / CANCELADO. Un viaje cerrado con otro
// valor queda en un limbo: la web no lo muestra ni activo ni finalizado.
// Regla: las ESCRITURAS van en español; las LECTURAS toleran también el
// vocabulario heredado en inglés ('in_progress'), igual que el índice único
// de viaje activo, que cubre ambos. Si la web cambia de vocabulario, este
// es el único lugar a tocar. (La API no cancela viajes; si algún día lo
// hace, el valor es 'CANCELADO'.)
export const TRIP_STATUS_ACTIVE = 'EN_CURSO';
export const TRIP_STATUS_ACTIVE_SET = ['EN_CURSO', 'in_progress'];
export const TRIP_STATUS_COMPLETED = 'FINALIZADO';

// --- Vocabulario que ve la APP (contrato de API, no de base) -----------
// TripResponse.status ∈ {"active","completed"} — §3.2 del spec.
export const API_TRIP_STATUS_ACTIVE = 'active';
export const API_TRIP_STATUS_COMPLETED = 'completed';

/** Traduce el status de la base al vocabulario que espera la app. */
export function toApiTripStatus(dbStatus: string): string {
  return (TRIP_STATUS_ACTIVE_SET as readonly string[]).includes(dbStatus)
    ? API_TRIP_STATUS_ACTIVE
    : API_TRIP_STATUS_COMPLETED;
}

// --- Estados operativos del conductor (FIX-10) -------------------------
// CHECK real en trips.driver_state
export const DRIVER_STATE_EN_ROUTE = 'en_route';

/**
 * Códigos MOB_ que cambian el estado operativo del conductor.
 * Cualquier otro código NO toca trips.driver_state.
 */
export const DRIVER_STATE_BY_CODE: Record<string, string> = {
  MOB_WAYPOINT: 'stopped_waypoint',
  MOB_STOP_AUTH: 'stopped_authorized',
  MOB_STOP_SANIT: 'stopped_sanitary',
  MOB_RESUME: DRIVER_STATE_EN_ROUTE,
};

// --- Severidad de trip_events (§4.3) -----------------------------------
export function severityForCode(code: string): string {
  if (code === 'MOB_SOS') return 'critical';
  if (code === 'MOB_STOP') return 'warning'; // parada NO declarada
  return 'info';
}

// --- Etiquetas legibles de los eventos (asunto y cuerpo de los emails) --
// Mismo texto que muestra la app (EventType.displayName). Un código que no
// esté acá se muestra crudo: nunca se pierde el aviso por falta de etiqueta.
export const EVENT_LABEL_BY_CODE: Record<string, string> = {
  MOB_SOS: 'Pedido de ayuda (SOS)',
  MOB_COMM: 'Solicitud de contacto',
  MOB_CHKPT: 'Checkpoint',
  MOB_INCIDENT: 'Incidente',
  MOB_STOP: 'Parada no declarada',
  MOB_LOWBAT: 'Batería baja',
  MOB_WAYPOINT: 'Destino intermedio',
  MOB_STOP_AUTH: 'Parada autorizada',
  MOB_STOP_SANIT: 'Parada sanitaria',
  MOB_RESUME: 'Reanudación de viaje',
};

export const eventLabel = (code: string): string => EVENT_LABEL_BY_CODE[code] ?? code;

/** Asunto del email: "Parada autorizada — FFT540"; 🚨 solo para lo crítico. */
export function alertSubject(code: string, plate: string): string {
  const prefix = severityForCode(code) === 'critical' ? '🚨 ' : '';
  return `${prefix}${eventLabel(code)} — ${plate}`;
}

// --- Límites -----------------------------------------------------------
export const BATCH_MAX_ITEMS = 50;
export const ATTACHMENT_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

// Rate limit de login, contra mobile_login_attempts (global entre instancias).
export const LOGIN_WINDOW_MINUTES = 15;
export const LOGIN_MAX_FAILURES_IDENTITY = 5; // por documento + patente
export const LOGIN_MAX_FAILURES_IP = 20;

// --- Activación por teléfono (1.2.0) -----------------------------------
// Límites del contrato (docs/openapi.yaml, POST y GET /mobile/activate).
export const ACTIVATION_MAX_NEW_PER_INSTALLATION_HOUR = 3; // solicitudes nuevas por fcmUser
export const ACTIVATION_WINDOW_IP_MINUTES = 15;
export const ACTIVATION_MAX_PER_IP = 20; // intentos por IP en la ventana
export const ACTIVATION_MAX_POLLS_PER_MINUTE = 30; // consultas GET por solicitud
// CUIT válido pero de ningún cliente: límite propio, más estricto, para que no
// se pueda recorrer un padrón y armar la lista de clientes.
export const ACTIVATION_MAX_UNKNOWN_CUIT_PER_IP_HOUR = 5;
/** Cada cuántos segundos la app vuelve a consultar una solicitud pendiente. */
export const ACTIVATION_CHECK_AFTER_SECONDS = 10;
/** Prefijo de la credencial del teléfono (`rtd_` + 40 caracteres). */
export const DEVICE_TOKEN_PREFIX = 'rtd_';
/** Forma exacta del deviceToken: base64url de 30 bytes al azar. */
export const DEVICE_TOKEN_RE = /^rtd_[A-Za-z0-9_-]{40}$/;
/** last_seen_at del teléfono se actualiza como mucho una vez por minuto. */
export const DEVICE_SEEN_THROTTLE_SECONDS = 60;

// Autorización por viaje (1.2.0, métodos 14 a 16).
/** 8 caracteres de un alfabeto de 32 sin ambiguos (sin 0/O ni 1/I). */
export const TRIP_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
export const TRIP_CODE_WINDOW_MINUTES = 15;
export const TRIP_CODE_MAX_NOT_FOUND_PER_DEVICE = 5;
export const TRIP_CODE_MAX_NOT_FOUND_PER_IP = 20;
/** D3: el canje de un código `free` crea (o vincula) un viaje trip_type = free. */
export const FREE_TRIP_CREATES_TRIP = true;
/** Tolerancia de la ventana de la autorización al validar la hora de un punto. */
export const AUTH_WINDOW_TOLERANCE_MINUTES = 5;

// avl_user compartido de ingesta mobile: el login devuelve SUS credenciales
// y todo payload viaja con User_avl = este código.
export const MOBILE_AVL_USER_CODE = 'Rusertech_Mobile';

// Duración asumida de un viaje cuando el conductor no declara ninguna.
// Queda registrada en trips.metadata_json para distinguirla de una declarada.
export const PLANNED_HOURS_FALLBACK = 8;

/** Prefijo obligatorio de todo código de evento móvil (§0.2). */
export const MOBILE_CODE_PREFIX = 'MOB_';

/**
 * Clave cuya PRESENCIA en telemetry.raw_payload activa el índice parcial
 * de dedupe `telemetry_mobile_dedupe`. Sin esta clave el dedupe no aplica,
 * así que la API garantiza que siempre esté (ver telemetry.ts).
 */
export const MOBILE_MARKER_KEY = 'MobileCode';

// --- Normalizadores ----------------------------------------------------
export const normalizePlate = (v: string) => v.trim().toUpperCase();
export const normalizeDocument = (v: string) => v.trim();
