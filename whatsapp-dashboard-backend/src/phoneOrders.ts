// src/phoneOrders.ts — orders the shop takes by phone (Orders → New order)
// ─────────────────────────────────────────────────────────────
// A customer rings the shop instead of messaging. The shop types the
// order in, and from then on it's an order like any other: the same
// prices, VAT, delivery charge and minimum as on WhatsApp, the same stock
// counts, docket, Pay button, receipt and updates. It's marked 📞 Phone.
//
// The customer gets it on WhatsApp:
//   • messaged the shop in the last 24 hours → the message a WhatsApp
//     order gets (Pay button, or "Order confirmed"), saying it was by phone
//   • otherwise → WhatsApp's approved order message (templates.ts)
//   • not approved yet → the order is kept and marked "waiting". It goes
//     by itself once WhatsApp approves the message (checked every 10
//     minutes), or as soon as the customer messages the shop.
//
// Its Pay button opens /pay/<receipt key>: the order's Stripe page, made
// afresh when the last one has expired (Stripe keeps one for 24 hours), so
// it works however late it's tapped. A paid or cancelled order's link
// opens its receipt instead.
//
// Order updates (paid, fulfilled, cancelled) to a customer whose 24 hours
// are up go as the approved update message: WhatsApp orders' too.
//
// Needs migrate_v18, and the "phone_orders" feature (on unless Yanvio
// switches it off).
// ─────────────────────────────────────────────────────────────
import { Router, Request, Response } from 'express';
import Stripe from 'stripe';
import pool from './db';
import { AuthedRequest } from './auth';
import { channelByMerchantId, sendTemplate } from './wa';
import {
  saveOrder, sendOrderMessage, orderEvent, orderLog, orderPrice, getOrderRules, priceBasket, tidyAddress, money,
  CartItem, BasketPrice, SavedOrder,
} from './bot';
import {
  syncTemplates, approved, windowOpen, param, renderTemplate, stateText, plainWaError,
  TEMPLATE_NAMES, TEMPLATE_LANG, KINDS, Kind,
} from './templates';
import { firstName } from './welcome';
import { getStripeAccount, createCheckoutForMerchant } from './stripe';
import { vatLinesOf, plainPage } from './receipt';
import { publicBase } from './cards';
import { stockOf } from './stock';
import { requireFeature } from './features';

// server.ts hands over how to reach the dashboard and keep the chat.
type Deps = {
  emit: (merchantId: number, event: string, payload: any) => void;
  saveMessage: (merchantId: number, customerId: number, direction: 'inbound' | 'outbound', text: string, wamid: string | null) => Promise<boolean>;
};
let deps: Deps = { emit: () => {}, saveMessage: async () => true };
export function initPhoneOrders(d: Deps) { deps = d; }
const logChat = (merchantId: number, customerId: number, text: string, wamid: string | null) =>
  deps.saveMessage(merchantId, customerId, 'outbound', text, wamid);

// migrate_v18 there? Remembered once it is. Until then the checks made on
// every message (orders waiting to go, updates) ask at most once a
// minute; the dashboard's requests always ask.
let ready = false;
let askedAt = 0;
export async function phoneOrdersReady(often = false): Promise<boolean> {
  if (ready || (often && Date.now() - askedAt < 60_000)) return ready;
  askedAt = Date.now();
  try {
    await pool.query('SELECT source, wa_status, wa_error FROM orders LIMIT 0');
    await pool.query('SELECT id FROM wa_templates LIMIT 0');
    ready = true;
  } catch { /* not yet */ }
  return ready;
}
const NOT_READY = 'Phone orders need the latest database update (migrate_v18).';

