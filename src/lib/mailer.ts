import { createTransport } from 'nodemailer';

/**
 * Envío de emails con transporte intercambiable por variables de entorno.
 *
 * - SMTP propio (preferido): se activa con `SMTP_HOST`. Usa `SMTP_PORT`
 *   (587 por defecto), `SMTP_SECURE` ("true" para el puerto 465, TLS directo;
 *   en 587 se negocia STARTTLS), `SMTP_USER` y `SMTP_PASS`.
 * - Resend (respaldo): si no hay `SMTP_HOST`, se usa `RESEND_API_KEY`.
 *
 * El remitente es siempre `ALERTS_FROM_EMAIL`. Cambiar de proveedor es
 * cambiar variables en Vercel; el código no se toca.
 */

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
}

export type MailTransport = 'smtp' | 'resend' | 'none';

export function mailTransport(): MailTransport {
  if (process.env.SMTP_HOST) return 'smtp';
  if (process.env.RESEND_API_KEY) return 'resend';
  return 'none';
}

/**
 * Variables que faltan para que el transporte elegido pueda enviar.
 * Lo usa el health: un nombre por variable, nunca su valor.
 */
export function missingMailEnv(): string[] {
  const missing: string[] = [];
  if (!process.env.ALERTS_FROM_EMAIL) missing.push('ALERTS_FROM_EMAIL');
  switch (mailTransport()) {
    case 'smtp':
      if (!process.env.SMTP_USER) missing.push('SMTP_USER');
      if (!process.env.SMTP_PASS) missing.push('SMTP_PASS');
      break;
    case 'resend':
      break;
    case 'none':
      missing.push('SMTP_HOST (o RESEND_API_KEY)');
      break;
  }
  return missing;
}

// Transporte SMTP a nivel de módulo: Vercel reutiliza la instancia entre
// requests, así no se renegocia la configuración en cada aviso.
let smtp: ReturnType<typeof createTransport> | null = null;

function smtpTransport(): ReturnType<typeof createTransport> {
  if (!smtp) {
    const port = Number(process.env.SMTP_PORT ?? 587);
    smtp = createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      // Sin usuario no se autentica (relay interno); el health lo marca igual.
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
      // Mismo presupuesto que el resto de los avisos: nunca colgar la función.
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
    });
  }
  return smtp;
}

export async function sendMail(msg: MailMessage): Promise<void> {
  const from = process.env.ALERTS_FROM_EMAIL;
  const transport = mailTransport();
  if (!from || transport === 'none') {
    console.warn('[mailer] sin transporte de email configurado (SMTP_HOST o RESEND_API_KEY) o sin ALERTS_FROM_EMAIL');
    return;
  }

  if (transport === 'smtp') {
    await smtpTransport().sendMail({ from, to: msg.to, subject: msg.subject, html: msg.html });
    return;
  }

  const base = process.env.RESEND_BASE_URL ?? 'https://api.resend.com';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(`${base}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, html: msg.html }),
      signal: controller.signal,
    });
    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 200);
      } catch {
        // sin detalle
      }
      throw new Error(`Resend respondió ${res.status}: ${detail}`);
    }
  } finally {
    clearTimeout(timer);
  }
}
