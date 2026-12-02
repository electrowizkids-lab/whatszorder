// src/billing.ts
// ─────────────────────────────────────────────────────────────
// YANVIO SUBSCRIPTIONS: what each shop pays Yanvio.
//
// The business settings live in the database and are changed on
// the dashboard's Admin page. Changes take effect within half a
// minute, with no code change and no deploy:
//   • billing on/off, free trial, warnings, reminders, VAT, days a
//     shop keeps working after a failed payment, the reply customers
//     get while a shop is paused
//   • the plans: name, price (before VAT), what's included, on sale or not
//   • each shop: exempt (test accounts), days left of its free trial
// Discount codes, refunds, invoices and card changes are done in
// Yanvio's own Stripe dashboard.
//
// The rule, in one place (stateOf below):
//   exempt                          → works, never pays
//   Stripe plan active or trialing  → works
//   billing off                     → works, as before
//   payment failed, grace days left → works, with a red warning
//   free trial still running        → works, with a countdown
//   anything else                   → PAUSED: the bot stays silent and
//                                     the dashboard is read-only
// Shops already on Yanvio when this arrived are exempt (migrate_v13).
// Every other shop's free trial starts the first time billing looks
// at it while billing is on.
//
// Set once on Render:
//   BILLING_STRIPE_SECRET_KEY      Yanvio's OWN Stripe key (never a shop's)
//   BILLING_STRIPE_WEBHOOK_SECRET  signing secret of the /webhook/billing endpoint
//   ADMIN_MERCHANT_IDS             who sees the Admin page, e.g. 1 (comma-separated)
//   FRONTEND_URL                   where Stripe sends people back (https://yanvio.com)
// Everything else is on the Admin page.
//
// Before migrate_v13 has run, billing is simply off and the log
// says "has migrate_v13 run?".
// ─────────────────────────────────────────────────────────────
import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import Stripe from 'stripe';
import axios from 'axios';
import pool from './db';
import { AuthedRequest } from './auth';
import { audit } from './audit';

const DAY = 86_400_000;
const CACHE_MS = 30_000;
const SITE = () => (process.env.FRONTEND_URL || 'https://yanvio.com').replace(/\/+$/, '');

// ── settings: what the Admin page can change ─────────────────
// A new setting is one entry here: the Admin page shows it, checks
// it and saves it with no other change.
export type SettingDef = {
  key: string; label: string; help: string;
  type: 'onoff' | 'int' | 'days' | 'text' | 'template';
  def: string; min?: number; max?: number; maxLen?: number;
};

export const SETTINGS: SettingDef[] = [
  { key: 'enforce', type: 'onoff', def: 'off', label: 'Billing',
    help: 'Off: every shop works as it does today. On: a shop needs its free trial or a paid plan; otherwise its bot pauses and its dashboard is read-only.' },
  { key: 'trial_days', type: 'int', def: '14', min: 0, max: 90, label: 'Free trial (days)',
    help: 'Starts the first time a shop uses Yanvio while billing is on. A change applies to trials that start from now.' },
  { key: 'warn_days', type: 'int', def: '7', min: 0, max: 90, label: 'Dashboard warning from (days left)',
    help: 'The countdown on the dashboard turns orange this many days before the end, and red on the last day.' },
  { key: 'reminder_days', type: 'days', def: '7,3,1', label: 'WhatsApp reminders (days before the trial ends)',
    help: 'For example 7,3,1. Needs the trial-ending template below.' },
  { key: 'grace_days', type: 'int', def: '0', min: 0, max: 30, label: 'Days a shop keeps working after a failed payment',
    help: '0 pauses the bot straight away. Either way Stripe tries the card again, and the shop can pay from its dashboard.' },
  { key: 'vat_rate', type: 'int', def: '20', min: 0, max: 30, label: 'VAT on Yanvio’s price (%)',
    help: 'Added at checkout and on invoices. Prices are shown before VAT.' },
  { key: 'paused_reply', type: 'text', def: '', maxLen: 500, label: 'Reply to customers while a shop is paused',
    help: 'Sent at most once a day to each customer. Leave it empty to stay silent: their messages still reach the shop’s WhatsApp Business app.' },
  { key: 'reminder_template', type: 'template', def: '', label: 'WhatsApp template: free trial ending',
    help: 'An approved Utility template on Yanvio’s own number: {{1}} = shop name, {{2}} = end date. Empty: dashboard warnings only.' },
  { key: 'paused_template', type: 'template', def: '', label: 'WhatsApp template: bot paused',
    help: 'An approved Utility template: {{1}} = shop name. Sent once each time a shop pauses (trial over, payment failed, plan cancelled).' },
  { key: 'template_language', type: 'text', def: 'en', maxLen: 10, label: 'Template language',
    help: 'The language code shown in WhatsApp Manager, for example en or en_GB.' },
];

let warned = false;
let missingAt = 0; // before migrate_v13: don't ask the database again for half a minute
function missing(e: any): boolean {
  if (e?.code === 'ER_NO_SUCH_TABLE' || e?.code === 'ER_BAD_FIELD_ERROR') {
    if (!warned) console.warn('⚠️ Yanvio billing unavailable (has migrate_v13 run?):', e.message);
    warned = true;
    missingAt = Date.now();
    return true;
  }
  return false;
}