// ── the customer's WhatsApp number ──────────────────────────
// "07700 900123", "+44 7700 900123", "0044 7700 900123" → 447700900123,
// the way WhatsApp writes it. A number from abroad needs its country code
// (+…). null when it isn't a phone number.
export function waNumberFrom(raw: any): string | null {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 30 || !/^\+?[\d\s().-]+$/.test(s)) return null;
  let d = s.replace(/\D/g, '');
  if (!s.startsWith('+')) {
    if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = '44' + d.slice(1);
    else if (/^7\d{9}$/.test(d)) d = '44' + d;   // a UK mobile without its 0
  }
  if (d.startsWith('440')) d = '44' + d.slice(3);  // +44 (0)7700…
  return /^[1-9]\d{9,14}$/.test(d) ? d : null;
}
export function prettyNumber(d: string): string {
  return /^447\d{9}$/.test(d) ? `+44 ${d.slice(2, 6)} ${d.slice(6)}` : `+${d}`;
}

// ── what's being ordered ─────────────────────────────────────
// The items the bot would sell: a product with options is ordered by its
// options ("Palm Plate — 10″"), and nothing switched off can be ordered.
async function cartFrom(merchantId: number, raw: any): Promise<{ cart: CartItem[]; error?: string }> {
  if (!Array.isArray(raw) || raw.length === 0) return { cart: [], error: 'Add at least one item.' };
  if (raw.length > 50) return { cart: [], error: 'An order can have up to 50 different items.' };
  const want = new Map<number, number>();
  for (const x of raw) {
    const id = Number(x?.product_id), qty = Number(x?.qty);
    if (!Number.isInteger(id) || id <= 0) return { cart: [], error: 'Something in the order isn’t one of your products.' };
    if (!Number.isInteger(qty) || qty < 1 || qty > 9999) return { cart: [], error: 'Quantities are whole numbers from 1 to 9999.' };
    want.set(id, Math.min(9999, (want.get(id) || 0) + qty));
  }
  const [rows]: any = await pool.query(
    `SELECT p.id, p.name, p.unit, p.price, p.parent_id, par.name AS parent_name, par.active AS parent_active,
            (SELECT COUNT(*) FROM products k WHERE k.parent_id = p.id AND k.active = 1) AS options
     FROM products p LEFT JOIN products par ON par.id = p.parent_id
     WHERE p.merchant_id = ? AND p.active = 1 AND p.id IN (?)`,
    [merchantId, [...want.keys()]]);
  const byId = new Map<number, any>(rows.map((r: any) => [Number(r.id), r]));
  const cart: CartItem[] = [];
  for (const [id, qty] of want) {
    const r = byId.get(id);
    if (!r || (r.parent_id && Number(r.parent_active) !== 1)) return { cart: [], error: 'An item in this order isn’t on sale any more. Take it out and try again.' };
    if (Number(r.options) > 0) return { cart: [], error: `Choose which ${r.name} (it has options).` };
    cart.push({ product_id: id, name: r.parent_name ? `${r.parent_name} — ${r.name}` : r.name, unit: r.unit || '', price: Number(r.price), qty });
  }
  return { cart };
}

// "2 × Samosa (£7.00), 1 × Mango Lassi (£3.50)", for the order message.
function itemsOneLine(cart: CartItem[], max = 480): string {
  const parts = cart.map(c => `${c.qty} × ${c.name} (${money(c.qty * c.price)})`);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const more = parts.length - i - 1;
    const next = (out ? out + ', ' : '') + parts[i];
    const tail = more ? `, and ${more} more` : '';
    if (next.length + tail.length > max && out) return `${out}, and ${parts.length - i} more`;
    out = next;
  }
  return out;
}

async function shopName(merchantId: number): Promise<string> {
  const [r]: any = await pool.query('SELECT business_name FROM merchants WHERE id = ?', [merchantId]);
  return (r[0]?.business_name || 'Our shop').slice(0, 40);
}

// ── sending a phone order ────────────────────────────────────
export type WaStatus = 'sent' | 'template' | 'waiting' | 'failed';
export type Delivery = { status: WaStatus | 'skipped'; error: string | null };

// Messages watched for a "failed" status from WhatsApp (an hour is plenty).
const WATCH_MS = 60 * 60 * 1000;
const watched = new Map<string, { at: number; merchantId: number; orderId: number; kind: 'message' | 'template' }>();
function watch(wamid: string | null, w: { merchantId: number; orderId: number; kind: 'message' | 'template' }) {
  if (!wamid) return;
  const now = Date.now();
  for (const [id, x] of watched) { if (now - x.at <= WATCH_MS) break; watched.delete(id); }
  watched.set(wamid, { at: now, ...w });
}

