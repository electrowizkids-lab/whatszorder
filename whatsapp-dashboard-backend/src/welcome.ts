// src/welcome.ts — the shop's WhatsApp welcome (Settings → WhatsApp welcome)
// ─────────────────────────────────────────────────────────────
// "hi", "hello", "good morning"… get the shop's welcome: its logo, a few
// words the shop writes itself, and three buttons: Book new order, Track
// order and Other queries (bot.ts). "menu" still opens the menu at once.
//
//   {shop}  becomes the shop's name
//   {name}  becomes the customer's first name ("there" when WhatsApp
//           doesn't give one)
//
// Other queries offers Chat with us and Call us. Call us gives
// call_number, or the shop's WhatsApp number when it hasn't set one.
//
// Needs migrate_v18. Until then "hi" opens the menu, as before. A shop can
// switch the welcome off, and so can Yanvio (the "welcome" feature).
// ─────────────────────────────────────────────────────────────
import { Router, Response } from 'express';
import pool from './db';
import { AuthedRequest } from './auth';
import { channelByMerchantId } from './wa';
import { hasFeature } from './features';

export const DEFAULT_WELCOME = 'Hi {name}, welcome to {shop}! 👋\nHow can we help you today?';
export const WELCOME_MAX = 600;

export type WelcomeSettings = { on: boolean; message: string | null; callNumber: string | null };

// null: no migrate_v18 yet (said in the log once).
let warned = false;
export async function welcomeSettings(merchantId: number): Promise<WelcomeSettings | null> {
  try {
    const [r]: any = await pool.query('SELECT welcome_message, welcome_on, call_number FROM merchants WHERE id = ?', [merchantId]);
    if (!r.length) return null;
    return {
      on: r[0].welcome_on === null || r[0].welcome_on === undefined || Number(r[0].welcome_on) !== 0,
      message: r[0].welcome_message || null,
      callNumber: r[0].call_number || null,
    };
  } catch (e: any) {
    if (e?.code !== 'ER_BAD_FIELD_ERROR') throw e;
    if (!warned) console.error('⚠️ The WhatsApp welcome is off: "hi" opens the menu (has migrate_v18 run?):', e.message);
    warned = true;
    return null;
  }
}

// The welcome to send, or null for the menu as before.
export async function welcomeWanted(merchantId: number): Promise<WelcomeSettings | null> {
  const w = await welcomeSettings(merchantId);
  if (!w || !w.on) return null;
  return (await hasFeature(merchantId, 'welcome')) ? w : null;
}

// "Priya" from "Priya Sharma" (or "🌸 Priya"); '' when there's no name.
export function firstName(name: string | null | undefined): string {
  const n = String(name || '').trim();
  if (!n || n === 'Unknown Customer') return '';
  const word = n.split(/\s+/).find(w => /\p{L}/u.test(w)) || '';
  return word.replace(/^[^\p{L}]+|[^\p{L}\p{M}'’-]+$/gu, '').slice(0, 30);
}

export function fillWelcome(text: string, shop: string, name: string): string {
  return text.replace(/\{shop\}/gi, shop).replace(/\{name\}/gi, name || 'there');
}

// The number to show for Call us: the shop's own, as it typed it, or its
// WhatsApp number (+ and digits). WhatsApp makes a number in a message
// tappable, so the customer taps it to call.
export function callNumberText(callNumber: string | null, whatsappNumber: string | null): string | null {
  const own = String(callNumber || '').trim();
  if (own) return own;
  const wa = String(whatsappNumber || '').trim();
  if (!wa) return null;
  return /^\d+$/.test(wa) ? `+${wa}` : wa;
}

// '' → null; a phone number with 7 to 15 digits → tidied; else 'bad'.
export function callNumberFrom(raw: any): string | null | 'bad' {
  const s = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return null;
  if (!/^\+?[\d\s()-]+$/.test(s)) return 'bad';
  const digits = s.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15 && s.length <= 30 ? s : 'bad';
}

// '' or the default → null; too long, or a {word} other than {shop} and
// {name} → an error to show.
export function welcomeFrom(raw: any): { value: string | null } | { error: string } {
  const s = String(raw ?? '').replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/[ \t]+$/, '')).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
  if (!s || s === DEFAULT_WELCOME) return { value: null };
  if (s.length > WELCOME_MAX) return { error: `The welcome can be up to ${WELCOME_MAX} characters.` };
  const odd = (s.match(/\{[^}]*\}/g) || []).find(x => !/^\{(shop|name)\}$/i.test(x));
  if (odd) return { error: `${odd} isn’t something the welcome can fill in. Use {shop} for your shop’s name and {name} for the customer’s first name.` };
  return { value: s };
}

// ── Settings → WhatsApp welcome ──────────────────────────────
export const welcomeRouter = Router();

async function current(merchantId: number) {
  const [m]: any = await pool.query('SELECT business_name, logo_url FROM merchants WHERE id = ?', [merchantId]).catch(async () =>
    pool.query('SELECT business_name, NULL AS logo_url FROM merchants WHERE id = ?', [merchantId]));
  const channel = await channelByMerchantId(merchantId);
  const w = await welcomeSettings(merchantId);
  return {
    available: w !== null,
    feature: await hasFeature(merchantId, 'welcome'),
    on: w ? w.on : false,
    message: w?.message || null,
    default_message: DEFAULT_WELCOME,
    max: WELCOME_MAX,
    shop: (m[0]?.business_name || 'Our shop').slice(0, 40),
    logo: m[0]?.logo_url || null,
    call_number: w?.callNumber || null,
    whatsapp_number: callNumberText(null, channel?.display_number || null),
  };
}

welcomeRouter.get('/', async (req: AuthedRequest, res: Response) => {
  try {
    res.json(await current(req.merchantId!));
  } catch (e: any) {
    console.error('Error loading the welcome:', e.message);
    res.status(500).json({ error: 'Couldn’t load the welcome.' });
  }
});

welcomeRouter.put('/', async (req: AuthedRequest, res: Response) => {
  const b = req.body || {};
  const sets: string[] = [];
  const vals: any[] = [];
  if ('message' in b) {
    const m = welcomeFrom(b.message);
    if ('error' in m) return res.status(400).json({ error: m.error });
    sets.push('welcome_message = ?'); vals.push(m.value);
  }
  if ('call_number' in b) {
    const c = callNumberFrom(b.call_number);
    if (c === 'bad') return res.status(400).json({ error: 'That isn’t a phone number. Use digits, like 020 7946 0018 or +44 20 7946 0018, or leave it blank.' });
    sets.push('call_number = ?'); vals.push(c);
  }
  if ('on' in b) {
    if (typeof b.on !== 'boolean') return res.status(400).json({ error: 'on is true or false.' });
    sets.push('welcome_on = ?'); vals.push(b.on ? 1 : 0);
  }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to save.' });
  try {
    await pool.query(`UPDATE merchants SET ${sets.join(', ')} WHERE id = ?`, [...vals, req.merchantId]);
  } catch (e: any) {
    if (e?.code === 'ER_BAD_FIELD_ERROR') return res.status(409).json({ error: 'The welcome isn’t switched on yet (the database needs migrate_v18).' });
    console.error('Error saving the welcome:', e.message);
    return res.status(500).json({ error: 'The welcome wasn’t saved.' });
  }
  console.log(`👋 [merchant ${req.merchantId}] WhatsApp welcome saved`);
  res.json(await current(req.merchantId!));
});
