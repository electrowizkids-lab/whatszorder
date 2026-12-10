// src/mailer.ts — how Yanvio sends email
// ─────────────────────────────────────────────────────────────
// Used by the website's Contact page (contact.ts). Two ways to send,
// chosen by the settings on Render; the first one set is used:
//
//   RESEND_API_KEY     Resend (resend.com), over HTTPS. Works on every
//                      Render plan. The sending address must be on a
//                      domain verified in Resend (yanvio.com).
//   SMTP_HOST          an ordinary mailbox, e.g. Hostinger: smtp.hostinger.com,
//   SMTP_USER          with the mailbox's address and password
//   SMTP_PASS          (SMTP_PORT: 465 unless set; 587 works too).
//                      Render's free plan blocks these ports: there,
//                      use Resend, or a paid instance.
//
//   MAIL_FROM          who the email is from, e.g.
//                      "Yanvio website <info@yanvio.com>". With SMTP it
//                      must be the mailbox itself (that's the default).
//
// No password or key is ever logged or shown: only which way is set up.
// ─────────────────────────────────────────────────────────────
import axios from 'axios';

export type Mail = { to: string[]; subject: string; text: string; html?: string; replyTo?: string | null };
export type MailerKind = 'resend' | 'smtp';

const env = (k: string) => String(process.env[k] || '').trim();
const smtpPort = () => (env('SMTP_PORT') ? Number(env('SMTP_PORT')) : 465);   // 465 unless set

export function mailerKind(): MailerKind | null {
  if (env('RESEND_API_KEY')) return 'resend';
  if (env('SMTP_HOST')) return 'smtp';
  return null;
}

// "Yanvio website <info@yanvio.com>"
export function mailFrom(): string {
  const set = env('MAIL_FROM');
  if (set) return set;
  if (mailerKind() === 'smtp' && env('SMTP_USER').includes('@')) return `Yanvio website <${env('SMTP_USER')}>`;
  return 'Yanvio website <website@yanvio.com>';
}

// Why email can't be sent, in plain words, or null when it can be tried.
export function mailerProblem(): string | null {
  const kind = mailerKind();
  if (!kind) return 'No way to send email is set up: add RESEND_API_KEY, or SMTP_HOST, SMTP_USER and SMTP_PASS, on Render.';
  if (kind === 'smtp') {
    if (!env('SMTP_USER') || !env('SMTP_PASS')) return 'SMTP_HOST is set, but SMTP_USER or SMTP_PASS is missing on Render.';
    const p = smtpPort();
    if (!Number.isInteger(p) || p < 1 || p > 65535) return 'SMTP_PORT isn’t a port number.';
  }
  const from = mailFrom();
  if (!/<[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+>$|^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+$/.test(from)) return 'MAIL_FROM isn’t an email address, e.g. Yanvio website <info@yanvio.com>.';
  return null;
}

// Which way, for the log and the Admin page (never the secrets).
export function mailerLabel(): string {
  const kind = mailerKind();
  if (kind === 'resend') return 'Resend';
  if (kind === 'smtp') return `${env('SMTP_HOST')}:${smtpPort()}`;
  return 'off';
}

// The words for what went wrong, for the Admin page and the log.
function explain(e: any): string {
  const kind = mailerKind();
  if (kind === 'resend') {
    const status = e?.response?.status;
    const msg = String(e?.response?.data?.message || e?.message || 'unknown error').slice(0, 200);
    if (status === 401 || (status === 403 && /api key/i.test(msg))) return `Resend refused the API key (${msg}). Check RESEND_API_KEY on Render.`;
    if (status === 403 || /domain/i.test(msg)) return `Resend: ${msg.replace(/[.\s]+$/, '')}. The sending address must be on a domain verified in Resend.`;
    if (status === 422) return `Resend: ${msg}`;
    if (status === 429) return 'Resend says too many emails just now; it will be tried again.';
    if (status) return `Resend answered ${status}: ${msg}`;
    return `Resend couldn’t be reached (${msg}).`;
  }
  const code = String(e?.code || '');
  const where = `${env('SMTP_HOST')}:${smtpPort()}`;
  if (code === 'EAUTH') return `The mailbox refused the sign-in (${String(e?.response || e?.message || '').slice(0, 120)}). Check SMTP_USER and SMTP_PASS on Render.`;
  if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ECONNREFUSED', 'ENOTFOUND', 'EDNS'].includes(code) || /timeout/i.test(String(e?.message))) {
    return `Couldn’t reach ${where} (${code || 'timed out'}). On Render’s free plan email ports are blocked: use Resend, or a paid instance.`;
  }
  if (code === 'EENVELOPE' || e?.responseCode) return `The mail server refused it: ${String(e?.response || e?.message || '').slice(0, 160)}`;
  return `${String(e?.message || 'unknown error').slice(0, 200)}`;
}

let transport: any = null;
let transportKey = '';
function smtp() {
  const key = [env('SMTP_HOST'), smtpPort(), env('SMTP_USER'), env('SMTP_PASS')].join('|');
  if (!transport || key !== transportKey) {
    // nodemailer has no types of its own in this version; it's used as plain JS
    const nodemailer: any = require('nodemailer');
    const port = smtpPort();
    transport = nodemailer.createTransport({
      host: env('SMTP_HOST'),
      port,
      secure: port === 465,             // 465: TLS from the start
      requireTLS: port === 587,         // 587: must upgrade before signing in
      auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
    transportKey = key;
  }
  return transport;
}

export class MailError extends Error {}

// Sends it, or throws a MailError that says why in plain words.
export async function sendMail(m: Mail): Promise<{ id: string | null; via: string }> {
  const problem = mailerProblem();
  if (problem) throw new MailError(problem);
  const to = m.to.map(t => t.trim()).filter(Boolean);
  if (!to.length) throw new MailError('There’s nobody to send it to (CONTACT_TO is empty).');
  try {
    if (mailerKind() === 'resend') {
      const r = await axios.post('https://api.resend.com/emails', {
        from: mailFrom(), to, subject: m.subject, text: m.text,
        ...(m.html ? { html: m.html } : {}),
        ...(m.replyTo ? { reply_to: m.replyTo } : {}),
      }, {
        headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
        timeout: 20_000,
      });
      return { id: r.data?.id || null, via: 'Resend' };
    }
    const info = await smtp().sendMail({
      from: mailFrom(), to, subject: m.subject, text: m.text,
      ...(m.html ? { html: m.html } : {}),
      ...(m.replyTo ? { replyTo: m.replyTo } : {}),
    });
    return { id: info?.messageId || null, via: mailerLabel() };
  } catch (e: any) {
    throw new MailError(explain(e));
  }
}