async function record(merchantId: number, orderId: number, d: Delivery) {
  if (d.status === 'skipped') return;
  await pool.query('UPDATE orders SET wa_status = ?, wa_error = ? WHERE id = ?', [d.status, d.error ? d.error.slice(0, 255) : null, orderId]);
  deps.emit(merchantId, 'order:wa', { id: orderId, wa_status: d.status, wa_error: d.error });
}

// Send (or send again) a phone order to its customer, and note how it went.
// price: the sums as just worked out (a new order); otherwise rebuilt.
export async function deliverOrder(merchantId: number, orderId: number, why: 'new' | 'retry' | 'job' | 'messaged',
                                   price?: BasketPrice, onlyTemplate = false): Promise<Delivery> {
  const [rows]: any = await pool.query(
    `SELECT o.*, c.whatsapp_id, c.name AS customer_name FROM orders o JOIN customers c ON c.id = o.customer_id
     WHERE o.id = ? AND o.merchant_id = ?`, [orderId, merchantId]);
  if (!rows.length) return { status: 'skipped', error: 'That order isn’t there.' };
  const o = rows[0];
  if (o.status === 'cancelled') return { status: 'skipped', error: 'The order was cancelled.' };
  const channel = await channelByMerchantId(merchantId);
  let d: Delivery;
  if (!channel) {
    d = { status: 'failed', error: 'No WhatsApp number is connected to your shop.' };
    await record(merchantId, orderId, d);
    return d;
  }
  const [items]: any = await pool.query('SELECT product_id, name_snap, qty, unit_price FROM order_items WHERE order_id = ? ORDER BY id', [orderId]);
  const cart: CartItem[] = items.map((i: any) => ({ product_id: Number(i.product_id) || 0, name: i.name_snap, unit: '', price: Number(i.unit_price), qty: Number(i.qty) }));
  const sums = price || orderPrice(o, cart);
  const shop = await shopName(merchantId);
  const token: string | null = o.receipt_token || null;
  const base = publicBase();
  const payOnline = Boolean(o.payment_ref) && o.payment_status !== 'paid';
  try {
    if (!onlyTemplate && await windowOpen(o.customer_id)) {
      // Within their 24 hours: the very message a WhatsApp order gets.
      const payUrl = payOnline ? (base && token ? `${base}/pay/${token}` : await checkoutUrl(o)) : null;
      const order: SavedOrder = { id: o.id, orderNo: o.order_no, price: sums, total: Number(o.total_amount), link: null, receiptToken: token, counted: 0 };
      const { wamid, logText } = await sendOrderMessage({
        channel, merchantId, to: o.whatsapp_id, order, cart, address: o.delivery_address || null,
        payUrl: payUrl && payUrl !== 'paid' ? payUrl : null, intro: `📞 Your order by phone with ${shop}.`,
        log: (t, w) => logChat(merchantId, o.customer_id, t, w).then(() => undefined),
      });
      await logChat(merchantId, o.customer_id, logText, wamid);
      watch(wamid, { merchantId, orderId, kind: 'message' });
      d = { status: 'sent', error: null };
    } else {
      // After their 24 hours, or never messaged: WhatsApp's approved message.
      const kind: Kind = payOnline && token && base ? 'pay' : 'placed';
      const synced = await syncTemplates(channel, { create: true, force: why === 'retry' || why === 'job' });
      const state = synced.states?.[kind] || null;
      if (state?.status === 'APPROVED') {
        const values = [
          param(firstName(o.customer_name) || 'there', 40), param(shop, 60), param(o.order_no, 40),
          param(itemsOneLine(cart), 500), param(o.delivery_address || 'Collection from the shop', 250), param(money(Number(o.total_amount)), 20),
        ];
        const wamid = await sendTemplate(channel, o.whatsapp_id, {
          name: TEMPLATE_NAMES[kind], language: TEMPLATE_LANG, body: values, ...(kind === 'pay' ? { urlSuffix: token! } : {}),
        });
        await logChat(merchantId, o.customer_id, renderTemplate(kind, values, kind === 'pay' ? token! : undefined), wamid);
        watch(wamid, { merchantId, orderId, kind: 'template' });
        d = { status: 'template', error: null };
      } else if (!channel.waba_id) {
        d = { status: 'failed', error: 'Your WhatsApp number has no WhatsApp Business account on record, so the order message can’t be added. It goes once the customer messages you.' };
      } else if (state && ['REJECTED', 'PAUSED', 'DISABLED', 'MISSING', 'NOT_MADE'].includes(state.status)) {
        d = { status: 'failed', error: `${stateText(state)}. It goes once the customer messages you.` };
      } else {
        d = { status: 'waiting', error: synced.problem && !state
          ? `Couldn’t add the order message to your WhatsApp account yet (${synced.problem}). Trying again every few minutes.`
          : 'Waiting for WhatsApp to approve the order message (usually a few minutes). It goes by itself once approved.' };
      }
    }
  } catch (e: any) {
    d = { status: 'failed', error: plainWaError(e.code, e.message) };
    console.error(`❌ [merchant ${merchantId}] phone order ${o.order_no} not sent on WhatsApp: ${e.message}`);
  }
  await record(merchantId, orderId, d);
  if (why !== 'new' && (d.status === 'sent' || d.status === 'template')) {
    console.log(`📨 [merchant ${merchantId}] phone order ${o.order_no} sent on WhatsApp (${d.status === 'sent' ? 'message' : 'approved order message'}; ${why})`);
  }
  return d;
}

