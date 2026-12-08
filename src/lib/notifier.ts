import crypto from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { query } from './db';
import type { AuthContext } from './auth';
import { alertSubject, eventLabel } from './config';
import { sendMail } from './mailer';
import type { NotifiableEvent } from './telemetry';

/**
 * Notificador de eventos críticos (§4.8) — puente hasta que Rusertech Web
 * esté en línea y corra el EventEngine.
 *
 * REGLA DE LATENCIA (crítica): el aviso NUNCA retrasa la respuesta HTTP del
 * ingest. El presupuesto de <5 s del SOS es para que el dato quede
 * persistido, no para que salgan los emails.
 */

interface ChannelRow {
  channel_type: 'email' | 'webhook';
  target: string;
  secret: string | null;
  notify_codes: string[];
}

/**
 * Ejecuta la promesa DESPUÉS de responder. En Vercel usa waitUntil() para que
 * la función siga viva; fuera de Vercel simplemente se deja correr.
 */
export function after(promise: Promise<unknown>): void {
  const swallowed = promise.catch((err) =>
    console.error('[notifier] fallo despachando avisos:', err),
  );
  try {
    // En Vercel, waitUntil() mantiene viva la función tras responder, así que
    // el email/webhook NUNCA entra en el presupuesto de latencia del SOS.
    waitUntil(swallowed);
  } catch {
    // Fuera de Vercel (tests locales) no hay contexto de request: la promesa
    // corre igual, solo que sin la garantía de waitUntil.
  }
}

/**
 * Despacha los avisos de los eventos que correspondan.
 * Un canal que falla se loguea y no frena a los demás (Promise.allSettled).
 */
export async function dispatchAlerts(
  ctx: AuthContext,
  events: NotifiableEvent[],
): Promise<void> {
  if (events.length === 0) return;

  const codes = [...new Set(events.map((e) => e.code))];

  const { rows: channels } = await query<ChannelRow>(
    `select channel_type, target, secret, notify_codes
       from mobile_alert_channels
      where tenant_id = $1 and is_active = true and notify_codes && $2::text[]`,
    [ctx.tenantId, codes],
  );

  const opsEmail = process.env.RUSERTECH_OPS_EMAIL;
  const tasks: Promise<unknown>[] = [];

  for (const event of events) {
    // 1) Rusertech siempre. Solo para los códigos que algún canal escucha,
    //    o para MOB_SOS, que es crítico por definición.
    const watched =
      event.code === 'MOB_SOS' ||
      channels.some((c) => c.notify_codes.includes(event.code));
    if (!watched) continue;

    if (opsEmail) tasks.push(sendEmail(opsEmail, event));

    // 2) Canales del cliente del tenant.
    for (const ch of channels) {
      if (!ch.notify_codes.includes(event.code)) continue;
      if (ch.channel_type === 'email') tasks.push(sendEmail(ch.target, event));
      else tasks.push(sendWebhook(ch.target, ch.secret, event));
    }
  }

  const results = await Promise.allSettled(tasks);
  const failed = results.filter((r) => r.status === 'rejected').length;
  if (failed > 0) console.error(`[notifier] ${failed}/${results.length} avisos fallaron`);
}

// ---------------------------------------------------------------------
// Email (transporte en mailer.ts: SMTP propio o Resend)
// ---------------------------------------------------------------------

const mapsLink = (lat: number, lng: number) =>
  `https://www.google.com/maps?q=${lat},${lng}`;

const TZ = 'America/Argentina/Buenos_Aires';

async function sendEmail(to: string, e: NotifiableEvent): Promise<void> {
  const fecha = new Date(e.timestamp).toLocaleString('es-AR', { timeZone: TZ });

  // El asunto ya avisa si la ubicación no es la del momento del evento.
  const subject = alertSubject(e.code, e.plate) + subjectSuffix(e) + originSuffix(e);
  const warning = positionWarningText(e);
  // Los valores vienen del payload de la app: se escapan antes de ir al HTML.
  // La advertencia de posición va arriba de todo y otra vez junto a la
  // ubicación: es lo primero que tiene que leer quien despacha la ayuda.
  const html = `
    <h2>${escapeHtml(subject)}</h2>
    ${warning ? `<p style="color:#8a4b00;background:#fff3e0;padding:6px 8px"><b>⚠ ${escapeHtml(warning)}</b></p>` : ''}
    <ul>
      <li><b>Evento:</b> ${escapeHtml(eventLabel(e.code))} (${escapeHtml(e.code)})</li>
      <li><b>Conductor (DNI):</b> ${escapeHtml(e.driverDni ?? 'no informado')}</li>
      <li><b>Patente:</b> ${escapeHtml(e.plate)}</li>
      <li><b>Fecha/hora:</b> ${fecha}</li>
      <li><b>Ubicación:</b> <a href="${mapsLink(e.latitude, e.longitude)}">
          ${e.latitude}, ${e.longitude}</a>${
            warning ? ` <b style="color:#8a4b00;background:#fff3e0">(${escapeHtml(subjectSuffix(e).replace(' · ', ''))})</b>` : ''
          }</li>
      ${e.tripId ? `<li><b>Viaje:</b> ${escapeHtml(e.tripId)}</li>` : ''}
    </ul>`;

  await sendMail({ to, subject, html });
}

