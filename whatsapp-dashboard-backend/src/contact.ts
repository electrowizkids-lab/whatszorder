// src/contact.ts — the website's Contact page
// ─────────────────────────────────────────────────────────────
// Until now the Contact page's Send button only opened the visitor's own
// email app (a mailto: link), so on most phones and computers nothing
// was sent. Now the website posts the message here, and Yanvio emails it
// to the team (mailer.ts), with Reply-To set to the visitor, so replying
// to the email answers them.
//
//   POST /public/contact          the form (no login)
//   GET  /api/admin/enquiries     the Admin page: the messages, and
//                                 whether email is set up
//   POST /api/admin/enquiries/test        send a test email now
//   POST /api/admin/enquiries/:id/send    try one again
//   DELETE /api/admin/enquiries/:id       delete one (if someone asks)
//
// Every message is kept in contact_messages (migrate_v17) before it is
// emailed, so none is ever lost: one that couldn't be emailed is tried
// again every 10 minutes for 3 days, and is on the Admin page meanwhile.
// Messages are kept for two years, then deleted.
//
// Spam: a hidden field people never fill in, a minimum time on the page,
// and at most 5 messages per address per 10 minutes (60 an hour in all).
// Bots are told "sent" and nothing happens.
//
// Render settings: CONTACT_TO (who gets them; default info@yanvio.com,
// comma-separated for more), plus the email settings in mailer.ts.
// CONTACT_JOB_MINUTES: how often unsent ones are tried again (default
// 10; 0 = never).
// ─────────────────────────────────────────────────────────────
import { Router, Request, Response, NextFunction } from 'express';
import pool from './db';
import { AuthedRequest } from './auth';
import { isAdmin } from './billing';
import { sendMail, mailerProblem, mailerLabel, mailerKind, mailFrom, MailError } from './mailer';

export const NAME_MAX = 80, EMAIL_MAX = 160, PHONE_MAX = 30, MESSAGE_MAX = 4000;
const MIN_MS_ON_PAGE = 1500;
const RETRY_ATTEMPTS = 6, RETRY_DAYS = 3, KEEP_MONTHS = 24;

export const contactTo = () =>
  String(process.env.CONTACT_TO || 'info@yanvio.com').split(/[\s,;]+/).map(s => s.trim()).filter(s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));

// What stops the team getting emails, in plain words, or null.
const emailProblem = () => mailerProblem() || (contactTo().length ? null : 'CONTACT_TO on Render has no email address in it that works.');