// WhatsApp said a watched message never arrived (server.ts's status hook).
export async function orderMessageFailed(wamid: string, code: any, title: string): Promise<boolean> {
  const w = watched.get(wamid);
  if (!w) return false;
  watched.delete(wamid);
  // The 24 hours ran out as it went: the approved message instead.
  if (w.kind === 'message' && Number(code) === 131047) {
    await deliverOrder(w.merchantId, w.orderId, 'job', undefined, true);
    return true;
  }
  // Anything else about the Pay button: bot.ts sends it as plain text.
  if (w.kind === 'message' && Number(code) !== 131026) return true;
  await record(w.merchantId, w.orderId, { status: 'failed', error: plainWaError(code, title) });
  return true;
}

// A customer with an order still to send has just messaged: their 24
// hours are open, so it goes now.
export async function deliverWaitingFor(merchantId: number, customerId: number) {
  if (!(await phoneOrdersReady(true))) return;
  const [rows]: any = await pool.query(
    `SELECT id FROM orders WHERE merchant_id = ? AND customer_id = ? AND wa_status IN ('waiting', 'failed')
       AND status <> 'cancelled' AND created_at > NOW() - INTERVAL 7 DAY ORDER BY id`, [merchantId, customerId]);
  for (const r of rows) await deliverOrder(merchantId, r.id, 'messaged');
}

// Every few minutes: phone orders waiting for WhatsApp's approval.
let jobBusy = false;
export async function runWaitingOrders(): Promise<number> {
  if (jobBusy || !(await phoneOrdersReady(true))) return 0;
  jobBusy = true;
  let sent = 0;
  try {
    const [rows]: any = await pool.query(
      `SELECT id, merchant_id FROM orders WHERE wa_status = 'waiting' AND status <> 'cancelled'
         AND created_at > NOW() - INTERVAL 7 DAY ORDER BY id LIMIT 200`);
    for (const r of rows) {
      const d = await deliverOrder(r.merchant_id, r.id, 'job');
      if (d.status === 'sent' || d.status === 'template') sent++;
    }
  } catch (e: any) {
    console.error('❌ Phone orders waiting for WhatsApp: check failed:', e.message);
  } finally {
    jobBusy = false;
  }
  return sent;
}
export function phoneOrdersStartup() {
  const minutes = Number(process.env.PHONE_ORDERS_JOB_MINUTES ?? 10);
  if (!(minutes > 0)) return;
  const run = () => { runWaitingOrders().catch(() => { /* logged inside */ }); };
  setTimeout(run, 60_000).unref?.();
  setInterval(run, minutes * 60_000).unref?.();
}