/** Sufijo del asunto cuando la ubicación no es la del momento del evento. */
export function subjectSuffix(e: Pick<NotifiableEvent, 'staleLocation' | 'queuedUntilFix'>): string {
  if (e.staleLocation) return ' · posición vieja';
  if (e.queuedUntilFix) return ' · ubicación posterior';
  return '';
}

/**
 * El evento llegó con la credencial de un teléfono que no tiene esa patente
 * autorizada: el aviso sale igual (un SOS nunca se descarta), pero el
 * operador sabe que tiene que verificar el origen antes de actuar.
 */
export function originSuffix(e: Pick<NotifiableEvent, 'authWarning'>): string {
  return e.authWarning === 'patente_distinta' || e.authWarning === 'autorizacion_desconocida'
    ? ' · origen sin verificar'
    : '';
}

/** Antigüedad mínima (s) para dar hora y antigüedad concretas en el aviso. */
const STALE_DETAIL_MIN_SECONDS = 120;

/** Antigüedad (s) desde la que el aviso da también la fecha del fix. */
const STALE_SHOW_DATE_SECONDS = 24 * 3600;

/**
 * Advertencia cuando la ubicación del aviso no es la del momento del evento.
 * Sin esto, el operador podría mandar ayuda a donde el vehículo estuvo antes.
 *
 * La antigüedad la mide el teléfono contra su reloj: se informa como "al
 * menos", con la hora estimada del fix. Sin antigüedad válida, o por debajo
 * de 2 minutos (no debería llegar así), el texto es genérico.
 */
export function positionWarningText(
  e: Pick<NotifiableEvent, 'staleLocation' | 'staleAgeSeconds' | 'queuedUntilFix' | 'timestamp'>,
): string | null {
  if (e.staleLocation) {
    const eventMs = Date.parse(e.timestamp);
    if (
      e.staleAgeSeconds != null &&
      e.staleAgeSeconds >= STALE_DETAIL_MIN_SECONDS &&
      Number.isFinite(eventMs)
    ) {
      const fixDate = new Date(eventMs - e.staleAgeSeconds * 1000);
      const fixTime = fixDate.toLocaleTimeString('es-AR', {
        timeZone: TZ,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
      // Si el fix es de otro día que el aviso (o de un día o más antes), la
      // hora sola se leería como de hoy: se suma la fecha.
      const dia = (d: Date) =>
        d.toLocaleDateString('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
      const fixDia = dia(fixDate);
      const cuando =
        e.staleAgeSeconds >= STALE_SHOW_DATE_SECONDS || fixDia !== dia(new Date(eventMs))
          ? `del ${fixDia} a las ${fixTime}`
          : `de las ${fixTime}`;
      return (
        `Posición vieja: es ${cuando} o antes (al menos ${formatAge(e.staleAgeSeconds)} ` +
        'antes del aviso). El teléfono no tenía GPS al momento del aviso.'
      );
    }
    return 'Posición vieja: el teléfono no tenía GPS al momento del aviso. La ubicación es la última conocida.';
  }
  if (e.queuedUntilFix) {
    return 'El teléfono no tenía ninguna posición al momento del aviso: la ubicación es la del primer GPS posterior.';
  }
  return null;
}

/** 45 s · 12 min · 2 h 5 min. */
export function formatAge(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const min = Math.floor(seconds / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest > 0 ? `${h} h ${rest} min` : `${h} h`;
}

// ---------------------------------------------------------------------
// Webhook con firma HMAC-SHA256
// ---------------------------------------------------------------------

async function sendWebhook(
  url: string,
  secret: string | null,
  e: NotifiableEvent,
): Promise<void> {
  const body = JSON.stringify({
    code: e.code,
    plate: e.plate,
    driverDni: e.driverDni,
    latitude: e.latitude,
    longitude: e.longitude,
    timestamp: e.timestamp,
    tripId: e.tripId,
    staleLocation: e.staleLocation,
    staleAgeSeconds: e.staleAgeSeconds,
    queuedUntilFix: e.queuedUntilFix,
  });

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret) {
    headers['X-Rusertech-Signature'] = crypto
      .createHmac('sha256', secret)
      .update(body)
      .digest('hex');
  }

  // Timeout 5 s, 1 reintento. Sin más: la fiabilidad del webhook es
  // responsabilidad del cliente.
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(url, { method: 'POST', headers, body });
      if (res.ok) return;
      lastErr = new Error(`webhook respondió ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  ms = 5_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