let settingsCache: { at: number; v: Record<string, string> } | null = null;
export async function getSettings(): Promise<Record<string, string> | null> {
  if (settingsCache && Date.now() - settingsCache.at < CACHE_MS) return settingsCache.v;
  if (Date.now() - missingAt < CACHE_MS) return null;
  try {
    const [rows]: any = await pool.query('SELECT name, value FROM billing_settings');
    const v: Record<string, string> = {};
    for (const s of SETTINGS) v[s.key] = s.def;
    for (const r of rows) v[r.name] = String(r.value ?? '');
    settingsCache = { at: Date.now(), v };
    return v;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

async function saveSetting(name: string, value: string) {
  await pool.query(
    'INSERT INTO billing_settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)',
    [name, value]
  );
  settingsCache = null;
}

const int = (v: any, d: number) => { const n = parseInt(String(v), 10); return Number.isFinite(n) ? n : d; };
const daysOf = (v: string) => [...new Set(String(v || '').split(/[\s,;]+/).map(x => parseInt(x, 10)).filter(n => n > 0 && n <= 90))]
  .sort((a, b) => b - a);

export function checkSetting(def: SettingDef, raw: any): { value?: string; error?: string } {
  const s = raw === null || raw === undefined ? '' : String(raw).trim();
  switch (def.type) {
    case 'onoff': {
      const l = s.toLowerCase();
      if (['on', 'true', '1', 'yes'].includes(l)) return { value: 'on' };
      if (['off', 'false', '0', 'no'].includes(l)) return { value: 'off' };
      return { error: `${def.label}: choose on or off.` };
    }
    case 'int': {
      if (!/^\d+$/.test(s)) return { error: `${def.label}: a whole number, please.` };
      const n = Number(s);
      if (n < (def.min ?? 0) || n > (def.max ?? 1e9)) return { error: `${def.label}: between ${def.min} and ${def.max}.` };
      return { value: String(n) };
    }
    case 'days': {
      if (s === '') return { value: '' };
      if (!/^[\d\s,;]+$/.test(s)) return { error: `${def.label}: numbers separated by commas, like 7,3,1.` };
      const d = daysOf(s);
      if (!d.length) return { error: `${def.label}: days from 1 to 90.` };
      if (d.length > 6) return { error: `${def.label}: at most 6 reminders.` };
      return { value: d.join(',') };
    }
    case 'template': {
      if (s && !/^[a-z0-9_]{1,512}$/.test(s)) return { error: `${def.label}: template names use lower-case letters, numbers and _ only.` };
      return { value: s };
    }
    default: {
      if (s.length > (def.maxLen ?? 500)) return { error: `${def.label}: at most ${def.maxLen} characters.` };
      if (def.key === 'template_language' && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(s)) return { error: `${def.label}: like en or en_GB.` };
      return { value: s };
    }
  }
}

// ── plans ────────────────────────────────────────────────────
export type Plan = {
  id: number; code: string; name: string; description: string; features: string[];
  price_pence: number; interval: 'month' | 'year'; active: boolean; sort_order: number;
  stripe_product_id: string | null; stripe_price_id: string | null;
};

let plansCache: { at: number; v: Plan[] } | null = null;
export async function getPlans(): Promise<Plan[] | null> {
  if (plansCache && Date.now() - plansCache.at < CACHE_MS) return plansCache.v;
  if (Date.now() - missingAt < CACHE_MS) return null;
  try {
    const [rows]: any = await pool.query('SELECT * FROM billing_plans ORDER BY sort_order, id');
    const v: Plan[] = rows.map((r: any) => ({
      id: Number(r.id), code: String(r.code), name: String(r.name), description: String(r.description || ''),
      features: String(r.features || '').split('\n').map((x: string) => x.trim()).filter(Boolean),
      price_pence: Number(r.price_pence), interval: r.billing_interval === 'year' ? 'year' : 'month',
      active: Boolean(Number(r.active)), sort_order: Number(r.sort_order) || 0,
      stripe_product_id: r.stripe_product_id || null, stripe_price_id: r.stripe_price_id || null,
    }));
    plansCache = { at: Date.now(), v };
    return v;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}
const publicPlan = (p: Plan) => ({
  code: p.code, name: p.name, description: p.description, features: p.features,
  price_pence: p.price_pence, interval: p.interval,
});

// ── each shop's state ────────────────────────────────────────
type Row = {
  merchant_id: number; exempt: number; trial_ends_at: Date | null; plan_code: string | null; status: string | null;
  stripe_customer_id: string | null; stripe_subscription_id: string | null; livemode: number | null;
  period_end: Date | null; cancel_at_period_end: number; past_due_since: Date | null;
};

export type BillingState = {
  available: boolean;          // false before migrate_v13
  enforced: boolean;           // billing switched on on the Admin page
  state: 'off' | 'exempt' | 'trial' | 'active' | 'grace' | 'paused';
  can_use: boolean;            // the bot answers and the dashboard can change things
  trial_ends_at: string | null;
  days_left: number | null;    // of the trial, the grace days, or a cancelled plan
  ends_at: string | null;      // when the bot pauses unless something is done (null: it won't)
  warn: 'none' | 'soon' | 'last';
  plan_code: string | null; status: string | null;
  period_end: string | null; cancel_at_period_end: boolean;
  reason: 'trial_ended' | 'payment_failed' | 'canceled' | null;
  has_billing_account: boolean;
};

const OPEN = ['active', 'trialing'];
const UNPAID = ['past_due', 'unpaid'];

async function rowOf(mid: number): Promise<Row | null> {
  const [r]: any = await pool.query('SELECT * FROM merchant_billing WHERE merchant_id = ?', [mid]);
  return r[0] || null;
}

// A subscription made with Stripe's test keys doesn't count once the
// live keys are in, and the other way round.
function isOpen(row: Row | null): boolean {
  if (!row?.status || !OPEN.includes(row.status)) return false;
  const mode = stripeMode();
  return !mode || row.livemode === null || row.livemode === undefined || Boolean(Number(row.livemode)) === (mode === 'live');
}

// THE RULE. No side effects: the Admin page uses it to list every shop.
export function stateOf(row: Row | null, settings: Record<string, string>, now = Date.now()): BillingState {
  const iso = (d: any) => (d ? new Date(d).toISOString() : null);
  const s: BillingState = {
    available: true, enforced: settings.enforce === 'on', state: 'off', can_use: true,
    trial_ends_at: iso(row?.trial_ends_at), days_left: null, ends_at: null, warn: 'none',
    plan_code: row?.plan_code || null, status: row?.status || null,
    period_end: iso(row?.period_end), cancel_at_period_end: Boolean(Number(row?.cancel_at_period_end || 0)),
    reason: null, has_billing_account: Boolean(row?.stripe_customer_id),
  };
  const countdown = (ends: number) => {
    s.ends_at = new Date(ends).toISOString();
    s.days_left = Math.max(1, Math.ceil((ends - now) / DAY));
    s.warn = s.days_left <= 1 ? 'last' : s.days_left <= int(settings.warn_days, 7) ? 'soon' : 'none';
  };
  const graceEnds = row?.past_due_since ? new Date(row.past_due_since).getTime() + int(settings.grace_days, 0) * DAY : 0;
  const trialEnds = row?.trial_ends_at ? new Date(row.trial_ends_at).getTime() : null;

  if (Number(row?.exempt || 0)) s.state = 'exempt';
  else if (isOpen(row)) {
    s.state = 'active';
    if (s.cancel_at_period_end && row?.period_end) countdown(new Date(row.period_end).getTime());
  } else if (!s.enforced) s.state = 'off';
  else if (row?.status && UNPAID.includes(row.status) && graceEnds > now) {
    s.state = 'grace';
    s.reason = 'payment_failed';
    countdown(graceEnds);
    s.warn = 'last';
  } else if (trialEnds === null || trialEnds > now) {
    s.state = 'trial';
    if (trialEnds !== null) countdown(trialEnds);
  } else {
    s.state = 'paused';
    const st = row?.status || '';
    s.reason = ['canceled', 'incomplete_expired'].includes(st) ? 'canceled'
      : ['past_due', 'unpaid', 'incomplete', 'paused'].includes(st) ? 'payment_failed' : 'trial_ended';
  }
  s.can_use = s.state !== 'paused';
  return s;
}

const stateCache = new Map<number, { at: number; s: BillingState }>();
// Forget what's kept for one shop, or (no shop) everything.
export function forget(mid?: number) {
  if (mid) { stateCache.delete(mid); return; }
  stateCache.clear(); settingsCache = null; plansCache = null; missingAt = 0;
}

const OFF: BillingState = {
  available: false, enforced: false, state: 'off', can_use: true, trial_ends_at: null, days_left: null, ends_at: null,
  warn: 'none', plan_code: null, status: null, period_end: null, cancel_at_period_end: false, reason: null, has_billing_account: false,
};

export async function billingState(mid: number): Promise<BillingState> {
  const c = stateCache.get(mid);
  if (c && Date.now() - c.at < CACHE_MS) return c.s;
  const settings = await getSettings();
  if (!settings) return OFF;
  let row: Row | null;
  try { row = await rowOf(mid); } catch (e) { if (missing(e)) return OFF; throw e; }
  let s = stateOf(row, settings);
  // The free trial starts the first time billing looks at a shop.
  if (s.state === 'trial' && !s.trial_ends_at) {
    row = await startTrial(mid, int(settings.trial_days, 14));
    s = stateOf(row, settings);
  }
  stateCache.set(mid, { at: Date.now(), s });
  return s;
}

// Billing off: nothing to check (and no database look-up per message).
async function enforced(): Promise<boolean> {
  return (await getSettings())?.enforce === 'on';
}

export function dayText(d: Date) {
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' });
}
const ymd = (d: any) => new Date(d).toISOString().slice(0, 10);

async function startTrial(mid: number, days: number): Promise<Row | null> {
  const ends = new Date(Date.now() + days * DAY);
  await pool.query(
    `INSERT INTO merchant_billing (merchant_id, trial_ends_at) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE trial_ends_at = COALESCE(trial_ends_at, VALUES(trial_ends_at))`,
    [mid, ends]
  );
  const row = await rowOf(mid);
  if (row?.trial_ends_at && Math.abs(new Date(row.trial_ends_at).getTime() - ends.getTime()) < 5000) {
    console.log(`🎁 [merchant ${mid}] free trial started: ${days} day${days === 1 ? '' : 's'}, ends ${dayText(ends)}`);
  }
  return row;
}

// ── what a paused shop can't do ──────────────────────────────
// The bot: silent, apart from an optional reply (at most once a day
// per customer). Any error here lets the bot carry on: a billing
// problem must never stop a shop that has paid.
const pausedReplies = new Map<string, number>();
export async function botGate(mid: number, customerPhone: string): Promise<{ ok: boolean; reply?: string }> {
  try {
    if (!(await enforced())) return { ok: true };
    const s = await billingState(mid);
    if (s.can_use) return { ok: true };
    console.log(`⏸️ [merchant ${mid}] bot paused: no active Yanvio plan (${s.reason})`);
    const text = String((await getSettings())?.paused_reply || '').trim();
    const k = `${mid}:${customerPhone}`;
    if (text && Date.now() - (pausedReplies.get(k) || 0) > DAY) {
      pausedReplies.set(k, Date.now());
      if (pausedReplies.size > 5000) pausedReplies.delete(pausedReplies.keys().next().value as string);
      return { ok: false, reply: text };
    }
    return { ok: false };
  } catch (e) {
    console.error('⚠️ Billing check failed, so the bot carries on:', e);
    return { ok: true };
  }
}

// The dashboard: everything can be looked at; nothing can be changed,
// apart from the shop's plan (and Yanvio's own Admin page).
export const READ_ONLY = 'Your Yanvio plan isn’t active, so the dashboard is read-only and your WhatsApp bot is paused. Choose a plan in Settings → Your Yanvio plan.';
export async function billingGuard(req: AuthedRequest, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (/^\/(billing|admin)(\/|$)/.test(req.path)) return next();
  try {
    if (!(await enforced())) return next();
    const s = await billingState(req.merchantId!);
    if (s.can_use) return next();
    res.status(402).json({ error: READ_ONLY, billing: s });
  } catch (e) {
    console.error('⚠️ Billing check failed, so the request goes ahead:', e);
    next();
  }
}

// ── Stripe (Yanvio's own account) ────────────────────────────
function stripeKey() { return String(process.env.BILLING_STRIPE_SECRET_KEY || '').trim(); }
function stripe(): any { const k = stripeKey(); return k ? new Stripe(k) : null; }
export function stripeMode(): 'live' | 'test' | null {
  const k = stripeKey();
  if (!k) return null;
  return /^(sk|rk)_live_/.test(k) ? 'live' : 'test';
}
const webhookReady = () => Boolean(String(process.env.BILLING_STRIPE_WEBHOOK_SECRET || '').trim());
const stripeMessage = (e: any) => e?.raw?.message || e?.message || String(e);

async function ensureCustomer(s: any, mid: number, row: Row | null): Promise<string> {
  if (row?.stripe_customer_id) {
    try {
      const c = await s.customers.retrieve(row.stripe_customer_id);
      if (c && !c.deleted) return c.id;
    } catch { /* made with the other Stripe keys, or deleted: make a new one */ }
  }
  const [m]: any = await pool.query('SELECT business_name, login_phone FROM merchants WHERE id = ?', [mid]);
  const c = await s.customers.create({
    name: m[0]?.business_name || `Shop ${mid}`,
    ...(m[0]?.login_phone ? { phone: `+${String(m[0].login_phone).replace(/\D/g, '')}` } : {}),
    metadata: { merchant_id: String(mid) },
  });
  await pool.query(
    `INSERT INTO merchant_billing (merchant_id, stripe_customer_id) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE stripe_customer_id = VALUES(stripe_customer_id)`,
    [mid, c.id]
  );
  forget(mid);
  return c.id;
}

// Stripe prices can't be edited, so a new price on the Admin page makes
// a new Stripe price and the old one is archived. Shops already paying
// keep their price until it's changed for them in Stripe.
async function ensureStripePrice(s: any, plan: Plan): Promise<string> {
  let productId = plan.stripe_product_id;
  if (productId) {
    try { await s.products.update(productId, { name: plan.name, active: true }); }
    catch { productId = null; }
  }
  if (!productId) {
    const p = await s.products.create({ name: plan.name, metadata: { yanvio_plan: plan.code } });
    productId = p.id;
    await pool.query('UPDATE billing_plans SET stripe_product_id = ? WHERE id = ?', [productId, plan.id]);
  }
  if (plan.stripe_price_id) {
    try {
      const pr = await s.prices.retrieve(plan.stripe_price_id);
      const prod = typeof pr.product === 'string' ? pr.product : pr.product?.id;
      if (pr.active && pr.unit_amount === plan.price_pence && pr.currency === 'gbp'
          && pr.recurring?.interval === plan.interval && prod === productId) return pr.id;
      if (pr.active) await s.prices.update(pr.id, { active: false });
    } catch { /* gone, or made with the other Stripe keys */ }
  }
  const pr = await s.prices.create({
    product: productId, currency: 'gbp', unit_amount: plan.price_pence,
    recurring: { interval: plan.interval },
    lookup_key: `yanvio_${plan.code}`, transfer_lookup_key: true,
    metadata: { yanvio_plan: plan.code },
  });
  await pool.query('UPDATE billing_plans SET stripe_price_id = ? WHERE id = ?', [pr.id, plan.id]);
  plansCache = null;
  console.log(`💷 Stripe price for the plan "${plan.name}": £${(plan.price_pence / 100).toFixed(2)} a ${plan.interval} (${pr.id})`);
  return pr.id;
}

async function ensureTaxRate(s: any, pct: number): Promise<string | null> {
  if (!(pct > 0)) return null;
  const key = `_tax_rate_${stripeMode()}_${pct}`;
  const known = (await getSettings())?.[key];
  if (known) {
    // still there and switched on in Stripe? (someone may archive it there)
    try { const old = await s.taxRates.retrieve(known); if (old?.active) return old.id; }
    catch { /* gone, or made with the other Stripe keys */ }
  }
  const tr = await s.taxRates.create({
    display_name: 'VAT', percentage: pct, inclusive: false, country: 'GB', jurisdiction: 'GB', description: `UK VAT ${pct}%`,
  });
  await saveSetting(key, tr.id);
  return tr.id;
}

// What's left of the free trial carries over: the first payment is
// taken when it ends. Stripe needs at least 48 hours for that.
const carriesOver = (row: Row | null, now = Date.now()) =>
  Boolean(row?.trial_ends_at) && new Date(row!.trial_ends_at!).getTime() - now > 49 * 3600_000;

export async function startCheckout(mid: number, planCode?: string): Promise<{ code: number; url?: string; error?: string }> {
  const s = stripe();
  if (!s) return { code: 503, error: 'Subscriptions aren’t open yet. Please try again soon.' };
  const settings = await getSettings();
  const plans = ((await getPlans()) || []).filter(p => p.active);
  if (!settings || !plans.length) return { code: 503, error: 'No plan is available yet.' };
  const plan = plans.find(p => p.code === planCode) || plans[0];
  const row = await rowOf(mid);
  if (isOpen(row)) return { code: 409, error: 'You already have a Yanvio plan. Use Manage billing to change it.' };
  if (row?.stripe_subscription_id && row.status && UNPAID.includes(row.status)) {
    return { code: 409, error: 'Your last payment didn’t go through. Press Pay now to pay it with any card.' };
  }
  try {
    const customer = await ensureCustomer(s, mid, row);
    const price = await ensureStripePrice(s, plan);
    const tax = await ensureTaxRate(s, int(settings.vat_rate, 20));
    const params: any = {
      mode: 'subscription', customer, client_reference_id: String(mid),
      line_items: [{ price, quantity: 1, ...(tax ? { tax_rates: [tax] } : {}) }],
      subscription_data: { metadata: { merchant_id: String(mid), plan_code: plan.code } },
      metadata: { merchant_id: String(mid), plan_code: plan.code },
      allow_promotion_codes: true,
      billing_address_collection: 'required',
      tax_id_collection: { enabled: true },
      customer_update: { name: 'auto', address: 'auto' },
      success_url: `${SITE()}/#billing-done`,
      cancel_url: `${SITE()}/#billing`,
    };
    if (carriesOver(row)) params.subscription_data.trial_end = Math.floor(new Date(row!.trial_ends_at!).getTime() / 1000);
    let session: any;
    try {
      session = await s.checkout.sessions.create(params);
    } catch (e: any) {
      // Some Stripe accounts refuse VAT-number collection: go on without it.
      if (!/tax_id|customer_update/i.test(stripeMessage(e))) throw e;
      console.warn('⚠️ Yanvio checkout without VAT-number collection:', stripeMessage(e));
      delete params.tax_id_collection; delete params.customer_update;
      session = await s.checkout.sessions.create(params);
    }
    console.log(`🧾 [merchant ${mid}] checkout opened for the Yanvio plan "${plan.name}"`);
    return { code: 200, url: session.url };
  } catch (e) {
    console.error(`❌ [merchant ${mid}] Yanvio checkout failed:`, stripeMessage(e));
    return { code: 502, error: 'Stripe couldn’t open the payment page. Please try again in a minute.' };
  }
}

export async function openPortal(mid: number): Promise<{ code: number; url?: string; error?: string }> {
  const s = stripe();
  if (!s) return { code: 503, error: 'Billing isn’t set up yet.' };
  const row = await rowOf(mid);
  if (!row?.stripe_customer_id) return { code: 409, error: 'Choose a plan first.' };
  try {
    const p = await s.billingPortal.sessions.create({ customer: row.stripe_customer_id, return_url: `${SITE()}/#billing` });
    return { code: 200, url: p.url };
  } catch (e) {
    console.error(`❌ [merchant ${mid}] billing page failed:`, stripeMessage(e));
    return { code: 502, error: 'Stripe couldn’t open your billing page. Please try again in a minute.' };
  }
}

// After a failed payment: Stripe's page for the unpaid invoice, where
// any card can pay it (the billing page if there's nothing to pay).
export async function payNow(mid: number): Promise<{ code: number; url?: string; error?: string }> {
  const s = stripe();
  if (!s) return { code: 503, error: 'Billing isn’t set up yet.' };
  const row = await rowOf(mid);
  if (row?.stripe_subscription_id) {
    try {
      const sub = await s.subscriptions.retrieve(row.stripe_subscription_id, { expand: ['latest_invoice'] });
      const inv = sub?.latest_invoice;
      if (inv && typeof inv === 'object' && inv.status === 'open' && inv.hosted_invoice_url) {
        console.log(`🧾 [merchant ${mid}] opened the unpaid Yanvio invoice ${inv.id}`);
        return { code: 200, url: inv.hosted_invoice_url };
      }
    } catch (e) {
      console.error(`❌ [merchant ${mid}] unpaid invoice look-up failed:`, stripeMessage(e));
    }
  }
  return openPortal(mid);
}

// ── Stripe → Yanvio: each shop's plan ────────────────────────
// Stripe's documented signature check: HMAC-SHA256 of "<t>.<raw body>"
// with the endpoint's signing secret, within 5 minutes.
export function verifySignature(raw: Buffer | undefined, header: string | undefined, secret: string, toleranceSec = 300): boolean {
  if (!raw || !header || !secret) return false;
  const parts = header.split(',').map(p => p.trim().split('='));
  const t = parts.find(p => p[0] === 't')?.[1];
  const sigs = parts.filter(p => p[0] === 'v1').map(p => p[1] || '');
  if (!t || !/^\d+$/.test(t) || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.`).update(raw).digest('hex');
  return sigs.some(sig => sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)));
}

async function merchantByCustomer(customer: any): Promise<number | null> {
  const id = typeof customer === 'string' ? customer : customer?.id;
  if (!id) return null;
  const [r]: any = await pool.query('SELECT merchant_id FROM merchant_billing WHERE stripe_customer_id = ? LIMIT 1', [id]);
  return r.length ? Number(r[0].merchant_id) : null;
}

// Always the subscription as Stripe has it NOW, so events arriving out
// of order, or twice, can't leave a shop in the wrong state.
async function syncSubscription(subId: string, hintMid: number | null, fallback: any = null): Promise<number | null> {
  const s = stripe();
  let sub: any = fallback;
  if (s) {
    try { sub = await s.subscriptions.retrieve(subId); }
    catch (e) { if (!fallback) throw e; }
  }
  if (!sub) return null;
  const mid = Number(sub.metadata?.merchant_id) || hintMid || await merchantByCustomer(sub.customer);
  if (!mid) { console.warn(`⚠️ Yanvio billing: subscription ${sub.id} isn’t for a known shop`); return null; }
  const row = await rowOf(mid);
  // An old subscription ending mustn't overwrite the shop's newer one.
  if (row?.stripe_subscription_id && row.stripe_subscription_id !== sub.id && isOpen(row) && !OPEN.includes(sub.status)) {
    console.log(`ℹ️ [merchant ${mid}] older Yanvio subscription ${sub.id} is ${sub.status}; the current one stays`);
    return mid;
  }
  const item = sub.items?.data?.[0];
  const cancelling = Boolean(sub.cancel_at_period_end || sub.cancel_at) && sub.status !== 'canceled';
  // Ends (or renews) at the end of the paid period, or on the date set to cancel it
  const periodEnd = (cancelling && sub.cancel_at) || (sub.current_period_end ?? item?.current_period_end ?? null);
  const planCode = sub.metadata?.plan_code || item?.price?.metadata?.yanvio_plan || null;
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || null;
  await pool.query(
    `INSERT INTO merchant_billing (merchant_id, status, stripe_subscription_id, stripe_customer_id, livemode, plan_code,
       period_end, cancel_at_period_end, past_due_since)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       past_due_since = IF(VALUES(status) IN ('past_due','unpaid'), COALESCE(past_due_since, VALUES(past_due_since)), NULL),
       status = VALUES(status), stripe_subscription_id = VALUES(stripe_subscription_id),
       stripe_customer_id = COALESCE(VALUES(stripe_customer_id), stripe_customer_id), livemode = VALUES(livemode),
       plan_code = COALESCE(VALUES(plan_code), plan_code), period_end = VALUES(period_end),
       cancel_at_period_end = VALUES(cancel_at_period_end)`,
    [mid, sub.status, sub.id, customer, sub.livemode === undefined ? null : (sub.livemode ? 1 : 0), planCode,
     periodEnd ? new Date(periodEnd * 1000) : null, cancelling ? 1 : 0, UNPAID.includes(sub.status) ? new Date(Date.now()) : null]
  );
  forget(mid);
  const when = periodEnd ? dayText(new Date(periodEnd * 1000)) : '';
  console.log(`💳 [merchant ${mid}] Yanvio plan: ${sub.status}${when && OPEN.includes(sub.status) ? (cancelling ? `, ends ${when}` : `, renews ${when}`) : ''}`);
  return mid;
}

async function handleEvent(event: any) {
  const o = event?.data?.object || {};
  let mid: number | null = null;
  switch (event?.type) {
    case 'checkout.session.completed': {
      if (o.mode !== 'subscription') return;
      mid = Number(o.client_reference_id || o.metadata?.merchant_id) || null;
      if (mid && o.customer) {
        await pool.query(
          `INSERT INTO merchant_billing (merchant_id, stripe_customer_id) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE stripe_customer_id = VALUES(stripe_customer_id)`,
          [mid, typeof o.customer === 'string' ? o.customer : o.customer.id]
        );
      }
      if (o.subscription) await syncSubscription(typeof o.subscription === 'string' ? o.subscription : o.subscription.id, mid);
      return;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed':
      mid = await syncSubscription(o.id, null, o);
      break;
    case 'invoice.paid':
    case 'invoice.payment_succeeded':
    case 'invoice.payment_failed': {
      const sub = o.subscription || o.parent?.subscription_details?.subscription;
      if (sub) mid = await syncSubscription(typeof sub === 'string' ? sub : sub.id, null);
      break;
    }
    default:
      return; // other events change nothing here
  }
  if (mid) await noticePaused(mid); // a failed payment, or a plan that ended
}

export async function billingWebhook(req: Request, res: Response) {
  const secret = String(process.env.BILLING_STRIPE_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    console.warn('⚠️ Yanvio billing webhook arrived, but BILLING_STRIPE_WEBHOOK_SECRET isn’t set');
    return res.sendStatus(503); // Stripe tries again later
  }
  const raw = (req as any).rawBody as Buffer | undefined;
  if (!verifySignature(raw, req.headers['stripe-signature'] as string | undefined, secret)) {
    console.warn('🚫 Yanvio billing webhook: signature check failed');
    return res.sendStatus(400);
  }
  let event: any;
  try { event = JSON.parse(raw!.toString('utf8')); } catch { return res.sendStatus(400); }
  try {
    const [seen]: any = await pool.query('SELECT 1 FROM billing_events WHERE event_id = ?', [String(event.id)]);
    if (!seen.length) {
      await handleEvent(event);
      await pool.query('INSERT IGNORE INTO billing_events (event_id, type) VALUES (?, ?)', [String(event.id), String(event.type).slice(0, 80)]);
    }
    res.json({ received: true });
  } catch (e) {
    console.error('❌ Yanvio billing webhook failed (Stripe will try again):', stripeMessage(e));
    res.sendStatus(500);
  }
}

// ── reminders on WhatsApp, from Yanvio's own number ──────────
async function sendTemplate(to: string, name: string, lang: string, params: string[]): Promise<void> {
  const phoneId = process.env.PLATFORM_PHONE_ID || process.env.META_PHONE_ID;
  if (process.env.OTP_DEV_MODE !== 'false' || !phoneId) {
    console.log(`📨 (dev) Yanvio reminder "${name}" to ${to}: ${params.join(' | ')}`);
    return;
  }
  await axios.post(
    `https://graph.facebook.com/v21.0/${phoneId}/messages`,
    {
      messaging_product: 'whatsapp', to, type: 'template',
      template: {
        name, language: { code: lang || 'en' },
        components: params.length ? [{ type: 'body', parameters: params.map(text => ({ type: 'text', text })) }] : [],
      },
    },
    { headers: { Authorization: `Bearer ${process.env.META_ACCESS_TOKEN}`, 'Content-Type': 'application/json' } }
  );
  console.log(`📨 Yanvio reminder "${name}" sent to ${to}`);
}

// Once per shop and kind: a second server, or a second run, finds the row.
async function claim(mid: number, kind: string): Promise<boolean> {
  const [r]: any = await pool.query('INSERT IGNORE INTO billing_reminders (merchant_id, kind) VALUES (?, ?)', [mid, kind.slice(0, 60)]);
  return r.affectedRows === 1;
}

// Sends it; if WhatsApp refuses, the claim is let go so the next run
// tries again (and the log says why each time).
async function remind(mid: number, kind: string, phone: string, template: string, lang: string, params: string[], what: string): Promise<boolean> {
  try {
    await sendTemplate(String(phone || '').replace(/\D/g, ''), template, lang, params);
    return true;
  } catch (e: any) {
    const err = e?.response?.data?.error;
    console.error(`❌ [merchant ${mid}] ${what} reminder failed (tried again next time):`, err ? `${err.message}${err.code ? ` (${err.code})` : ''}` : e?.message);
    await pool.query('DELETE FROM billing_reminders WHERE merchant_id = ? AND kind = ?', [mid, kind.slice(0, 60)]).catch(() => {});
    return false;
  }
}

// Each pause, told once: the trial (by its end date), a failed payment
// (by the day it failed) or a cancelled plan (by its subscription).
function pauseKind(row: Row, s: BillingState): string | null {
  if (s.state !== 'paused') return null;
  if (s.reason === 'canceled') return `paused_cancel_${row.stripe_subscription_id || ''}`;
  if (s.reason === 'payment_failed') return `paused_pay_${row.stripe_subscription_id || ''}_${row.past_due_since ? ymd(row.past_due_since) : ''}`;
  return row.trial_ends_at ? `paused_trial_${ymd(row.trial_ends_at)}` : null;
}

async function noticePaused(mid: number, now = Date.now()): Promise<boolean> {
  const v = await getSettings();
  if (!v || v.enforce !== 'on' || !v.paused_template) return false;
  const [rows]: any = await pool.query(
    `SELECT b.*, m.business_name, m.login_phone FROM merchant_billing b JOIN merchants m ON m.id = b.merchant_id WHERE b.merchant_id = ?`, [mid]
  );
  const r = rows[0];
  if (!r) return false;
  const kind = pauseKind(r, stateOf(r, v, now));
  if (!kind || !(await claim(mid, kind))) return false;
  console.log(`⏸️ [merchant ${mid}] bot paused: telling the shop on WhatsApp`);
  return remind(mid, kind, r.login_phone, v.paused_template, v.template_language, [r.business_name], 'Paused');
}

export async function runReminders(now = Date.now()): Promise<number> {
  const v = await getSettings();
  if (!v || v.enforce !== 'on' || (!v.reminder_template && !v.paused_template)) return 0;
  const days = daysOf(v.reminder_days);
  const [rows]: any = await pool.query(
    `SELECT b.*, m.business_name, m.login_phone FROM merchant_billing b JOIN merchants m ON m.id = b.merchant_id WHERE b.exempt = 0`
  );
  let sent = 0;
  for (const r of rows) {
    const s = stateOf(r, v, now);
    if (s.state === 'trial' && r.trial_ends_at && v.reminder_template && days.length) {
      // The nearest reminder due goes out; earlier ones missed are skipped.
      const ends = new Date(r.trial_ends_at);
      const left = ends.getTime() - now;
      const due = days.filter(d => left <= d * DAY);
      if (!due.length) continue;
      const fresh: number[] = [];
      for (const d of due) if (await claim(r.merchant_id, `trial_${d}d_${ymd(ends)}`)) fresh.push(d);
      const nearest = Math.min(...due);
      if (fresh.includes(nearest) && await remind(r.merchant_id, `trial_${nearest}d_${ymd(ends)}`, r.login_phone,
          v.reminder_template, v.template_language, [r.business_name, dayText(ends)], 'Trial')) sent++;
    } else if (s.state === 'paused' && await noticePaused(r.merchant_id, now)) {
      sent++;
    }
  }
  return sent;
}

let jobs: NodeJS.Timeout[] = [];
function startJobs() {
  const minutes = int(process.env.BILLING_JOB_MINUTES, 15);
  jobs.forEach(j => clearInterval(j));
  jobs = [];
  if (minutes <= 0) { console.log('ℹ️ Yanvio billing reminders are off on this server (BILLING_JOB_MINUTES=0)'); return; }
  const run = async () => {
    try {
      await runReminders();
      await pool.query('DELETE FROM billing_events WHERE received_at < ?', [new Date(Date.now() - 90 * DAY)]);
    } catch (e: any) {
      if (!missing(e)) console.error('❌ Yanvio reminders failed:', e?.message || e);
    }
  };
  jobs = [setTimeout(run, 60_000), setInterval(run, minutes * 60_000)];
  jobs.forEach(j => j.unref?.());
}

export async function billingStartup() {
  const v = await getSettings().catch(() => null);
  if (!v) return; // the warning has been printed
  const mode = stripeMode();
  if (v.enforce === 'on') {
    console.log(`💷 Yanvio billing ON${mode ? ` · Stripe ${mode} mode` : ' · ⚠️ BILLING_STRIPE_SECRET_KEY is missing, so shops can’t pay'}`);
    if (!webhookReady()) console.warn('⚠️ BILLING_STRIPE_WEBHOOK_SECRET is missing: payments won’t reach Yanvio');
  } else {
    console.log(`💷 Yanvio billing off (switch it on on the Admin page)${mode ? ` · Stripe ${mode} mode ready` : ''}`);
  }
  if (!String(process.env.ADMIN_MERCHANT_IDS || '').trim()) console.warn('⚠️ ADMIN_MERCHANT_IDS isn’t set: nobody can open the Admin page');
  startJobs();
}

// ── the shop's own plan (/api/billing) ───────────────────────
export const billingRouter = Router();

billingRouter.get('/', async (req: AuthedRequest, res: Response) => {
  try {
    const s = await billingState(req.merchantId!);
    const v = await getSettings();
    const all = (await getPlans()) || [];
    const mine = all.find(p => p.code === s.plan_code);
    const row = s.available ? await rowOf(req.merchantId!).catch(() => null) : null;
    res.json({
      ...s,
      plan: mine ? publicPlan(mine) : null,
      plans: all.filter(p => p.active).map(publicPlan),
      vat_rate: int(v?.vat_rate, 20), trial_days: int(v?.trial_days, 14),
      trial_carries_over: carriesOver(row),
      payments_ready: Boolean(stripeMode()),
    });
  } catch (e) {
    console.error('Error fetching billing:', e);
    res.status(500).json({ error: 'Failed to fetch your plan' });
  }
});

const reply = (res: Response, r: { code: number; url?: string; error?: string }) =>
  res.status(r.code).json(r.url ? { url: r.url } : { error: r.error });

billingRouter.post('/checkout', async (req: AuthedRequest, res: Response) => {
  reply(res, await startCheckout(req.merchantId!, req.body?.plan ? String(req.body.plan) : undefined));
});
billingRouter.post('/portal', async (req: AuthedRequest, res: Response) => {
  reply(res, await openPortal(req.merchantId!));
});
billingRouter.post('/pay', async (req: AuthedRequest, res: Response) => {
  reply(res, await payNow(req.merchantId!));
});

// ── the website's pricing (public) ───────────────────────────
export async function publicPlans(_req: Request, res: Response) {
  try {
    const v = await getSettings();
    const plans = await getPlans();
    res.set('Cache-Control', 'public, max-age=60');
    if (!v || !plans) return res.json({ available: false, plans: [] });
    res.json({
      available: true, currency: 'GBP', vat_rate: int(v.vat_rate, 20), trial_days: int(v.trial_days, 14),
      plans: plans.filter(p => p.active).map(publicPlan),
    });
  } catch (e) {
    console.error('Error fetching plans:', e);
    res.status(500).json({ error: 'Failed to fetch plans' });
  }
}

// ── Yanvio's own Admin page (/api/admin) ─────────────────────
const adminIds = () => new Set(String(process.env.ADMIN_MERCHANT_IDS || '').split(/[\s,;]+/).map(Number).filter(n => n > 0));
export const isAdmin = (mid?: number) => Boolean(mid && adminIds().has(mid));

export const adminRouter = Router();
adminRouter.use((req: AuthedRequest, res: Response, next: NextFunction) => {
  if (isAdmin(req.merchantId)) return next();
  res.status(403).json({ error: 'This page is for the Yanvio team.' });
});

const publicBase = () => String(process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');

adminRouter.get('/billing', async (_req: AuthedRequest, res: Response) => {
  try {
    const v = await getSettings();
    const plans = await getPlans();
    if (!v || !plans) return res.json({ available: false });
    const [rows]: any = await pool.query(
      `SELECT m.id, m.business_name, m.login_phone, m.created_at, b.*
       FROM merchants m LEFT JOIN merchant_billing b ON b.merchant_id = m.id
       ORDER BY m.id DESC LIMIT 500`
    );
    const shops = rows.map((r: any) => ({
      id: r.id, name: r.business_name, phone: r.login_phone, created_at: r.created_at,
      exempt: Boolean(Number(r.exempt || 0)), ...stateOf(r.merchant_id ? r : null, v),
    }));
    const counts: Record<string, number> = {};
    for (const s of shops) counts[s.state] = (counts[s.state] || 0) + 1;
    res.json({
      available: true,
      settings: SETTINGS.map(d => ({ ...d, value: v[d.key] })),
      stripe: { mode: stripeMode(), webhook: webhookReady() },
      webhook_url: publicBase() ? `${publicBase()}/webhook/billing` : null,
      plans, shops, counts,
    });
  } catch (e) {
    console.error('Error fetching billing admin:', e);
    res.status(500).json({ error: 'Failed to load billing' });
  }
});

adminRouter.put('/billing/settings', async (req: AuthedRequest, res: Response) => {
  const values = req.body?.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) return res.status(400).json({ error: 'Nothing to save.' });
  const changes: [string, string][] = [];
  for (const [k, raw] of Object.entries(values)) {
    const def = SETTINGS.find(s => s.key === k);
    if (!def) return res.status(400).json({ error: `Unknown setting: ${k}` });
    const r = checkSetting(def, raw);
    if (r.error) return res.status(400).json({ error: r.error });
    changes.push([k, r.value!]);
  }
  if (!changes.length) return res.status(400).json({ error: 'Nothing to save.' });
  try {
    if (changes.some(([k, val]) => k === 'enforce' && val === 'on')) {
      if (!stripeMode() || !webhookReady()) {
        return res.status(400).json({ error: 'Before switching billing on, add BILLING_STRIPE_SECRET_KEY and BILLING_STRIPE_WEBHOOK_SECRET on Render, so shops can pay and Yanvio hears about it.' });
      }
      if (!((await getPlans()) || []).some(p => p.active)) {
        return res.status(400).json({ error: 'Put a plan on sale before switching billing on.' });
      }
    }
    for (const [k, val] of changes) await saveSetting(k, val);
    forget();
    console.log(`🛠️ [admin ${req.merchantId}] billing settings: ${changes.map(([k, val]) => `${k}=${val === '' ? '(empty)' : val}`).join(', ')}`);
    await audit(req.merchantId, 'billing', `Billing settings: ${changes.map(([k]) => SETTINGS.find(d => d.key === k)?.label || k).join(', ')}`,
      { after: Object.fromEntries(changes) });
    res.json({ success: true });
  } catch (e) {
    if (missing(e)) return res.status(409).json({ error: 'The database needs migrate_v13.' });
    console.error('Error saving billing settings:', e);
    res.status(500).json({ error: 'Failed to save' });
  }
});

// A plan as the Admin page sends it, checked. `partial` for changes.
function checkPlan(b: any, partial: boolean): { error?: string; fields?: Record<string, any> } {
  const f: Record<string, any> = {};
  if (!partial || 'name' in b) {
    const name = String(b.name ?? '').trim();
    if (name.length < 2 || name.length > 60) return { error: 'Plan name: 2 to 60 characters.' };
    f.name = name;
  }
  if ('description' in b) {
    const d = String(b.description ?? '').trim();
    if (d.length > 200) return { error: 'Description: at most 200 characters.' };
    f.description = d;
  }
  if ('features' in b) {
    const list = (Array.isArray(b.features) ? b.features : String(b.features ?? '').split('\n'))
      .map((x: any) => String(x).trim()).filter(Boolean);
    if (list.length > 12) return { error: 'What’s included: at most 12 lines.' };
    if (list.some((x: string) => x.length > 90)) return { error: 'What’s included: at most 90 characters a line.' };
    f.features = list.join('\n');
  }
  if (!partial || 'price' in b) {
    const raw = String(b.price ?? '').replace(/[£,\s]/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) return { error: 'Price: an amount in pounds, like 20 or 19.99.' };
    const pence = Math.round(Number(raw) * 100);
    if (pence < 100 || pence > 1_000_000) return { error: 'Price: between £1 and £10,000.' };
    f.price_pence = pence;
  }
  if ('interval' in b) {
    if (!['month', 'year'].includes(b.interval)) return { error: 'Billed every month or every year.' };
    f.billing_interval = b.interval;
  }
  if ('active' in b) f.active = b.active ? 1 : 0;
  if ('sort_order' in b) f.sort_order = Math.max(0, Math.min(999, int(b.sort_order, 0)));
  return { fields: f };
}

const money = (p: number) => `£${(p / 100).toFixed(2)}`;

adminRouter.post('/billing/plans', async (req: AuthedRequest, res: Response) => {
  const r = checkPlan(req.body || {}, false);
  if (r.error) return res.status(400).json({ error: r.error });
  try {
    const base = String(r.fields!.name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'plan';
    const [taken]: any = await pool.query('SELECT code FROM billing_plans WHERE code LIKE ?', [`${base}%`]);
    const used = new Set(taken.map((t: any) => t.code));
    let code = base, n = 2;
    while (used.has(code)) code = `${base}_${n++}`;
    const f: Record<string, any> = { description: '', features: '', billing_interval: 'month', active: 1, sort_order: 10, ...r.fields, code };
    const cols = Object.keys(f);
    await pool.query(`INSERT INTO billing_plans (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map(c => f[c]));
    plansCache = null;
    console.log(`🛠️ [admin ${req.merchantId}] plan added: ${f.name}, ${money(f.price_pence)} a ${f.billing_interval}`);
    await audit(req.merchantId, 'billing', `Plan added: ${f.name}, ${money(f.price_pence)} a ${f.billing_interval}`, { after: { code, ...r.fields } });
    res.json({ success: true, code });
  } catch (e) {
    if (missing(e)) return res.status(409).json({ error: 'The database needs migrate_v13.' });
    console.error('Error adding plan:', e);
    res.status(500).json({ error: 'Failed to add the plan' });
  }
});

adminRouter.put('/billing/plans/:id', async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const r = checkPlan(req.body || {}, true);
  if (r.error) return res.status(400).json({ error: r.error });
  const f = r.fields!;
  if (!Object.keys(f).length) return res.status(400).json({ error: 'Nothing to change.' });
  try {
    const plans = (await getPlans()) || [];
    const plan = plans.find(p => p.id === id);
    if (!plan) return res.status(404).json({ error: 'No such plan.' });
    if (f.active === 0 && plan.active && !plans.some(p => p.active && p.id !== id) && (await getSettings())?.enforce === 'on') {
      return res.status(400).json({ error: 'Keep at least one plan on sale while billing is on.' });
    }
    const cols = Object.keys(f);
    await pool.query(`UPDATE billing_plans SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map(c => f[c]), id]);
    plansCache = null;
    const said = cols.map(c => c === 'price_pence' ? `price ${money(f[c])}` : c === 'features' ? 'what’s included'
      : c === 'active' ? (f[c] ? 'on sale' : 'off sale') : c === 'billing_interval' ? `every ${f[c]}` : c.replace('_', ' '));
    console.log(`🛠️ [admin ${req.merchantId}] plan "${plan.name}" changed: ${said.join(', ')}`);
    await audit(req.merchantId, 'billing', `Plan "${plan.name}" changed: ${said.join(', ')}`,
      { before: Object.fromEntries(cols.map(c => [c, (plan as any)[c === 'price_pence' ? 'price_pence' : c === 'billing_interval' ? 'interval' : c]])), after: f });
    res.json({ success: true });
  } catch (e) {
    if (missing(e)) return res.status(409).json({ error: 'The database needs migrate_v13.' });
    console.error('Error changing plan:', e);
    res.status(500).json({ error: 'Failed to change the plan' });
  }
});

adminRouter.put('/billing/shops/:id', async (req: AuthedRequest, res: Response) => {
  const mid = Number(req.params.id);
  const b = req.body || {};
  const hasDays = 'trial_days_left' in b;
  const daysLeft = hasDays ? Number(b.trial_days_left) : 0;
  if (hasDays && !(Number.isInteger(daysLeft) && daysLeft >= 0 && daysLeft <= 365)) {
    return res.status(400).json({ error: 'Days left of the free trial: 0 to 365 (0 ends it now).' });
  }
  if (!('exempt' in b) && !hasDays) return res.status(400).json({ error: 'Nothing to change.' });
  try {
    const [m]: any = await pool.query('SELECT id, business_name FROM merchants WHERE id = ?', [mid]);
    if (!m.length) return res.status(404).json({ error: 'No such shop.' });
    const notes: string[] = [];
    if ('exempt' in b) {
      await pool.query(
        'INSERT INTO merchant_billing (merchant_id, exempt) VALUES (?, ?) ON DUPLICATE KEY UPDATE exempt = VALUES(exempt)',
        [mid, b.exempt ? 1 : 0]
      );
      notes.push(b.exempt ? 'exempt' : 'no longer exempt');
    }
    if (hasDays) {
      const ends = new Date(Date.now() + daysLeft * DAY);
      await pool.query(
        'INSERT INTO merchant_billing (merchant_id, trial_ends_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE trial_ends_at = VALUES(trial_ends_at)',
        [mid, ends]
      );
      notes.push(daysLeft ? `free trial now ends ${dayText(ends)}` : 'free trial ended now');
    }
    forget(mid);
    console.log(`🛠️ [admin ${req.merchantId}] shop ${mid} (${m[0].business_name}): ${notes.join(', ')}`);
    await audit(req.merchantId, 'billing', `${m[0].business_name}: ${notes.join(', ')}`, { merchantId: mid, after: b });
    res.json({ success: true });
  } catch (e) {
    if (missing(e)) return res.status(409).json({ error: 'The database needs migrate_v13.' });
    console.error('Error changing shop billing:', e);
    res.status(500).json({ error: 'Failed to change the shop' });
  }
});