// ── order updates after the 24 hours ────────────────────────
// Paid, fulfilled or cancelled, for a customer whose 24 hours are up: the
// approved update message. true when it went (or was tried) that way;
// false and the caller sends its usual message (their 24 hours are open,
// or this shop has no approved update message).
export async function sendUpdateTemplate(merchantId: number, customerId: number, phone: string, orderNo: string, update: string): Promise<boolean> {
  try {
    if (!(await phoneOrdersReady(true)) || await windowOpen(customerId)) return false;
    const channel = await channelByMerchantId(merchantId);
    if (!channel?.waba_id) return false;
    if (!(await approved(channel, 'update'))) {
      await syncTemplates(channel);
      if (!(await approved(channel, 'update'))) return false;
    }
    const [c]: any = await pool.query('SELECT name FROM customers WHERE id = ?', [customerId]);
    const values = [param(firstName(c[0]?.name) || 'there', 40), param(orderNo, 40), param(await shopName(merchantId), 60), param(update, 400)];
    try {
      const wamid = await sendTemplate(channel, phone, { name: TEMPLATE_NAMES.update, language: TEMPLATE_LANG, body: values });
      await logChat(merchantId, customerId, renderTemplate('update', values), wamid);
      console.log(`📨 [merchant ${merchantId}] update on ${orderNo} sent as the approved update message (the customer’s 24 hours are up)`);
    } catch (e: any) {
      console.error(`❌ [merchant ${merchantId}] update on ${orderNo} not sent: ${plainWaError(e.code, e.message)}`);
    }
    return true;
  } catch (e: any) {
    console.error('⚠️ Update message check failed, sending the usual message:', e.message);
    return false;
  }
}

// ── /pay/<receipt key>: the Pay button's page ───────────────
// What Stripe should charge, line by line, from the saved order: the same
// lines the first payment page had. If they don't come to the order's
// total to the penny, one line for the whole order instead.
async function payItemsFor(o: any) {
  const [items]: any = await pool.query('SELECT name_snap, qty, unit_price FROM order_items WHERE order_id = ? ORDER BY id', [o.id]);
  const lines = items.map((i: any) => ({ name: i.name_snap, qty: Number(i.qty), price: Number(i.unit_price) }));
  const subtotal = lines.reduce((s: number, l: any) => s + l.qty * l.price, 0);
  if (Number(o.delivery_fee) > 0) lines.push({ name: 'Delivery', qty: 1, price: Number(o.delivery_fee) });
  if (o.vat_included !== null && o.vat_included !== undefined && Number(o.vat_included) === 0) {
    for (const l of vatLinesOf(o, subtotal)) if (l.vat > 0) lines.push({ name: `VAT (${l.rate}%)`, qty: 1, price: l.vat });
  }
  const pence = lines.reduce((s: number, l: any) => s + Math.round(l.price * 100) * l.qty, 0);
  return pence === Math.round(Number(o.total_amount) * 100) ? lines : [{ name: `Order ${o.order_no}`, qty: 1, price: Number(o.total_amount) }];
}