const oneLine = (v: any, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

export type Enquiry = { name: string; email: string | null; phone: string | null; message: string; page: string };

// The form as sent, checked: the enquiry, or what to put right.
// (one flat type: this project's TypeScript settings don't narrow unions)
export function checkEnquiry(b: any): { ok: boolean; e?: Enquiry; field?: string; error?: string } {
  const name = oneLine(b?.name, 200);
  const email = oneLine(b?.email, 400).toLowerCase();
  const phone = oneLine(b?.phone, 100);
  const message = String(b?.message ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (!name) return { ok: false, field: 'name', error: 'Please tell us your name.' };
  if (name.length > NAME_MAX) return { ok: false, field: 'name', error: `Please keep your name to ${NAME_MAX} characters.` };
  if (email && (email.length > EMAIL_MAX || !EMAIL.test(email))) return { ok: false, field: 'email', error: 'That email address doesn’t look right.' };
  const digits = phone.replace(/\D/g, '');
  if (phone && (phone.length > PHONE_MAX || !/^[+()\d\s.-]+$/.test(phone) || digits.length < 7 || digits.length > 15)) {
    return { ok: false, field: 'phone', error: 'That phone number doesn’t look right.' };
  }
  if (!email && !phone) return { ok: false, field: 'email', error: 'Please give an email address or a phone number, so we can reply.' };
  if (message.length < 2) return { ok: false, field: 'message', error: 'Please write a few words about what you need.' };
  if (message.length > MESSAGE_MAX) return { ok: false, field: 'message', error: `Please keep your message to ${MESSAGE_MAX.toLocaleString('en-GB')} characters.` };
  return { ok: true, e: { name, email: email || null, phone: phone || null, message, page: oneLine(b?.page, 60) || 'contact' } };
}

// ── the email ────────────────────────────────────────────────
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ukTime = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function enquiryEmail(e: Enquiry & { id?: number | null; at?: Date }) {
  const at = e.at || new Date();
  const first = e.name.split(' ')[0];
  const subject = `Website enquiry from ${e.name}`.slice(0, 140);
  const lines = [
    'A new message from the Contact page on yanvio.com.',
    '',
    `Name:   ${e.name}`,
    `Email:  ${e.email || '—'}`,
    `Phone:  ${e.phone || '—'}`,
    '',
    'Message:',
    e.message,
    '',
    `Sent ${ukTime(at)} (UK time)${e.id ? ` · enquiry #${e.id}` : ''}.`,
    e.email ? `Reply to this email to answer ${first} directly.` : `${first} gave no email address: please call or WhatsApp them.`,
  ];
  const row = (k: string, v: string) =>
    `<tr><td style="padding:6px 14px 6px 0;color:#6E726D;font-size:13px;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:6px 0;font-size:15px;color:#1D221F">${v}</td></tr>`;
  const tel = e.phone ? `<a href="tel:${esc(e.phone.replace(/[^\d+]/g, ''))}" style="color:#14483A">${esc(e.phone)}</a>` : '—';
  const mail = e.email ? `<a href="mailto:${esc(e.email)}" style="color:#14483A">${esc(e.email)}</a>` : '—';
  const html =
    `<!doctype html><html><body style="margin:0;padding:24px;background:#F6F1E7;font-family:Arial,Helvetica,sans-serif">` +
    `<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:14px;overflow:hidden;border:1px solid #E7DDCB">` +
    `<div style="background:#14483A;color:#FFFFFF;padding:16px 22px;font-size:16px;font-weight:bold">New website enquiry</div>` +
    `<div style="padding:20px 22px">` +
    `<table style="border-collapse:collapse">${row('Name', esc(e.name))}${row('Email', mail)}${row('Phone', tel)}</table>` +
    `<div style="margin-top:16px;padding:14px 16px;background:#FFFBF4;border:1px solid #E7DDCB;border-radius:10px;font-size:15px;line-height:1.6;color:#1D221F;white-space:pre-wrap">${esc(e.message)}</div>` +
    `<p style="margin:16px 0 0;font-size:12.5px;color:#6E726D">Sent ${esc(ukTime(at))} (UK time) from the Contact page on yanvio.com${e.id ? ` · enquiry #${e.id}` : ''}.<br>` +
    (e.email ? `Reply to this email to answer ${esc(first)} directly.` : `${esc(first)} gave no email address: please call or WhatsApp them.`) +
    `</p></div></div></body></html>`;
  return { to: contactTo(), subject, text: lines.join('\n'), html, replyTo: e.email };
}

// ── keeping them ─────────────────────────────────────────────
let tableWarned = false;
const noTable = (e: any) => e?.code === 'ER_NO_SUCH_TABLE';
function warnTable(e: any) {
  if (!tableWarned) console.error('⚠️ Website enquiries aren’t being kept (has migrate_v17 run?):', e.message);
  tableWarned = true;
}

async function markSent(id: number) {
  await pool.query('UPDATE contact_messages SET emailed_at = NOW(), email_attempts = email_attempts + 1, email_error = NULL WHERE id = ?', [id]);
}
async function markFailed(id: number, why: string) {
  await pool.query('UPDATE contact_messages SET email_attempts = email_attempts + 1, email_error = ? WHERE id = ?', [why.slice(0, 255), id]);
}

async function emailStored(row: any): Promise<{ ok: boolean; why?: string; via?: string }> {
  const mail = enquiryEmail({ id: row.id, name: row.name, email: row.email, phone: row.phone, message: row.message, page: row.page, at: new Date(row.created_at) });
  try {
    const r = await sendMail(mail);
    await markSent(row.id);
    return { ok: true, via: r.via };
  } catch (e: any) {
    const why = e instanceof MailError ? e.message : String(e?.message || e);
    await markFailed(row.id, why).catch(() => {});
    return { ok: false, why };
  }
}

// ── spam brakes ──────────────────────────────────────────────
const recent = new Map<string, number[]>();
let everyone: number[] = [];
function clientAddress(req: Request) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}
// true when this one is over the limit (5 per address per 10 minutes, 60 an hour in all)
function tooMany(addr: string, now = Date.now()) {
  const mine = (recent.get(addr) || []).filter(t => now - t < 10 * 60_000);
  everyone = everyone.filter(t => now - t < 60 * 60_000);
  if (mine.length >= 5 || everyone.length >= 60) { recent.set(addr, mine); return true; }
  mine.push(now); everyone.push(now);
  recent.set(addr, mine);
  if (recent.size > 5000) recent.clear();
  return false;
}
export function resetContactLimits() { recent.clear(); everyone = []; }

const firstName = (n: string) => n.split(' ')[0].slice(0, 20);

// POST /public/contact
export async function contactSubmit(req: Request, res: Response) {
  const b = req.body || {};
  // a bot: it filled in the field people can't see, or was far too quick
  const t = Number(b.t);
  if (String(b.company_website || '').trim() || !(t >= MIN_MS_ON_PAGE)) {
    console.log(`🕳️ Contact form: a robot was turned away (${String(b.company_website || '').trim() ? 'hidden field filled in' : 'too quick'})`);
    return res.json({ ok: true });
  }
  const c = checkEnquiry(b);
  if (!c.ok) return res.status(400).json({ error: c.error, field: c.field });
  if (tooMany(clientAddress(req))) {
    return res.status(429).json({ error: 'Too many messages just now. Please try again in a few minutes, or email info@yanvio.com.' });
  }
  const e = c.e!;
  const who = `${firstName(e.name)}${e.email ? '' : ' (phone only)'}`;

  // Kept first, so it can't be lost; then emailed without keeping the
  // visitor waiting.
  let id: number | null = null;
  try {
    const [r]: any = await pool.query(
      'INSERT INTO contact_messages (name, email, phone, message, page) VALUES (?, ?, ?, ?, ?)',
      [e.name, e.email, e.phone, e.message, e.page]);
    id = r.insertId;
  } catch (err: any) {
    if (noTable(err)) warnTable(err);
    else console.error('❌ A website enquiry couldn’t be kept:', err.message);
  }

  if (id) {
    res.json({ ok: true });
    const row = { id, ...e, created_at: new Date() };
    emailStored(row).then(r => {
      if (r.ok) console.log(`📨 Website enquiry #${id} from ${who}: emailed via ${r.via}`);
      else console.error(`⚠️ Website enquiry #${id} from ${who} is kept, but wasn’t emailed: ${r.why}`);
    }).catch(() => {});
    return;
  }
  // Not kept (no table): the email is the only copy, so wait for it.
  try {
    const r = await sendMail(enquiryEmail(e));
    console.log(`📨 Website enquiry from ${who}: emailed via ${r.via} (not kept: run migrate_v17)`);
    res.json({ ok: true });
  } catch (err: any) {
    console.error(`❌ Website enquiry from ${who} was lost: not kept, and not emailed: ${err.message}`);
    res.status(503).json({ error: 'Sorry, we couldn’t send your message just now. Please try again in a few minutes, or email info@yanvio.com.' });
  }
}

// Unsent ones again, and two-year-old ones deleted. Returns how many went.
export async function contactRetry(): Promise<number> {
  let sent = 0;
  try {
    await pool.query(`DELETE FROM contact_messages WHERE created_at < NOW() - INTERVAL ${KEEP_MONTHS} MONTH`);
    if (emailProblem()) return 0;
    const [rows]: any = await pool.query(
      `SELECT * FROM contact_messages WHERE emailed_at IS NULL AND email_attempts < ? AND created_at > NOW() - INTERVAL ${RETRY_DAYS} DAY
       ORDER BY id LIMIT 10`, [RETRY_ATTEMPTS]);
    for (const row of rows) {
      const r = await emailStored(row);
      if (r.ok) { sent++; console.log(`📨 Website enquiry #${row.id} emailed on a later try, via ${r.via}`); }
      else console.error(`⚠️ Website enquiry #${row.id} still not emailed (try ${Number(row.email_attempts) + 1}): ${r.why}`);
    }
  } catch (e: any) {
    if (noTable(e)) warnTable(e);
    else console.error('⚠️ Trying website enquiries again failed:', e.message);
  }
  return sent;
}

let job: NodeJS.Timeout | null = null;
export function contactStartup() {
  const problem = emailProblem();
  const to = contactTo();
  if (problem) console.warn(`⚠️ Contact page email is off: ${problem} Messages are still kept for the Admin page.`);
  else console.log(`📮 Contact page email ready: via ${mailerLabel()}, from ${mailFrom()}, to ${to.join(', ')}`);
  const minutes = process.env.CONTACT_JOB_MINUTES === undefined ? 10 : Number(process.env.CONTACT_JOB_MINUTES);
  if (job) clearInterval(job);
  job = null;
  if (minutes > 0) {
    job = setInterval(() => { contactRetry().catch(() => {}); }, minutes * 60_000);
    job.unref?.();
  }
}

// ── the Admin page ───────────────────────────────────────────
export const contactAdminRouter = Router();
contactAdminRouter.use((req: AuthedRequest, res: Response, next: NextFunction) => {
  if (isAdmin(req.merchantId)) return next();
  res.status(403).json({ error: 'This page is for the Yanvio team.' });
});

const emailState = () => {
  const to = contactTo();
  const problem = emailProblem();
  return { kind: mailerKind(), via: mailerLabel(), from: mailerProblem() ? null : mailFrom(), to, ready: !problem, problem };
};

contactAdminRouter.get('/', async (_req: AuthedRequest, res: Response) => {
  try {
    const [rows]: any = await pool.query(
      `SELECT id, name, email, phone, message, page, created_at, emailed_at, email_attempts, email_error
       FROM contact_messages ORDER BY created_at DESC, id DESC LIMIT 100`);
    const [n]: any = await pool.query('SELECT COUNT(*) AS n, SUM(emailed_at IS NULL) AS unsent FROM contact_messages');
    res.json({ available: true, email: emailState(), total: Number(n[0].n), unsent: Number(n[0].unsent || 0), enquiries: rows });
  } catch (e: any) {
    if (noTable(e)) return res.json({ available: false, email: emailState(), total: 0, unsent: 0, enquiries: [] });
    console.error('Error loading website enquiries:', e);
    res.status(500).json({ error: 'The enquiries didn’t load. Please try again.' });
  }
});

contactAdminRouter.post('/test', async (req: AuthedRequest, res: Response) => {
  try {
    const r = await sendMail({
      to: contactTo(),
      subject: 'Yanvio test email',
      text: `This is a test from the Admin page (shop ${req.merchantId}), sent ${ukTime(new Date())} (UK time).\n\nIf you can read this, messages from the Contact page on yanvio.com reach this inbox.`,
    });
    console.log(`📮 Test email sent via ${r.via} (asked for on the Admin page by shop ${req.merchantId})`);
    res.json({ ok: true, via: r.via, to: contactTo() });
  } catch (e: any) {
    console.error('⚠️ Test email failed:', e.message);
    res.status(502).json({ error: e instanceof MailError ? e.message : 'The test email couldn’t be sent.' });
  }
});

contactAdminRouter.post('/:id/send', async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Which message?' });
  try {
    const [rows]: any = await pool.query('SELECT * FROM contact_messages WHERE id = ?', [id]);
    if (!rows.length) return res.status(404).json({ error: 'That message isn’t there any more.' });
    const r = await emailStored(rows[0]);
    if (!r.ok) return res.status(502).json({ error: r.why });
    console.log(`📨 Website enquiry #${id} emailed again from the Admin page, via ${r.via}`);
    res.json({ ok: true, via: r.via });
  } catch (e: any) {
    console.error('Error sending a website enquiry again:', e);
    res.status(500).json({ error: 'That didn’t work. Please try again.' });
  }
});

contactAdminRouter.delete('/:id', async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Which message?' });
  try {
    const [r]: any = await pool.query('DELETE FROM contact_messages WHERE id = ?', [id]);
    if (!r.affectedRows) return res.status(404).json({ error: 'That message isn’t there any more.' });
    console.log(`🗑️ Website enquiry #${id} deleted from the Admin page by shop ${req.merchantId}`);
    res.json({ ok: true });
  } catch (e: any) {
    console.error('Error deleting a website enquiry:', e);
    res.status(500).json({ error: 'That didn’t work. Please try again.' });
  }
});