// The order's Stripe page: the open one, or a fresh one when it has
// expired. 'paid' when Stripe has the money and its message to us is on
// its way. Only one fresh page can win: if two taps race, the other's
// page is switched off at once, so nobody can pay twice.
async function checkoutUrl(o: any): Promise<string | 'paid' | null> {
  const acct = await getStripeAccount(o.merchant_id);
  const secret = acct?.secret_key || process.env.STRIPE_SECRET_KEY;
  if (!secret) return null;
  const stripe = new Stripe(secret);
  const look = async (ref: string | null) => {
    if (!ref || !String(ref).startsWith('cs_')) return null;
    try { return await stripe.checkout.sessions.retrieve(ref); } catch { return null; }
  };
  const s: any = await look(o.payment_ref);
  if (s?.status === 'open' && s.url) return s.url;
  if (s?.status === 'complete') return 'paid';
  const [c]: any = await pool.query('SELECT whatsapp_id FROM customers WHERE id = ?', [o.customer_id]);
  const link = await createCheckoutForMerchant(o.merchant_id, {
    orderNo: o.order_no, orderId: o.id, items: await payItemsFor(o), customerPhone: c[0]?.whatsapp_id || '',
  });
  if (!link) return null;
  const [u]: any = await pool.query(
    "UPDATE orders SET payment_ref = ? WHERE id = ? AND payment_ref <=> ? AND payment_status <> 'paid' AND status <> 'cancelled'",
    [link.id, o.id, o.payment_ref]);
  if (!u.affectedRows) {
    try { await stripe.checkout.sessions.expire(link.id); } catch { /* it simply expires */ }
    const [now]: any = await pool.query('SELECT payment_ref, payment_status, status FROM orders WHERE id = ?', [o.id]);
    if (!now.length || now[0].payment_status === 'paid' || now[0].status === 'cancelled') return 'paid';
    const other: any = await look(now[0].payment_ref);
    return other?.status === 'open' && other.url ? other.url : null;
  }
  console.log(`💳 [merchant ${o.merchant_id}] a fresh payment page for ${o.order_no} (the last one had expired)`);
  return link.url;
}

export async function payRoute(req: Request, res: Response) {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
  const token = String(req.params.token || '');
  const page = (code: number, title: string, text: string) => res.status(code).type('html').send(plainPage(title, text));
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return page(404, 'Payment link not found', 'This payment link isn’t valid. Ask the shop to send it again.');
  try {
    const [rows]: any = await pool.query(
      `SELECT id, merchant_id, customer_id, order_no, status, payment_status, payment_ref, total_amount, delivery_fee,
              vat_rate, vat_amount, vat_included, vat_breakdown
       FROM orders WHERE receipt_token = ?`, [token]);
    if (!rows.length) return page(404, 'Payment link not found', 'This payment link isn’t valid. Ask the shop to send it again.');
    const o = rows[0];
    const receipt = `/receipt/${token}`;
    if (o.payment_status === 'paid' || o.status === 'cancelled' || !o.payment_ref) return res.redirect(303, receipt);
    const url = await checkoutUrl(o);
    if (url === 'paid') return res.redirect(303, receipt);
    if (!url) return page(503, 'Payment unavailable', 'Sorry, card payment for this order isn’t available right now. Please try again in a few minutes, or contact the shop.');
    return res.redirect(303, url);
  } catch (e: any) {
    console.error('❌ Payment link failed:', e.message);
    return page(500, 'Payment unavailable', 'Sorry, something went wrong. Please try again in a minute.');
  }
}

// ── the dashboard: Orders → New order ────────────────────────
export const phoneOrdersRouter = Router();
phoneOrdersRouter.use(requireFeature('phone_orders'));

const takesCards = async (merchantId: number) =>
  Boolean((await getStripeAccount(merchantId))?.secret_key || process.env.STRIPE_SECRET_KEY);

// What the New order panel needs to know first. Opening it adds the order
// messages to the shop's WhatsApp account if they aren't there yet.
phoneOrdersRouter.get('/setup', async (req: AuthedRequest, res: Response) => {
  const mid = req.merchantId!;
  try {
    if (!(await phoneOrdersReady())) return res.json({ available: false, error: NOT_READY });
    const channel = await channelByMerchantId(mid);
    const rules = await getOrderRules(mid);
    const cards = await takesCards(mid);
    let templates: any = null;
    let problem: string | null = null;
    if (channel) {
      const synced = await syncTemplates(channel, { create: true });
      problem = synced.problem;
      if (synced.states) {
        templates = Object.fromEntries(KINDS.map(k => [k, synced.states![k]
          ? { status: synced.states![k]!.status, text: stateText(synced.states![k]) } : null]));
      }
    }
    res.json({
      available: true,
      channel: channel ? { number: channel.display_number ? prettyNumber(String(channel.display_number).replace(/\D/g, '')) : null } : null,
      takes_cards: cards,
      message: cards && publicBase() ? 'pay' : 'placed',
      rules: { min_order: rules.min_order, delivery_fee: rules.delivery_fee, free_over: rules.free_over },
      templates, template_problem: problem,
    });
  } catch (e: any) {
    console.error('Error loading phone order setup:', e.message);
    res.status(500).json({ error: 'Couldn’t load New order.' });
  }
});

// The customer, from the number typed so far: their name, last address,
// how many orders, and whether they've messaged in the last 24 hours.
phoneOrdersRouter.get('/customer', async (req: AuthedRequest, res: Response) => {
  const phone = waNumberFrom(req.query.phone);
  if (!phone) return res.json({ valid: false });
  try {
    const [c]: any = await pool.query('SELECT id, name FROM customers WHERE merchant_id = ? AND whatsapp_id = ?', [req.merchantId, phone]);
    if (!c.length) return res.json({ valid: true, phone, display: prettyNumber(phone), customer: null, window_open: false });
    let address: string | null = null;
    try {
      const [a]: any = await pool.query('SELECT delivery_address FROM customers WHERE id = ?', [c[0].id]);
      address = a[0]?.delivery_address || null;
    } catch { /* no migrate_v9 */ }
    const [n]: any = await pool.query("SELECT COUNT(*) AS n FROM orders WHERE customer_id = ? AND status <> 'cancelled'", [c[0].id]);
    res.json({
      valid: true, phone, display: prettyNumber(phone),
      customer: { name: c[0].name && c[0].name !== 'Unknown Customer' ? c[0].name : '', address, orders: Number(n[0].n) },
      window_open: await windowOpen(c[0].id),
    });
  } catch (e: any) {
    console.error('Error looking up a customer:', e.message);
    res.status(500).json({ error: 'Couldn’t look the customer up.' });
  }
});

// The sums, exactly as WhatsApp would work them out, as items are added.
phoneOrdersRouter.post('/quote', async (req: AuthedRequest, res: Response) => {
  const mid = req.merchantId!;
  try {
    const { cart, error } = await cartFrom(mid, req.body?.items);
    if (error) return res.status(400).json({ error });
    const rules = await getOrderRules(mid);
    const p = priceBasket(cart, rules);
    const stock = await stockOf(mid, cart.map(c => c.product_id));
    res.json({
      lines: cart.map(c => ({ product_id: c.product_id, name: c.name, qty: c.qty, price: c.price, line_total: Math.round(c.qty * c.price * 100) / 100,
        left: stock.has(c.product_id) ? stock.get(c.product_id)!.left : null })),
      subtotal: p.subtotal, delivery: p.delivery, free_delivery: p.freeDelivery, vat: p.vat, vat_included: p.vatIncluded,
      vat_lines: p.vatLines, total: p.total, meets_minimum: p.meetsMinimum, shortfall: p.shortfall, min_order: rules.min_order,
    });
  } catch (e: any) {
    console.error('Error pricing a phone order:', e.message);
    res.status(500).json({ error: 'Couldn’t work out the total.' });
  }
});

const notEnough = (short: CartItem[], left: Map<number, number>) =>
  `Not enough in stock. ${short.map(c => `${c.name}: ${left.get(c.product_id) ?? 0} left`).join('; ')}.`;

// Place it.
phoneOrdersRouter.post('/', async (req: AuthedRequest, res: Response) => {
  const mid = req.merchantId!;
  const b = req.body || {};
  try {
    if (!(await phoneOrdersReady())) return res.status(409).json({ error: NOT_READY });
    const phone = waNumberFrom(b.phone);
    if (!phone) return res.status(400).json({ error: 'That isn’t a mobile number. Type it like 07700 900123, or with + and the country code for a number from abroad.' });
    const { address, hasPostcode, hasStreet } = tidyAddress(String(b.address ?? '').slice(0, 400));
    if (!address) return res.status(400).json({ error: 'Add the delivery address.' });
    if (!hasPostcode) return res.status(400).json({ error: 'Add the postcode to the address, like 12 High Street, London E1 6AN.' });
    if (!hasStreet) return res.status(400).json({ error: 'Add the house number and street to the address.' });
    const { cart, error } = await cartFrom(mid, b.items);
    if (error) return res.status(400).json({ error });
    const channel = await channelByMerchantId(mid);
    if (!channel) return res.status(409).json({ error: 'Connect your WhatsApp number first: phone orders are sent to the customer on WhatsApp.' });
    const [own]: any = await pool.query('SELECT display_number FROM merchant_channels');
    if (own.some((r: any) => String(r.display_number || '').replace(/\D/g, '') === phone)) {
      return res.status(400).json({ error: 'That’s a WhatsApp number connected to Yanvio, not a customer’s.' });
    }
    const rules = await getOrderRules(mid);
    const price = priceBasket(cart, rules);
    if (!price.meetsMinimum) {
      return res.status(400).json({ error: `Your minimum order is ${money(rules.min_order)}: add ${money(price.shortfall)} more.` });
    }
    // Counted items: enough left? (Checked again as the order is saved.)
    const counts = await stockOf(mid, cart.map(c => c.product_id));
    const short = cart.filter(c => counts.has(c.product_id) && counts.get(c.product_id)!.left < c.qty);
    if (short.length) return res.status(409).json({ error: notEnough(short, new Map(short.map(c => [c.product_id, counts.get(c.product_id)!.left]))) });

    // The customer: the same one as on WhatsApp, found by their number.
    const name = String(b.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const [found]: any = await pool.query('SELECT id, name FROM customers WHERE merchant_id = ? AND whatsapp_id = ?', [mid, phone]);
    let customerId: number;
    if (found.length) {
      customerId = found[0].id;
      if (name && (!found[0].name || found[0].name === 'Unknown Customer')) {
        await pool.query('UPDATE customers SET name = ? WHERE id = ?', [name, customerId]);
      }
    } else {
      if (!name) return res.status(400).json({ error: 'Add the customer’s name.' });
      const [ins]: any = await pool.query('INSERT INTO customers (merchant_id, whatsapp_id, name) VALUES (?, ?, ?)', [mid, phone, name]);
      customerId = ins.insertId;
      console.log(`👤 New customer for merchant ${mid} (ID: ${customerId}), by phone`);
    }

    const saved = await saveOrder(mid, customerId, phone, cart, rules, { address, pin: null }, 'phone');
    if ('left' in saved) {
      return res.status(409).json({ error: notEnough(cart.filter(c => (saved.left.get(c.product_id) ?? Infinity) < c.qty), saved.left) });
    }
    const order = saved.order;
    const sent = await deliverOrder(mid, order.id, 'new', order.price);
    deps.emit(mid, 'order:new', orderEvent(order, customerId, cart, { address, pin: null }, 'phone'));
    console.log(`📞 ${orderLog('PHONE ORDER', mid, order, cart, address)} · WhatsApp: ${sent.status}`);
    res.json({ success: true, id: order.id, order_no: order.orderNo, total: order.total, wa_status: sent.status, wa_error: sent.error });
  } catch (e: any) {
    console.error('Error placing a phone order:', e.message);
    res.status(500).json({ error: 'The order wasn’t placed. Please try again.' });
  }
});

// Send on WhatsApp, again.
phoneOrdersRouter.post('/:id/send', async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Which order?' });
  try {
    if (!(await phoneOrdersReady())) return res.status(409).json({ error: NOT_READY });
    const [r]: any = await pool.query('SELECT status, source FROM orders WHERE id = ? AND merchant_id = ?', [id, req.merchantId]);
    if (!r.length) return res.status(404).json({ error: 'That order isn’t there.' });
    if (r[0].source !== 'phone') return res.status(409).json({ error: 'Only orders taken by phone are sent from here.' });
    if (r[0].status === 'cancelled') return res.status(409).json({ error: 'That order was cancelled.' });
    const d = await deliverOrder(req.merchantId!, id, 'retry');
    res.json({ success: d.status === 'sent' || d.status === 'template', wa_status: d.status, wa_error: d.error });
  } catch (e: any) {
    console.error('Error sending a phone order:', e.message);
    res.status(500).json({ error: 'It wasn’t sent. Please try again.' });
  }
});

