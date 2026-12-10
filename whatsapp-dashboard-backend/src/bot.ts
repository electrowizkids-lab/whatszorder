// src/bot.ts — the ordering bot
// ─────────────────────────────────────────────────────────────
// Flow: "hi" / "menu" ─▶ swipeable photo cards (🛒 Add · ℹ️ Details)
// ─▶ How many? [1] [2] [5] or a typed number ─▶ basket (Add more ·
// Place order · Cancel) ─▶ delivery address (their last one in a tap,
// or typed with a postcode, then ✅ Deliver here) ─▶ order saved ➜ a
// "💳 Pay £X" button when the shop has Stripe connected ➜ Stripe's
// webhook marks it PAID. The classic list menu is always one tap
// away, and it is what goes out whenever the cards can't be sent.
// Stock (stock.ts): an item the shop counts can't be ordered beyond what
// is left, leaves the menu at 0, and comes off the count when the order
// is placed.
// The new menu (migrate_v16): "hi" gets the menu board, a picture of the
// whole menu, and the cards come a section at a time; customers can also
// type their order. See THE NEW MENU below.
// ─────────────────────────────────────────────────────────────
import pool from './db';
import crypto from 'crypto';
import { Channel, sendText, sendList, sendButtons, ListSection, sendCarousel, sendCtaUrl, sendImage, MediaRef } from './wa';
import { createCheckoutForMerchant } from './stripe';
import { productCardUrl, publicBase } from './cards';
import { welcomeWanted, welcomeSettings, fillWelcome, firstName, callNumberText, DEFAULT_WELCOME, WelcomeSettings } from './welcome';
import { stockOf, takeStock, giveBackStock } from './stock';
import { loadMenu, shopLook, lastOrder, paysByCard, looksLikeFood, DIET, TAG_WORDS, Menu, MenuItem, ShopLook, Tag } from './menu';
import { boardLink, boardSource, BoardInput, BoardRow, BoardSection, BoardMark } from './board';
import { parseOrder, quantityOnly, Line } from './orderText';
import { vatLinesOf } from './receipt';

const GREETING = /^(hi|hii+|hello|hey|namaste|namaskar|menu|order|start|catalog|catalogue)\b/i;
// The welcome (migrate_v18) answers a hello; "menu", "order" and the like
// still open the menu straight away. More ways of saying hello than wake
// a paused bot: "good morning" to a shop owner who is chatting is for him.
const HELLO = /^(hi+|hello|helo|hallo|hey+|heya|hiya|yo|namaste|namaskar|good\s*(morning|afternoon|evening|day))\b/i;
const MENU_WORD = /\b(menu|order|ordering|catalog|catalogue|price\s*list)\b/i;

// Writes to the columns migrate_v11 adds (VAT per product, receipts). On a
// database without them the order goes through all the same, just without
// those details, and the log says why, once.
let v11Warned = false;
async function bestEffortV11(sql: string, params: any[]): Promise<boolean> {
  try {
    await pool.query(sql, params);
    return true;
  } catch (e: any) {
    if (!v11Warned) console.error('⚠️ VAT per product and receipts not saved (has migrate_v11 run?):', e.message);
    v11Warned = true;
    return false;
  }
}

// ── Coexistence: sharing a number with a human ──────────────
// The shop owner keeps answering from the WhatsApp Business app on
// their phone. When they do, Meta echoes it to us and we park the
// bot for that conversation so it doesn't talk over its own merchant.
// Comparison uses MySQL's clock (NOW()), not Node's — the same fix
// that cured the "code expired instantly" OTP bug.
const PAUSE_MINUTES = Number(process.env.BOT_PAUSE_MINUTES || 60);

export async function pauseBot(customerId: number, minutes = PAUSE_MINUTES) {
  await pool.query(
    `INSERT INTO conversation_state (customer_id, state, bot_paused_until)
     VALUES (?, 'IDLE', DATE_ADD(NOW(), INTERVAL ? MINUTE))
     ON DUPLICATE KEY UPDATE bot_paused_until = DATE_ADD(NOW(), INTERVAL ? MINUTE)`,
    [customerId, minutes, minutes]
  );
}

export async function isBotPaused(customerId: number): Promise<boolean> {
  const [rows]: any = await pool.query(
    `SELECT (bot_paused_until IS NOT NULL AND bot_paused_until > NOW()) AS paused
     FROM conversation_state WHERE customer_id = ?`,
    [customerId]
  );
  return rows.length ? Boolean(Number(rows[0].paused)) : false;
}

async function clearPause(customerId: number) {
  await pool.query(
    'UPDATE conversation_state SET bot_paused_until = NULL WHERE customer_id = ?',
    [customerId]
  );
}

export type CartItem = { product_id: number; name: string; unit: string; price: number; qty: number };
type BotState = {
  cart: CartItem[];
  pending: Omit<CartItem, 'qty'> | null;
  // Items picked in the Flow that still need a quantity, asked one by one
  queue?: Omit<CartItem, 'qty'>[];
  // Checkout: the address waiting for the customer's ✅, whether it is
  // their saved one, a location pin sent during checkout, when we asked.
  address?: string | null;
  addrSaved?: boolean;
  pin?: string | null;
  addrAt?: number;
};

export type BotContext = {
  channel: Channel;
  merchantId: number;
  customerId: number;
  customerPhone: string;
  customerName: string;
  message: any; // the raw webhook message object
  logOutbound: (text: string, wamid: string | null) => Promise<void>;
  emit: (event: string, payload: any) => void;
};

// ── state persistence ────────────────────────────────────────
async function getState(customerId: number): Promise<{ state: string; data: BotState }> {
  const [rows]: any = await pool.query(
    'SELECT state, cart_json FROM conversation_state WHERE customer_id = ?', [customerId]
  );
  if (rows.length === 0) return { state: 'IDLE', data: { cart: [], pending: null } };
  let data: BotState = { cart: [], pending: null };
  const raw = rows[0].cart_json;
  if (raw) {
    try { data = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { /* keep default */ }
  }
  data.cart = data.cart || [];
  data.pending = data.pending || null;
  data.queue = data.queue || [];
  return { state: rows[0].state || 'IDLE', data };
}

async function setState(customerId: number, state: string, data: BotState) {
  await pool.query(
    `INSERT INTO conversation_state (customer_id, state, cart_json) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE state = VALUES(state), cart_json = VALUES(cart_json)`,
    [customerId, state, JSON.stringify(data)]
  );
}

// ── pieces of the flow ───────────────────────────────────────
// The printed menu card: one monospace block, grouped by category,
// prices aligned in a column. Sent before the tappable list so the
// customer can scan everything at once.
const CARD_MAX = 20; // keep the message scannable

function menuCard(business: string, groups: { title: string; rows: { name: string; price: number; unit: string }[] }[], total: number, note = '') {
  const lines: string[] = [];
  let shown = 0;
  for (const g of groups) {
    if (shown >= CARD_MAX) break;
    if (lines.length) lines.push('');
    lines.push(g.title.toUpperCase());
    for (const r of g.rows) {
      if (shown >= CARD_MAX) break;
      const amt = money(r.price);
      const label = ' ' + (r.name.length > 20 ? r.name.slice(0, 19) + '.' : r.name);
      lines.push(label + ' '.repeat(Math.max(1, W - label.length - amt.length)) + amt);
      shown++;
    }
  }
  const more = total > shown ? `\n\n_...and ${total - shown} more_` : '';
  return `\ud83d\udecd\ufe0f *${business}*\n_Our price list_\n\n` +
         '```' + lines.join('\n') + '```' + more +
         (note ? `\n\n${note}` : '') +
         `\n\nTap *View products* below to order \ud83d\udc47`;
}

async function sendCatalog(ctx: BotContext, page = 1, withCard = true) {
  const [rows]: any = await pool.query(
    `SELECT id, parent_id, name, unit, price FROM products
     WHERE merchant_id = ? AND active = 1
     ORDER BY sort_order, id`,
    [ctx.merchantId]
  );
  if (rows.length === 0) {
    const msg = 'Our catalog is being set up. Please check back soon!';
    const wamid = await sendText(ctx.channel, ctx.customerPhone, msg);
    await ctx.logOutbound(msg, wamid);
    return;
  }

  // Groups become WhatsApp sections: parent name = section header,
  // its sub-products = the tappable rows. Standalone items gather
  // under a plain "Menu" section. Order mirrors the dashboard.
  const tops = rows.filter((r: any) => !r.parent_id);
  const kidsBy: Record<number, any[]> = {};
  for (const r of rows) if (r.parent_id) (kidsBy[r.parent_id] ||= []).push(r);
  // Sold-out items stay off the menu until the shop restocks them. A
  // product whose options have all sold out goes with them.
  const stock = await stockOf(ctx.merchantId);
  const soldOut = (id: number) => stock.get(id)?.left === 0;

  const entries: { section: string; row: { id: string; title: string; description: string } }[] = [];
  for (const t of tops) {
    const kids = kidsBy[t.id] || [];
    if (kids.length) {
      for (const k of kids) {
        if (soldOut(k.id)) continue;
        entries.push({
          section: t.name,
          row: { id: `prod_${k.id}`, title: k.name, description: priceLine(k.price, k.unit) },
        });
      }
    } else if (!soldOut(t.id)) {
      entries.push({
        section: '\ud83d\uded2 Menu',
        row: { id: `prod_${t.id}`, title: t.name, description: priceLine(t.price, t.unit) },
      });
    }
  }

  if (entries.length === 0) {
    const wamid = await sendText(ctx.channel, ctx.customerPhone, ALL_SOLD_OUT);
    await ctx.logOutbound(ALL_SOLD_OUT, wamid);
    return;
  }

  const PER_PAGE = 9; // 10-row WhatsApp limit, minus one nav row
  const totalPages = Math.max(1, Math.ceil(entries.length / PER_PAGE));
  const p = Math.min(Math.max(1, page), totalPages);
  const slice = entries.slice((p - 1) * PER_PAGE, p * PER_PAGE);

  // Rebuild sections from the page's consecutive groups
  const sections: ListSection[] = [];
  for (const e of slice) {
    const last = sections[sections.length - 1];
    if (!last || last.title !== e.section) sections.push({ title: e.section, rows: [] });
    sections[sections.length - 1].rows.push(e.row);
  }
  if (p < totalPages) {
    sections[sections.length - 1].rows.push({
      id: `page_${p + 1}`, title: '➡️ More items', description: `Page ${p + 1} of ${totalPages}`,
    });
  }

  // Merchant's own name fronts the menu
  const [mrows]: any = await pool.query('SELECT business_name FROM merchants WHERE id = ?', [ctx.merchantId]);
  const business = (mrows[0]?.business_name || 'Our shop').slice(0, 40);

  // Page 1 gets the scannable price-list card first, except when the
  // customer asked for the list from under the cards.
  if (p === 1 && withCard) {
    const groups: { title: string; rows: { name: string; price: number; unit: string }[] }[] = [];
    for (const e of entries) {
      if (e.row.id.startsWith('page_')) continue;
      const last = groups[groups.length - 1];
      if (!last || last.title !== e.section) groups.push({ title: e.section, rows: [] });
      const src = rows.find((r: any) => `prod_${r.id}` === e.row.id);
      if (src) groups[groups.length - 1].rows.push({ name: src.name, price: Number(src.price), unit: src.unit });
    }
    try {
      const note = rulesNote(await getOrderRules(ctx.merchantId));
      const cardText = menuCard(business, groups, entries.length, note);
      const cardWamid = await sendText(ctx.channel, ctx.customerPhone, cardText);
      await ctx.logOutbound('[Price list sent]', cardWamid);
    } catch (e: any) {
      console.error('\u274c Menu card failed:', e.message);
    }
  }

  const wamid = await sendList(ctx.channel, ctx.customerPhone, {
    header: totalPages > 1 ? `${business} (${p}/${totalPages})` : business,
    body: 'Choose what you need and we\u2019ll ask how many.',
    buttonLabel: 'View products',
    footer: 'Tap an item to add it',
    sections,
  });
  await ctx.logOutbound(`[Sent product catalog${totalPages > 1 ? ` p${p}/${totalPages}` : ''}]`, wamid);
}

// ── THE MENU: swipeable photo cards ─────────────────────────
// The menu is a row of product cards the customer swipes through: a
// photo, the name and price, and two buttons, 🛒 Add and ℹ️ Details.
// WhatsApp allows 10 cards per message, so bigger catalogues are split
// into even pages (a carousel needs at least two cards, so a page is
// never left with one). Products without a photo get a card drawn by
// cards.ts. If the cards can't be sent for any reason, the classic
// list above goes out instead, so a customer always gets a menu.
// MENU_CARDS=off on the server switches everyone back to the list.
const CARDS_PER_PAGE = 10;
const QTY_CHOICES = [1, 2, 5];

// about: a line about the dish and its marks, shown under ℹ️ Details (new menu)
type Sellable = { id: number; name: string; price: number; unit: string; photo: string | null; about?: string };

const ALL_SOLD_OUT = 'Sorry, everything is sold out right now. Please check back soon!';

// Everything a customer can order, in the dashboard's order: products
// with options become one card per option ("Palm Plate — 10″"). Sold-out
// items are left out; soldOut says how many, so an empty menu can say why.
async function loadSellables(merchantId: number): Promise<{ items: Sellable[]; soldOut: number }> {
  const [rows]: any = await pool.query(
    `SELECT id, parent_id, name, unit, price, image_url FROM products
     WHERE merchant_id = ? AND active = 1
     ORDER BY sort_order, id`,
    [merchantId]
  );
  const kidsBy: Record<number, any[]> = {};
  for (const r of rows) if (r.parent_id) (kidsBy[r.parent_id] ||= []).push(r);
  const stock = await stockOf(merchantId);
  let soldOut = 0;
  const gone = (id: number) => (stock.get(id)?.left === 0 ? (soldOut++, true) : false);
  const out: Sellable[] = [];
  for (const t of rows.filter((r: any) => !r.parent_id)) {
    const kids = kidsBy[t.id] || [];
    if (kids.length) {
      for (const k of kids) {
        if (!gone(k.id)) out.push({ id: k.id, name: `${t.name} — ${k.name}`, price: Number(k.price), unit: k.unit, photo: k.image_url || t.image_url || null });
      }
    } else if (!gone(t.id)) {
      out.push({ id: t.id, name: t.name, price: Number(t.price), unit: t.unit, photo: t.image_url || null });
    }
  }
  return { items: out, soldOut };
}

async function findItem(merchantId: number, productId: number): Promise<Sellable | null> {
  if (!Number.isFinite(productId)) return null;
  const [rows]: any = await pool.query(
    `SELECT p.id, p.name, p.unit, p.price, p.image_url,
            par.name AS parent_name, par.image_url AS parent_image
     FROM products p
     LEFT JOIN products par ON par.id = p.parent_id
     WHERE p.id = ? AND p.merchant_id = ? AND p.active = 1`,
    [productId, merchantId]
  );
  if (!rows.length) return null;
  const p = rows[0];
  return {
    id: p.id,
    name: p.parent_name ? `${p.parent_name} — ${p.name}` : p.name,
    price: Number(p.price),
    unit: p.unit,
    photo: p.image_url || p.parent_image || null,
  };
}

async function shopName(merchantId: number): Promise<string> {
  const [rows]: any = await pool.query('SELECT business_name FROM merchants WHERE id = ?', [merchantId]);
  return (rows[0]?.business_name || 'Our shop').slice(0, 40);
}

// The shop's name and logo. The logo comes from a query of its own, so
// the menu keeps working on a database without migrate_v12 (then
// there's simply no logo).
let logoWarned = false;
async function shopInfo(merchantId: number): Promise<{ name: string; logo: string | null }> {
  const name = await shopName(merchantId);
  try {
    const [rows]: any = await pool.query('SELECT logo_url FROM merchants WHERE id = ?', [merchantId]);
    return { name, logo: rows[0]?.logo_url || null };
  } catch (e: any) {
    if (!logoWarned) console.error('⚠️ Shop logos unavailable (has migrate_v12 run?):', e.message);
    logoWarned = true;
    return { name, logo: null };
  }
}

// "£12.00 · pack of 50", or just the price when there's no unit.
function priceLine(price: number, unit: string | null | undefined) {
  const u = String(unit || '').trim();
  return u ? `${money(price)} · ${clip(u, 30)}` : money(price);
}

// Cloudinary photos come back as matching squares, as JPEG, and small:
// WhatsApp refuses WebP/HEIC and anything over 5 MB, and cards look
// best when every picture has the same shape. Padding (not cropping)
// means a wide product photo is never cut off.
function cardPhoto(url: string): string {
  const m = url.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/);
  if (!m) return url;
  const rest = m[2].replace(/\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?)$/i, '.jpg');
  return `${m[1]}c_pad,b_white,ar_1:1,w_800,f_jpg,q_auto/${rest}`;
}

// The shop's logo as the banner at the top of the menu: the whole logo,
// never cropped, on a wide white strip, as a JPEG WhatsApp accepts.
// null when the logo isn't a Cloudinary upload (then there's no banner).
function bannerPhoto(url: string): string | null {
  const m = url.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/);
  if (!m) return null;
  const rest = m[2].replace(/\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?|svg)$/i, '.jpg');
  return `${m[1]}c_fit,w_1000,h_380/c_pad,b_white,w_1200,h_480,f_jpg,q_auto/${rest}`;
}

// The picture for a product: its photo, or a card drawn by cards.ts
// (with the shop's logo in the corner, when it has one).
// Throws when neither is possible, which sends the caller to its plan B.
function cardImage(item: Sellable, shop: string, logo: string | null = null): MediaRef {
  if (item.photo) return { link: cardPhoto(item.photo) };
  return { link: productCardUrl({ shop, name: item.name, price: money(item.price), unit: item.unit, ...(logo ? { logo } : {}) }) };
}

// ── When WhatsApp can't deliver a rich message ──────────────
// Cards and pictures are accepted at once and downloaded by WhatsApp a
// moment later. If a picture can't be fetched, or the customer's app
// can't show the message, a "failed" status arrives on the webhook
// instead, and server.ts hands it to sendFallbackFor. Each such message
// keeps a plain alternative here for 15 minutes.
const FALLBACK_MS = 15 * 60 * 1000;
const fallbacks = new Map<string, { at: number; what: string; run: () => Promise<void> }>();

export function keepFallback(wamid: string | null, what: string, run: () => Promise<void>) {
  if (!wamid) return;
  const now = Date.now();
  for (const [id, f] of fallbacks) {
    if (now - f.at <= FALLBACK_MS) break;
    fallbacks.delete(id);
  }
  fallbacks.set(wamid, { at: now, what, run });
}

export async function sendFallbackFor(wamid: string, reason: string): Promise<boolean> {
  const f = fallbacks.get(wamid);
  if (!f) return false;
  fallbacks.delete(wamid);
  console.log(`↩️ ${f.what} didn't arrive (${reason}). Sending the plain version instead`);
  try {
    await f.run();
  } catch (e: any) {
    console.error('❌ The plain version failed too:', e.message);
  }
  return true;
}

// Same product added twice becomes one line with a bigger quantity.
function addToCart(data: BotState, item: Omit<CartItem, 'qty'>, qty: number) {
  const line = data.cart.find(c => c.product_id === item.product_id && c.price === item.price);
  if (line) line.qty = Math.min(9999, line.qty + qty);
  else data.cart.push({ ...item, qty: Math.min(9999, qty) });
}

async function itemGone(ctx: BotContext) {
  const msg = 'That item is no longer available. Reply *menu* to see what we have now.';
  const wamid = await sendText(ctx.channel, ctx.customerPhone, msg);
  await ctx.logOutbound(msg, wamid);
}

// ── stock: never more than the shop has left ────────────────
// How many more of a counted item this customer can add: what's left,
// less what's already in their basket. null = the shop doesn't count it.
type Room = { room: number; left: number; warnAt: number; inBasket: number };
async function roomFor(merchantId: number, data: BotState, productId: number): Promise<Room | null> {
  const s = (await stockOf(merchantId, [productId])).get(productId);
  if (!s) return null;
  const inBasket = data.cart.filter(c => c.product_id === productId).reduce((n, c) => n + c.qty, 0);
  return { room: Math.max(0, s.left - inBasket), left: s.left, warnAt: s.warnAt, inBasket };
}

// The quantity buttons for an item with only `room` left: 1 / 2 / 5,
// without those over it, and ending on room itself (3 left: 1 / 2 / 3).
function qtyChoices(room: number | null) {
  if (room === null) return QTY_CHOICES;
  const c = QTY_CHOICES.filter(n => n <= room);
  if (room < QTY_CHOICES[QTY_CHOICES.length - 1] && !c.includes(room)) c.push(room);
  return c;
}

// Nothing more of a counted item can go in: it has sold out, or the
// basket already holds all that's left. Then the next queued item, the
// basket, or the way back to the menu.
async function cantAdd(ctx: BotContext, data: BotState, name: string, room: Room) {
  const msg = room.inBasket > 0
    ? `*${clip(name, 60)}*: all ${room.left} we have left are already in your basket.`
    : `Sorry, *${clip(name, 60)}* has just sold out.`;
  data.pending = null;
  if ((data.queue || []).length > 0) {
    const wamid = await sendText(ctx.channel, ctx.customerPhone, msg);
    await ctx.logOutbound(msg, wamid);
    await askNextQuantity(ctx, data);
    return;
  }
  if (data.cart.length > 0) {
    await setState(ctx.customerId, 'CART', data);
    await sendCartReview(ctx, data, undefined, msg);
    return;
  }
  await setState(ctx.customerId, 'IDLE', data);
  const text = `${msg} Reply *menu* to see what we have now.`;
  const wamid = await sendText(ctx.channel, ctx.customerPhone, text);
  await ctx.logOutbound(text, wamid);
}

// Adds to the basket, never more than is left of a counted item (the
// customer is told when their number was cut down); then the next queued
// item's quantity, or the basket.
async function addCounted(ctx: BotContext, data: BotState, item: Omit<CartItem, 'qty'>, qty: number) {
  const room = await roomFor(ctx.merchantId, data, item.product_id);
  let note = '';
  if (room && qty > room.room) {
    if (room.room <= 0) {
      await cantAdd(ctx, data, item.name, room);
      return;
    }
    note = `*${clip(item.name, 60)}*: only ${room.left} left, so I’ve added ${room.room}.` +
      (room.inBasket > 0 ? ` All ${room.left} are in your basket now.` : '');
    qty = room.room;
  }
  addToCart(data, item, qty);
  data.pending = null;
  if ((data.queue || []).length > 0) {
    if (note) await ctx.logOutbound(note, await sendText(ctx.channel, ctx.customerPhone, note));
    await askNextQuantity(ctx, data);
    return;
  }
  await setState(ctx.customerId, 'CART', data);
  await sendCartReview(ctx, data, undefined, note);
}

// What's left of each counted item in the basket, when a line wants more
// than that (bought by someone else since it went in); null when it all fits.
async function shortages(merchantId: number, cart: CartItem[]): Promise<Map<number, number> | null> {
  const need = new Map<number, number>();
  for (const c of cart) need.set(c.product_id, (need.get(c.product_id) || 0) + c.qty);
  const left = new Map<number, number>([...(await stockOf(merchantId, [...need.keys()]))].map(([id, s]) => [id, s.left]));
  return [...left].some(([id, n]) => (need.get(id) || 0) > n) ? left : null;
}

// The basket comes down to what's left, the customer is told what changed,
// and sees the basket again (or, when nothing is left in it, the way back
// to the menu).
async function fitBasket(ctx: BotContext, data: BotState, left: Map<number, number>, rules?: OrderRules) {
  const room = new Map(left);
  const kept: CartItem[] = [];
  const said: string[] = [];
  for (const c of data.cart) {
    if (!room.has(c.product_id)) { kept.push(c); continue; }
    const r = room.get(c.product_id)!;
    if (r <= 0) { said.push(`• *${clip(c.name, 60)}* has sold out`); continue; }
    if (c.qty > r) {
      said.push(`• *${clip(c.name, 60)}*: only ${r} left, so your basket now has ${r}`);
      kept.push({ ...c, qty: r });
      room.set(c.product_id, 0);
      continue;
    }
    kept.push(c);
    room.set(c.product_id, r - c.qty);
  }
  data.cart = kept;
  data.pending = null;
  const note = 'Sorry, your basket has changed:\n' +
    said.slice(0, 6).join('\n') + (said.length > 6 ? `\n• …and ${said.length - 6} more` : '');
  console.log(`📦 [merchant ${ctx.merchantId}] basket of customer ${ctx.customerId} cut to what's left (${said.length} line${said.length === 1 ? '' : 's'})`);
  if (!data.cart.length) {
    await setState(ctx.customerId, 'IDLE', { cart: [], pending: null, queue: [] });
    const text = `${note}\n\nReply *menu* to see what we have now.`;
    await ctx.logOutbound(text, await sendText(ctx.channel, ctx.customerPhone, text));
    return;
  }
  await setState(ctx.customerId, 'CART', data);
  await sendCartReview(ctx, data, rules, note);
}

// The product prompt: name, price and quantity buttons 1 / 2 / 5. With
// withPhoto (ℹ️ Details, list picks) the product's picture sits on top.
// The number buttons carry the product id, so tapping an old prompt
// later still adds the right product. A counted item offers only what's
// left, and says so when it's down to the shop's warning level.
async function askQuantity(ctx: BotContext, data: BotState, item: Sellable, withPhoto: boolean, extra = '') {
  const room = await roomFor(ctx.merchantId, data, item.id);
  if (room && room.room <= 0) {
    await cantAdd(ctx, data, item.name, room);
    return;
  }
  data.pending = { product_id: item.id, name: item.name, unit: item.unit, price: item.price };
  await setState(ctx.customerId, 'QTY_WAIT', data);
  const few = room && room.room <= room.warnAt ? `\n_Only ${room.room} left_` : '';
  const body =
    `*${item.name}*\n${priceLine(item.price, item.unit)}${item.about ? `\n${clip(item.about, 400)}` : ''}${few}\n\n` +
    `How many would you like? Tap a number, or type one.` +
    (extra ? `\n\n${extra}` : '');
  const buttons = qtyChoices(room ? room.room : null).map(n => ({ id: `qty:${item.id}:${n}`, title: String(n) }));
  const plain = () => sendButtons(ctx.channel, ctx.customerPhone, body, buttons);
  const label = `[How many?] ${item.name} · ${money(item.price)}`;

  let wamid: string | null = null;
  let sent = false;
  if (withPhoto) {
    try {
      const shop = item.photo ? null : await shopInfo(ctx.merchantId);
      const header = cardImage(item, shop?.name || '', shop?.logo || null);
      wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, buttons, { header });
      sent = true;
      keepFallback(wamid, `[merchant ${ctx.merchantId}] The photo for ${item.name}`, async () => {
        await ctx.logOutbound(label, await plain());
      });
    } catch (e: any) {
      console.error('❌ Product photo failed, asking without it:', e.message);
    }
  }
  if (!sent) wamid = await plain();
  await ctx.logOutbound(label, wamid);
}

// The shop's logo at the top of the menu, with its name underneath, in
// place of the 🛍️. Only when a customer asks for the menu (not on every
// page or "Add more"), and only for a shop that has uploaded a logo.
// true when it went out.
async function sendBanner(ctx: BotContext, shop: { name: string; logo: string | null }): Promise<boolean> {
  const link = shop.logo ? bannerPhoto(shop.logo) : null;
  if (!link) return false;
  try {
    const wamid = await sendImage(ctx.channel, ctx.customerPhone, { link, caption: `*${shop.name}*` });
    await ctx.logOutbound(`[Logo] ${shop.name}`, wamid);
    // A moment for WhatsApp to fetch it, so it lands above the menu.
    await new Promise(r => setTimeout(r, 900));
    return true;
  } catch (e: any) {
    console.error('❌ Logo banner failed, sending the menu without it:', e.message);
    return false;
  }
}

// The menu: the board (new menu), or the cards as before.
async function sendMenu(ctx: BotContext, data: BotState, page = 1, banner = false) {
  if (newMenuWanted()) {
    const known = await menuFor(ctx.merchantId);
    if (known.menu.v16) { await sendBoard(ctx, data, known); return; }
  }
  await sendCardsMenu(ctx, data, page, banner);
}

// "Add more": the sections (new menu), or the cards as before.
async function sendMoreMenu(ctx: BotContext, data: BotState) {
  if (newMenuWanted()) {
    const known = await menuFor(ctx.merchantId);
    if (known.menu.v16) { await sendSections(ctx, data, 1, '', known); return; }
  }
  await sendCardsMenu(ctx, data);
}

async function sendCardsMenu(ctx: BotContext, data: BotState, page = 1, banner = false) {
  if (process.env.MENU_CARDS === 'off') {
    if (banner) await sendBanner(ctx, await shopInfo(ctx.merchantId));
    await sendCatalog(ctx);
    return;
  }
  const { items, soldOut } = await loadSellables(ctx.merchantId);
  if (items.length === 0) {
    const msg = soldOut ? ALL_SOLD_OUT : 'Our catalog is being set up. Please check back soon!';
    const wamid = await sendText(ctx.channel, ctx.customerPhone, msg);
    await ctx.logOutbound(msg, wamid);
    return;
  }
  const info = await shopInfo(ctx.merchantId);
  const shop = info.name;
  const withLogo = banner ? await sendBanner(ctx, info) : false;
  const note = rulesNote(await getOrderRules(ctx.merchantId));

  // A one-product shop needs no swiping: show it straight away.
  if (items.length === 1) {
    await askQuantity(ctx, data, items[0], true, note);
    return;
  }

  const pages = Math.ceil(items.length / CARDS_PER_PAGE);
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const base = Math.floor(items.length / pages);
  const extra = items.length % pages;
  const start = (p - 1) * base + Math.min(p - 1, extra);
  const slice = items.slice(start, start + base + (p <= extra ? 1 : 0));

  try {
    const cards = slice.map(it => ({
      image: cardImage(it, shop, info.logo),
      text: `*${clip(it.name, 100)}*\n${priceLine(it.price, it.unit)}`,
      buttons: [
        { id: `add:${it.id}`, title: '🛒 Add' },
        { id: `info:${it.id}`, title: 'ℹ️ Details' },
      ],
    }));
    const body = [
      // The logo banner above already says who this is. A shop with a logo
      // never gets the 🛍️: later pages and "Add more" just give the name.
      withLogo ? '' : info.logo ? `*${shop}*` : `🛍️ *${shop}*`,
      pages > 1 ? `Swipe 👉 to browse (page ${p} of ${pages}), then tap *🛒 Add*.` : 'Swipe 👉 to browse, then tap *🛒 Add*.',
      note,
    ].filter(Boolean).join('\n');
    const wamid = await sendCarousel(ctx.channel, ctx.customerPhone, body, cards);
    await ctx.logOutbound(`[Menu cards${pages > 1 ? ` ${p}/${pages}` : ''}] ${slice.map(s => s.name).join(', ')}`, wamid);
    const photos = slice.filter(s => s.photo).length;
    console.log(`🃏 [merchant ${ctx.merchantId}] menu cards${pages > 1 ? ` page ${p}/${pages}` : ''} sent: ${photos} photo${photos === 1 ? '' : 's'}, ${slice.length - photos} drawn`);
    keepFallback(wamid, `[merchant ${ctx.merchantId}] Menu cards for ${ctx.customerPhone}`, () => sendCatalog(ctx));
  } catch (e: any) {
    console.error('❌ Menu cards failed, sending the list instead:', e.message);
    await sendCatalog(ctx);
    return;
  }

  // A moment's pause so the cards, which WhatsApp has to fetch pictures
  // for, land before the little message under them.
  await new Promise(r => setTimeout(r, 1200));
  try {
    await sendMenuOptions(ctx, data, p, pages, start, slice.length, items.length);
  } catch (e: any) {
    console.error('❌ Menu options failed:', e.message);
  }
}

// The small message under the cards: next page, basket, and the same
// menu as a list (for anyone whose WhatsApp doesn't show the cards).
async function sendMenuOptions(ctx: BotContext, data: BotState, p: number, pages: number, start: number, count: number, total: number) {
  const inBasket = data.cart.reduce((s, c) => s + c.qty, 0);
  const buttons: { id: string; title: string }[] = [];
  if (p < pages) buttons.push({ id: `menu:${p + 1}`, title: '▶ More products' });
  if (inBasket > 0) buttons.push({ id: 'menu:basket', title: `🧺 Basket (${inBasket})` });
  buttons.push({ id: 'menu:list', title: '📋 Full list' });
  const lines: string[] = [];
  if (pages > 1) lines.push(`The cards show products ${start + 1}–${start + count} of ${total}.`);
  if (inBasket > 0) lines.push(`🧺 ${inBasket} item${inBasket > 1 ? 's' : ''} in your basket · ${money(cartTotal(data.cart))}`);
  lines.push('Prefer to choose from a list? Tap *📋 Full list*.');
  const wamid = await sendButtons(ctx.channel, ctx.customerPhone, lines.join('\n'), buttons);
  await ctx.logOutbound(`[Menu options] ${buttons.map(b => b.title).join(' · ')}`, wamid);
}

// ── THE NEW MENU: the board, sections, typed orders (migrate_v16) ──
// "Hi" gets the menu board (board.ts): one picture of the whole menu,
// with [🛍️ Start order] [🔁 Order again] [⭐ Popular] under it.
//   Start order  → the sections, as a list (a shop with one section goes
//                  straight to its cards) → that section's cards, drawn
//                  as before, now with the dish's marks and a line about
//                  it: 🛒 Add · ℹ️ Details.
//   Order again  → the customer's last order, back in the basket.
//   Popular      → the best sellers' cards.
// Customers can also just type: "2 samosa, 1 mango lassi" goes into the
// basket, "biryani" shows the biryanis, "desserts" that section
// (orderText.ts). From the basket on, nothing has changed.
// Before migrate_v16, or with MENU_BOARD=off, the menu is as it was.
const newMenuWanted = () => process.env.MENU_BOARD !== 'off' && process.env.MENU_CARDS !== 'off';

async function menuFor(merchantId: number): Promise<{ look: ShopLook; menu: Menu }> {
  const look = await shopLook(merchantId);
  return { look, menu: await loadMenu(merchantId, look.ownNumbers) };
}

const MARK_TEXT: Record<string, string> = { v: '(V)', vg: '(VG)', gf: '(GF)', halal: 'Halal', spicy: '🌶️' };
const marksText = (tags: Tag[]) => DIET.filter(t => tags.includes(t)).map(t => MARK_TEXT[t]).join(' ');
const marksWords = (tags: Tag[]) => DIET.filter(t => tags.includes(t)).map(t => (t === 'spicy' ? 'Spicy 🌶️' : TAG_WORDS[t])).join(' · ');
const badgeText = (it: MenuItem) =>
  it.low && it.left !== null ? `Only ${it.left} left` : it.popular ? '⭐ Popular' : it.tags.includes('new') ? '🆕 New' : '';
const ALLERGY_LINE = '_Food allergy or intolerance? Please message us before you order._';

// The dish, for askQuantity: with its description and marks in words.
function sellable(it: MenuItem, _food = false): Sellable {
  const about = [it.description, [marksWords(it.tags), it.popular ? '⭐ Popular' : it.tags.includes('new') ? '🆕 New' : ''].filter(Boolean).join(' · ')]
    .filter(Boolean).join('\n');
  return { id: it.id, name: it.name, price: it.price, unit: it.unit, photo: it.photo, about };
}

// A card's text: name; price, marks and badge; a line about it (≤ 160).
function itemCardText(it: MenuItem): string {
  let t = `*${clip(it.name, 60)}*\n${[priceLine(it.price, it.unit), marksText(it.tags), badgeText(it)].filter(Boolean).join(' · ')}`;
  if (it.description) {
    const room = 160 - t.length - 1;
    if (room >= 12) t += `\n${clip(it.description, room)}`;
  }
  return t.length > 160 ? t.slice(0, 159) + '…' : t;
}

// "2 samosa, 1 mango lassi", from the shop's own dishes (popular first)
function exampleText(menu: Menu): string {
  const short = (it: MenuItem) => {
    const s = it.name.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    const w = s.split(' ');
    return clip(w.length > 3 ? w.slice(0, 3).join(' ') : s, 28);
  };
  const pool = [...menu.popular, ...menu.available.filter(i => !i.option), ...menu.available];
  const picked: MenuItem[] = [];
  for (const it of pool) {
    if (picked.length >= 2) break;
    if (!picked.some(p => p.id === it.id || short(p) === short(it))) picked.push(it);
  }
  if (!picked.length) return '';
  return picked.map((it, i) => `${i ? 1 : 2} ${short(it)}`).join(', ');
}

// ── the board itself ──
const poundsShort = (n: number) => (Number.isInteger(Math.round(n * 100) / 100) ? `£${Math.round(n)}` : money(n));
function boardNote(r: OrderRules): string {
  const bits: string[] = [];
  if (r.min_order > 0) bits.push(`Min order ${poundsShort(r.min_order)}`);
  if (r.delivery_fee > 0) bits.push(`Delivery ${poundsShort(r.delivery_fee)}${r.free_over ? `, free over ${poundsShort(r.free_over)}` : ''}`);
  if (vatOnTop(r)) bits.push('Prices exclude VAT');
  return bits.join(' · ');
}

function boardSections(menu: Menu): BoardSection[] {
  const dietOf = (tags: Tag[]) => DIET.filter(t => tags.includes(t)) as BoardMark[];
  return menu.sections.map(s => {
    const groups = new Map<number, MenuItem[]>();
    for (const it of s.items) {
      if (!groups.has(it.topId)) groups.set(it.topId, []);
      groups.get(it.topId)!.push(it);
    }
    const rows: BoardRow[] = [];
    for (const its of groups.values()) {
      const first = its[0];
      if (its.length === 1 && !first.option) {
        rows.push({
          name: first.name, price: money(first.price), marks: dietOf(first.tags),
          badge: first.soldOut ? 'out' : first.low ? 'low' : first.popular ? 'popular' : first.tags.includes('new') ? 'new' : null,
          ...(first.low && first.left !== null ? { left: first.left } : {}),
          desc: first.description, options: '',
        });
        continue;
      }
      // a product with options: one line, its options underneath
      const live = its.filter(i => !i.soldOut);
      const prices = live.map(i => i.price);
      const lo = Math.min(...prices), hi = Math.max(...prices);
      rows.push({
        name: first.product,
        price: live.length ? (lo === hi ? money(lo) : `from ${money(lo)}`) : '',
        marks: dietOf(first.tags).filter(m => its.every(i => i.tags.includes(m))),
        badge: !live.length ? 'out' : live.some(i => i.popular) ? 'popular' : its.some(i => i.tags.includes('new')) ? 'new' : null,
        desc: first.description,
        options: live.map(i => (lo === hi ? i.option : `${i.option} ${money(i.price)}`)).join(' · '),
      });
    }
    return { title: menu.named ? s.name : '', rows };
  });
}

function buildBoard(menu: Menu, look: ShopLook, rules: OrderRules, food: boolean, byCard: boolean): BoardInput {
  const one = menu.sections.length <= 1;
  return {
    shop: look.name,
    logo: look.logo,
    colour: look.colour,
    heading: food ? 'Our menu' : 'Our products',
    sections: boardSections(menu),
    note: boardNote(rules),
    example: exampleText(menu),
    allergy: food,
    steps: ['Tap Start order', one ? 'Swipe the cards' : 'Choose a section', one ? 'Tap Add on what you like' : 'Add what you like',
            byCard ? 'Pay securely by card' : 'Confirm your order'],
  };
}

// The board as it is right now (the dashboard's preview, and a board
// link this server no longer remembers). null for a shop without products.
export async function boardInputFor(merchantId: number): Promise<BoardInput | null> {
  const { look, menu } = await menuFor(merchantId);
  if (!menu.items.length) return null;
  const rules = await getOrderRules(merchantId);
  return buildBoard(menu, look, rules, look.food ?? looksLikeFood(menu), await paysByCard(merchantId));
}
boardSource(boardInputFor);

// What the board message says and offers, for the dashboard's preview too.
export async function boardMessage(merchantId: number, customerId: number | null, known?: { look: ShopLook; menu: Menu }) {
  const { look, menu } = known || await menuFor(merchantId);
  const rules = await getOrderRules(merchantId);
  const food = look.food ?? looksLikeFood(menu);
  const last = customerId ? await lastOrder(merchantId, customerId, menu) : null;
  const buttons: { id: string; title: string }[] = [{ id: 'menu:start', title: '🛍️ Start order' }];
  if (last && last.lines.length) buttons.push({ id: 'menu:again', title: '🔁 Order again' });
  if (menu.popular.length) buttons.push({ id: 'menu:popular', title: '⭐ Popular' });
  if (buttons.length < 3) buttons.push({ id: 'menu:list', title: '📋 Full list' });
  const ex = exampleText(menu);
  const intro = `Tap *Start order* to choose, or just type what you’d like${ex ? `, e.g. _${ex}_` : ''}.`;
  const note = rulesNote(rules);
  const body = (picture: boolean) => {
    const live = menu.named ? menu.sections.filter(s => s.items.some(i => !i.soldOut)).map(s => s.name) : [];
    return [
      `*${look.name}*`,
      !picture && live.length ? clip(`${food ? 'Our menu' : 'Our range'}: ${live.join(' · ')}`, 400) : '',
      intro,
      note ? `\n${note}` : '',
    ].filter(Boolean).join('\n');
  };
  return {
    look, menu, rules, food, buttons, body,
    footer: food ? 'Allergies? Please ask us before you order.' : '',
    input: buildBoard(menu, look, rules, food, await paysByCard(merchantId)),
  };
}

const nothingToOrder = async (ctx: BotContext, menu: Menu) => {
  const msg = menu.soldOut ? ALL_SOLD_OUT : 'Our catalog is being set up. Please check back soon!';
  await ctx.logOutbound(msg, await sendText(ctx.channel, ctx.customerPhone, msg));
};

// "Hi": the board, and its buttons. Without the picture when it can't be
// drawn here, or when WhatsApp can't fetch it (then the same message
// goes again in words, with the sections listed).
async function sendBoard(ctx: BotContext, data: BotState, known?: { look: ShopLook; menu: Menu }) {
  const m = await boardMessage(ctx.merchantId, ctx.customerId, known);
  if (!m.menu.available.length) { await nothingToOrder(ctx, m.menu); return; }
  const footer = m.footer ? { footer: m.footer } : {};
  const plain = () => sendButtons(ctx.channel, ctx.customerPhone, m.body(false), m.buttons, { header: `🛍️ ${m.look.name}`, ...footer });
  const label = `[Menu board] ${m.buttons.map(b => b.title).join(' · ')}`;
  let wamid: string | null = null;
  try {
    const link = boardLink(ctx.merchantId, m.input);
    wamid = await sendButtons(ctx.channel, ctx.customerPhone, m.body(true), m.buttons, { header: { link }, ...footer });
    keepFallback(wamid, `[merchant ${ctx.merchantId}] The menu board for ${ctx.customerPhone}`, async () => {
      await ctx.logOutbound(`${label} (without the picture)`, await plain());
    });
    const counted = m.input.sections.reduce((n, s) => n + s.rows.length, 0);
    console.log(`🪧 [merchant ${ctx.merchantId}] menu board sent: ${m.input.sections.length} section${m.input.sections.length === 1 ? '' : 's'}, ${counted} line${counted === 1 ? '' : 's'}`);
  } catch (e: any) {
    console.error('❌ Menu board failed, sending it without the picture:', e.message);
    wamid = await plain();
  }
  await ctx.logOutbound(label, wamid);
}

const basketLine = (data: BotState) => {
  const n = data.cart.reduce((s, c) => s + c.qty, 0);
  return n ? `🧺 ${n} item${n > 1 ? 's' : ''} in your basket · ${money(cartTotal(data.cart))}` : '';
};

// Start order: the sections as a list, with "⭐ Popular" first. A shop
// with one section goes straight to its cards.
async function sendSections(ctx: BotContext, data: BotState, page = 1, note = '', known?: { look: ShopLook; menu: Menu }) {
  const { look, menu } = known || await menuFor(ctx.merchantId);
  const live = menu.sections.filter(s => s.items.some(i => !i.soldOut));
  if (!live.length) { await nothingToOrder(ctx, menu); return; }
  if (live.length === 1) { await sendSectionCards(ctx, data, live[0].name, 1, { look, menu }, note); return; }
  const rows: { id: string; title: string; description?: string }[] = [];
  const popular = page === 1 && menu.popular.length > 0;
  if (popular) rows.push({ id: 'popular', title: '⭐ Popular', description: clip(`Customer favourites: ${menu.popular.slice(0, 3).map(i => i.product).join(', ')}`, 72) });
  const room = 10 - rows.length;
  const firstPage = 10 - (menu.popular.length ? 1 : 0);
  const start = page === 1 ? 0 : firstPage - 1 + (page - 2) * 9;
  const rest = live.slice(start);
  const fits = rest.length <= room;
  const shown = fits ? rest : rest.slice(0, room - 1);
  for (const s of shown) {
    const its = s.items.filter(i => !i.soldOut);
    const lo = Math.min(...its.map(i => i.price));
    rows.push({ id: `sec:${s.name}`, title: clip(s.name, 24), description: clip(`${its.length} item${its.length > 1 ? 's' : ''} · from ${money(lo)}`, 72) });
  }
  if (!fits) rows.push({ id: `secs:${page + 1}`, title: 'More sections ▶', description: `${rest.length - shown.length} more` });
  const ex = exampleText(menu).split(', ')[0];
  const food = look.food ?? looksLikeFood(menu);
  const body = [note, 'Choose a section 👇', basketLine(data)].filter(Boolean).join('\n\n');
  const wamid = await sendList(ctx.channel, ctx.customerPhone, {
    header: look.name,
    body,
    buttonLabel: 'Choose a section',
    footer: ex ? clip(`Or just type your order, e.g. ${ex}`, 60) : 'Or just type your order',
    sections: [{ title: food ? 'Our menu' : 'Our range', rows }],
  });
  await ctx.logOutbound(`[Sections] ${rows.map(r => r.title).join(' · ')}`, wamid);
}

// One section's dishes as cards, ten at a time.
async function sendSectionCards(ctx: BotContext, data: BotState, name: string, page = 1, known?: { look: ShopLook; menu: Menu }, note = '') {
  const { look, menu } = known || await menuFor(ctx.merchantId);
  const sec = menu.sections.find(s => s.name.toLowerCase() === name.toLowerCase());
  const items = sec ? sec.items.filter(i => !i.soldOut) : [];
  if (!sec || !items.length) {
    const why = sec ? `Sorry, everything in *${sec.name}* has sold out.` : 'Our menu has just changed. Here it is now:';
    if (!menu.available.length) { await nothingToOrder(ctx, menu); return; }
    await sendSections(ctx, data, 1, why, { look, menu });
    return;
  }
  await sendItemCards(ctx, data, { look, menu }, {
    title: sec.name || look.name, items, page, note,
    pageId: (p) => `secp:${p}:${sec.name}`,
    listId: `secl:${sec.name}`,
    what: sec.name ? `section ${sec.name}` : 'all items',
  });
}

type CardsOpts = { title: string; items: MenuItem[]; page: number; note?: string; pageId: (p: number) => string; listId: string; what: string };

// Cards for some dishes (a section, the popular ones, what a search found),
// then a small message under them: more, other sections, the basket.
// If WhatsApp can't show the cards, the same dishes go as a list.
async function sendItemCards(ctx: BotContext, data: BotState, known: { look: ShopLook; menu: Menu }, o: CardsOpts) {
  const { look, menu } = known;
  const food = look.food ?? looksLikeFood(menu);
  if (o.items.length === 1) {
    const note = [o.note, food ? ALLERGY_LINE : '', 'Reply *menu* to see everything.'].filter(Boolean).join('\n');
    await askQuantity(ctx, data, sellable(o.items[0], false), true, note);
    return;
  }
  const pages = Math.ceil(o.items.length / CARDS_PER_PAGE);
  const p = Math.min(Math.max(1, Math.floor(o.page) || 1), pages);
  const base = Math.floor(o.items.length / pages), extra = o.items.length % pages;
  const start = (p - 1) * base + Math.min(p - 1, extra);
  const slice = o.items.slice(start, start + base + (p <= extra ? 1 : 0));
  const asList = () => sendMenuList(ctx, data, o.title, o.items, 1, o.listId, known);
  try {
    const cards = slice.map(it => ({
      image: cardImage({ id: it.id, name: it.name, price: it.price, unit: it.unit, photo: it.photo }, look.name, look.logo),
      text: itemCardText(it),
      buttons: [{ id: `add:${it.id}`, title: '🛒 Add' }, { id: `info:${it.id}`, title: 'ℹ️ Details' }],
    }));
    const body = [o.note, `*${o.title}*${pages > 1 ? ` (${p} of ${pages})` : ''}`, 'Swipe 👉 and tap *🛒 Add*.'].filter(Boolean).join('\n');
    const wamid = await sendCarousel(ctx.channel, ctx.customerPhone, body, cards);
    await ctx.logOutbound(`[Cards: ${o.title}${pages > 1 ? ` ${p}/${pages}` : ''}] ${slice.map(s => s.name).join(', ')}`, wamid);
    const photos = slice.filter(s => s.photo).length;
    console.log(`🃏 [merchant ${ctx.merchantId}] cards for ${o.what}${pages > 1 ? ` page ${p}/${pages}` : ''} sent: ${photos} photo${photos === 1 ? '' : 's'}, ${slice.length - photos} drawn`);
    keepFallback(wamid, `[merchant ${ctx.merchantId}] Cards for ${o.what} to ${ctx.customerPhone}`, asList);
  } catch (e: any) {
    console.error('❌ Menu cards failed, sending the list instead:', e.message);
    await asList();
    return;
  }
  await new Promise(r => setTimeout(r, 1200));
  try {
    const buttons: { id: string; title: string }[] = [];
    if (p < pages) buttons.push({ id: o.pageId(p + 1), title: clip(`▶ Show ${base + (p + 1 <= extra ? 1 : 0)} more`, 20) });
    const several = menu.sections.filter(s => s.items.some(i => !i.soldOut)).length > 1;
    if (several) buttons.push({ id: 'menu:start', title: '☰ Sections' });
    else if (!o.pageId(1).startsWith('secp:')) buttons.push({ id: 'menu:start', title: '☰ Full menu' });
    const inBasket = data.cart.reduce((s, c) => s + c.qty, 0);
    if (inBasket > 0) buttons.push({ id: 'menu:basket', title: `🧺 Basket (${inBasket})` });
    if (buttons.length < 3) buttons.push({ id: o.listId, title: '📋 List view' });
    const lines: string[] = [];
    if (pages > 1) lines.push(`Showing ${start + 1}–${start + slice.length} of ${o.items.length}.`);
    if (inBasket) lines.push(basketLine(data));
    const ex = exampleText(menu).split(', ')[0];
    lines.push(`Or just type your order${ex ? `, e.g. _${ex}_` : ''}.`);
    const wamid = await sendButtons(ctx.channel, ctx.customerPhone, lines.join('\n'), buttons.slice(0, 3));
    await ctx.logOutbound(`[Menu options] ${buttons.slice(0, 3).map(b => b.title).join(' · ')}`, wamid);
  } catch (e: any) {
    console.error('❌ Menu options failed:', e.message);
  }
}

// The same dishes as a WhatsApp list: nine to a page, then "More".
// listId is "secl:<section>" (a section), "poplist" or "all".
async function sendMenuList(ctx: BotContext, data: BotState, title: string, items: MenuItem[], page: number, listId: string, known?: { look: ShopLook; menu: Menu }) {
  const { look } = known || await menuFor(ctx.merchantId);
  if (!items.length) { const m = known?.menu || (await menuFor(ctx.merchantId)).menu; await nothingToOrder(ctx, m); return; }
  const PER = items.length <= 10 ? 10 : 9; // ten fit without a "More" row
  const pages = Math.max(1, Math.ceil(items.length / PER));
  const p = Math.min(Math.max(1, page), pages);
  const slice = items.slice((p - 1) * PER, p * PER);
  const sections: ListSection[] = [];
  for (const it of slice) {
    const sec = listId === 'all' ? (it.section || 'Menu') : title;
    if (!sections.length || sections[sections.length - 1].title !== clip(sec, 24)) sections.push({ title: clip(sec, 24), rows: [] });
    const marks = marksText(it.tags);
    sections[sections.length - 1].rows.push({
      id: `prod_${it.id}`,
      title: clip(it.name, 24),
      description: clip([priceLine(it.price, it.unit), marks, it.name.length > 24 ? it.name : it.description].filter(Boolean).join(' · '), 72),
    });
  }
  if (p < pages) sections[sections.length - 1].rows.push({ id: `mlist:${p + 1}:${listId}`, title: '➡️ More items', description: `Page ${p + 1} of ${pages}` });
  const wamid = await sendList(ctx.channel, ctx.customerPhone, {
    header: pages > 1 ? clip(`${title} (${p}/${pages})`, 60) : clip(title, 60),
    body: [basketLine(data), 'Choose what you’d like and we’ll ask how many.'].filter(Boolean).join('\n'),
    buttonLabel: 'View items',
    footer: 'Tap an item to add it',
    sections,
  });
  await ctx.logOutbound(`[List: ${look.name} · ${title}${pages > 1 ? ` p${p}/${pages}` : ''}]`, wamid);
}

// "mlist:<page>:<what>" and the List view buttons: which dishes to list.
async function listFor(ctx: BotContext, data: BotState, what: string, page: number) {
  const known = await menuFor(ctx.merchantId);
  const { menu, look } = known;
  if (what === 'all') { await sendMenuList(ctx, data, look.name, menu.available, page, 'all', known); return; }
  if (what === 'poplist') { await sendMenuList(ctx, data, '⭐ Popular', menu.popular, page, 'poplist', known); return; }
  if (what.startsWith('secl:')) {
    const name = what.slice(5);
    const sec = menu.sections.find(s => s.name.toLowerCase() === name.toLowerCase());
    const items = sec ? sec.items.filter(i => !i.soldOut) : [];
    if (!items.length) { await sendSections(ctx, data, 1, 'Our menu has just changed. Here it is now:', known); return; }
    await sendMenuList(ctx, data, sec!.name || look.name, items, page, `secl:${sec!.name}`, known);
    return;
  }
  await sendBoard(ctx, data, known);
}

// ⭐ Popular: the best sellers' cards.
async function sendPopular(ctx: BotContext, data: BotState) {
  const known = await menuFor(ctx.merchantId);
  if (!known.menu.popular.length) { await sendSections(ctx, data, 1, '', known); return; }
  await sendItemCards(ctx, data, known, { title: '⭐ Popular', items: known.menu.popular, page: 1, pageId: () => 'menu:popular', listId: 'poplist', what: 'popular items' });
}

// Several things into the basket at once (a typed order, Order again),
// never more of a counted item than is left. Returns what was added and
// what to tell the customer.
async function addMany(ctx: BotContext, data: BotState, lines: { item: MenuItem; qty: number }[]): Promise<{ added: string[]; notes: string[] }> {
  const added: string[] = [], notes: string[] = [];
  for (const { item, qty: want } of lines) {
    if (item.soldOut) { notes.push(`Sorry, *${clip(item.name, 60)}* has sold out.`); continue; }
    let qty = Math.max(1, Math.min(9999, want));
    const room = await roomFor(ctx.merchantId, data, item.id);
    if (room && qty > room.room) {
      if (room.room <= 0) {
        notes.push(room.inBasket > 0 ? `*${clip(item.name, 60)}*: all ${room.left} we have left are already in your basket.` : `Sorry, *${clip(item.name, 60)}* has just sold out.`);
        continue;
      }
      notes.push(`*${clip(item.name, 60)}*: only ${room.left} left, so I’ve added ${room.room}.`);
      qty = room.room;
    }
    addToCart(data, { product_id: item.id, name: item.name, unit: item.unit, price: item.price }, qty);
    added.push(`${qty} × ${clip(item.name, 40)}`);
  }
  data.pending = null;
  data.queue = [];
  return { added, notes };
}

const andList = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

// A typed order: the clear lines go in the basket; for "2 biryani" the
// customer picks which from a list.
async function takeTypedOrder(ctx: BotContext, data: BotState, menu: Menu, lines: Line[], unknown: string[]) {
  const clear = lines.filter(l => l.item).map(l => ({ item: l.item!, qty: l.qty ?? 1 }));
  const unsure = lines.filter(l => !l.item && l.options.some(o => !o.soldOut));
  const { added, notes } = await addMany(ctx, data, clear);
  for (const u of unknown) notes.push(`I couldn’t find *${clip(u, 40)}* on our menu.`);
  const said = [added.length ? `✅ Added ${andList(added)}.` : '', ...notes].filter(Boolean).join('\n');
  console.log(`⌨️ [merchant ${ctx.merchantId}] typed order from customer ${ctx.customerId}: ${added.length} added, ${unsure.length} to choose, ${notes.length} note${notes.length === 1 ? '' : 's'}`);
  if (added.length) {
    await setState(ctx.customerId, 'CART', data);
    await sendCartReview(ctx, data, undefined, said);
  } else {
    await setState(ctx.customerId, data.cart.length ? 'CART' : 'IDLE', data);
  }
  if (unsure.length) {
    const sections: ListSection[] = [];
    let left = 10;
    for (const u of unsure) {
      if (left <= 0) break;
      const qty = u.qty ?? 1;
      const rows = u.options.filter(o => !o.soldOut).slice(0, left).map(o => ({
        id: `pick:${o.id}:${qty}`,
        title: clip(o.name, 24),
        description: clip([priceLine(o.price, o.unit), o.name.length > 24 ? o.name : o.description].filter(Boolean).join(' · '), 72),
      }));
      left -= rows.length;
      sections.push({ title: clip(`${qty} × ${u.phrase}`, 24), rows });
    }
    const which = unsure.length === 1 ? `Which *${clip(unsure[0].phrase, 40)}* would you like?` : 'Which ones would you like?';
    const body = [added.length ? '' : said, which].filter(Boolean).join('\n\n');
    const wamid = await sendList(ctx.channel, ctx.customerPhone, {
      header: 'Which one?', body, buttonLabel: 'Choose', footer: 'Tap one to add it', sections,
    });
    await ctx.logOutbound(`[Which one?] ${unsure.map(u => u.phrase).join(', ')}`, wamid);
    return;
  }
  if (!added.length) {
    const text = `${said}\n\nReply *menu* to see what we have.`;
    await ctx.logOutbound(text, await sendText(ctx.channel, ctx.customerPhone, text));
  }
}

// "biryani", "do you have lassi?": that dish, or the dishes it could be.
async function showSearch(ctx: BotContext, data: BotState, known: { look: ShopLook; menu: Menu }, phrase: string, items: MenuItem[]) {
  const live = items.filter(i => !i.soldOut);
  if (!live.length) {
    const text = `Sorry, *${clip(items[0]?.name || phrase, 60)}* has sold out. Reply *menu* to see what we have.`;
    await ctx.logOutbound(text, await sendText(ctx.channel, ctx.customerPhone, text));
    return;
  }
  await sendItemCards(ctx, data, known, {
    title: live.length === 1 ? live[0].name : `“${clip(phrase, 30)}”`, items: live, page: 1,
    pageId: () => 'menu:start', listId: 'all', what: `a search for "${clip(phrase, 30)}"`,
  });
}

// 🔁 Order again: the customer's last order, into the basket.
async function orderAgain(ctx: BotContext, data: BotState) {
  const known = await menuFor(ctx.merchantId);
  const last = await lastOrder(ctx.merchantId, ctx.customerId, known.menu);
  if (!last || !last.lines.length) {
    await sendSections(ctx, data, 1, last ? 'Sorry, nothing from your last order is available right now.' : 'We couldn’t find an earlier order. Choose what you’d like:', known);
    return;
  }
  const { added, notes } = await addMany(ctx, data, last.lines);
  if (last.gone.length) notes.push(`Not available now: ${andList(last.gone.slice(0, 5).map(g => clip(g, 40)))}${last.gone.length > 5 ? ' and more' : ''}.`);
  if (!added.length) {
    await setState(ctx.customerId, data.cart.length ? 'CART' : 'IDLE', data);
    await sendSections(ctx, data, 1, notes.join('\n'), known);
    return;
  }
  const when = last.at ? ` from ${last.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' })}` : '';
  console.log(`🔁 [merchant ${ctx.merchantId}] customer ${ctx.customerId} ordered again (${added.length} line${added.length === 1 ? '' : 's'})`);
  await setState(ctx.customerId, 'CART', data);
  await sendCartReview(ctx, data, undefined, [`🔁 Your last order${when}, ready to go again.`, ...notes].join('\n'));
}

// A message the customer typed, read against the menu. true = handled.
async function typed(ctx: BotContext, data: BotState, text: string): Promise<boolean> {
  const known = await menuFor(ctx.merchantId);
  if (!known.menu.v16) return false;
  const p = parseOrder(text, known.menu);
  if (p.kind === 'order') { await takeTypedOrder(ctx, data, known.menu, p.lines, p.unknown); return true; }
  if (p.kind === 'none') return false;
  // whatever was being asked ("How many?") gives way to what they typed
  data.pending = null;
  data.queue = [];
  await setState(ctx.customerId, data.cart.length ? 'CART' : 'IDLE', data);
  if (p.kind === 'search') await showSearch(ctx, data, known, p.phrase, p.items);
  else await sendSectionCards(ctx, data, p.section.name, 1, known);
  return true;
}

// ℹ️ Details (and a pick from a list): the dish with its photo, and in
// the new menu its description, marks and the allergy note.
async function showDetails(ctx: BotContext, data: BotState, id: number) {
  if (newMenuWanted()) {
    const known = await menuFor(ctx.merchantId);
    if (known.menu.v16) {
      const it = known.menu.items.find(i => i.id === id);
      if (!it) { await itemGone(ctx); return; }
      const food = known.look.food ?? looksLikeFood(known.menu);
      await askQuantity(ctx, data, sellable(it), true, food ? ALLERGY_LINE : '');
      return;
    }
  }
  const item = await findItem(ctx.merchantId, id);
  if (!item) await itemGone(ctx);
  else await askQuantity(ctx, data, item, true);
}

// "hi", "menu please", "can I see the menu": nothing but asking for it.
const ASKING = new Set(('hi hii hiii hello helo hallo hey heya hiya yo namaste namaskar menu order start catalog catalogue good morning day ' +
  'afternoon evening please pls plz there again show me send your the full price list can i see a have look at our you').split(' '));
function justAsking(text: string) {
  const ws = text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  return ws.length > 0 && ws.every(w => ASKING.has(w) || /^hi+$/.test(w) || /^he+y+$/.test(w));
}

// A tap on a card may arrive as an interactive button_reply (the usual
// shape) or as a plain "button" message with a payload. Same thing.
function normaliseTap(message: any): any {
  if (message?.type === 'button' && message.button?.payload) {
    return {
      ...message,
      type: 'interactive',
      interactive: { type: 'button_reply', button_reply: { id: message.button.payload, title: message.button.text || '' } },
    };
  }
  return message;
}

// ── money + the printed price list ──────────────────────────
// The price list (menuCard) sits between triple backticks, which
// WhatsApp shows in a monospace font, so its prices line up.
export const money = (n: number) => '\u00A3' + Number(n || 0).toFixed(2);

function cartTotal(cart: CartItem[]) {
  return cart.reduce((s, c) => s + c.qty * c.price, 0);
}

const W = 30; // safe monospace width on a phone

// ── basket and receipt text ─────────────────────────────────
// Plain lines, not a monospace receipt: WhatsApp shows messages with
// buttons in a narrower bubble, and an aligned receipt wrapped badly on
// many phones. These lines simply wrap like normal text.
const BASKET_MAX_LINES = 15;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function itemLines(cart: CartItem[], max = BASKET_MAX_LINES): string {
  const lines = cart.slice(0, max)
    .map(c => `• ${c.qty} × ${clip(c.name, 60)} — ${money(c.qty * c.price)}`);
  if (cart.length > max) lines.push(`• …and ${cart.length - max} more`);
  return lines.join('\n');
}

// Button and Pay messages stop at 1024 characters. A long basket shows
// fewer lines rather than lose its total off the end.
function fitted(build: (maxLines: number) => string, limit = 1024): string {
  for (const n of [BASKET_MAX_LINES, 10, 6, 3, 1]) {
    const body = build(n);
    if (body.length <= limit) return body;
  }
  return build(1).slice(0, limit);
}

// Subtotal appears when something is added to the items (delivery or
// VAT). VAT added on top gets its own line above the total, one per rate;
// VAT already in the prices is noted under it, one per rate.
function totalsLines(price: BasketPrice, totalLabel = 'Total'): string {
  const lines: string[] = [];
  const delivery = price.delivery > 0 || price.freeDelivery;
  const taxed = price.vatLines.filter(l => l.vat > 0);
  const vatAdded = taxed.length > 0 && !price.vatIncluded;
  if (delivery || vatAdded) lines.push(`Subtotal: ${money(price.subtotal)}`);
  if (delivery) lines.push(`Delivery: ${price.freeDelivery ? 'FREE' : money(price.delivery)}`);
  if (vatAdded) for (const l of taxed) lines.push(`VAT (${l.rate}%): ${money(l.vat)}`);
  lines.push(`*${totalLabel}: ${money(price.total)}*`);
  if (price.vatIncluded) for (const l of taxed) lines.push(`_Includes VAT (${l.rate}%): ${money(l.vat)}_`);
  return lines.join('\n');
}

// " incl. £2.50 delivery + £9.30 VAT", for logs.
function inclText(price: BasketPrice) {
  const parts: string[] = [];
  if (price.delivery > 0) parts.push(`${money(price.delivery)} delivery`);
  if (price.vat > 0) parts.push(`${money(price.vat)} VAT`);
  return parts.length ? ` incl. ${parts.join(' + ')}` : '';
}

// ── minimum order + delivery charge ─────────────────────────
// Each merchant sets these in Settings. 0 / blank means "off", and
// that's the default, so nobody's bot changes until they choose to.
// Sums are done in whole pence: 0.1 + 0.2 isn't 0.3 in floating
// point, and "add £0.00 more" is not a message to send a customer.
export type OrderRules = {
  min_order: number; delivery_fee: number; free_over: number | null;
  vat_rate: number | null;   // the shop's rate: null = not VAT registered; else 0, 5 or 20
  vat_inclusive: boolean;    // prices already include VAT (else it's added)
  product_vat: Record<number, number>; // products with a rate of their own (an option takes its product's)
  vat_rates_used: number[];  // the rates across the listed products, highest first
};
const NO_RULES: OrderRules = {
  min_order: 0, delivery_fee: 0, free_over: null, vat_rate: null, vat_inclusive: true, product_vat: {}, vat_rates_used: [],
};
export const VAT_RATES = [0, 5, 20]; // the UK rates; anything else in the database is ignored
const ukRate = (v: any): number | null =>
  v === null || v === undefined || v === '' || !VAT_RATES.includes(Number(v)) ? null : Number(v);

// VAT comes from queries of its own, so the minimum and delivery rules
// keep working on a database that hasn't had migrate_v10 yet (then
// there's simply no VAT), and the shop's rate works on one without
// migrate_v11 (then every product takes the shop's rate).
let vatWarned = false;
let productVatWarned = false;
export async function getOrderRules(merchantId: number): Promise<OrderRules> {
  const rules: OrderRules = { ...NO_RULES, ...(await deliveryRules(merchantId)), product_vat: {}, vat_rates_used: [] };
  try {
    const [rows]: any = await pool.query('SELECT vat_rate, prices_include_vat FROM merchants WHERE id = ?', [merchantId]);
    const r = rows[0];
    if (r && ukRate(r.vat_rate) !== null) {
      rules.vat_rate = ukRate(r.vat_rate);
      rules.vat_inclusive = Number(r.prices_include_vat) !== 0;
    }
  } catch (e: any) {
    if (!vatWarned) console.error('⚠️ VAT settings unavailable (has migrate_v10 run?):', e.message);
    vatWarned = true;
  }
  if (rules.vat_rate === null) return rules;
  rules.vat_rates_used = [rules.vat_rate];
  try {
    const [rows]: any = await pool.query(
      `SELECT p.id, p.parent_id, p.active, p.vat_rate, par.vat_rate AS parent_rate
       FROM products p LEFT JOIN products par ON par.id = p.parent_id
       WHERE p.merchant_id = ?`,
      [merchantId]
    );
    const parents = new Set(rows.filter((r: any) => r.parent_id).map((r: any) => r.parent_id));
    const used = new Set<number>();
    for (const r of rows) {
      const own = ukRate(r.vat_rate) ?? ukRate(r.parent_rate);
      if (own !== null) rules.product_vat[r.id] = own;
      if (Number(r.active) && !parents.has(r.id)) used.add(own ?? rules.vat_rate);
    }
    if (used.size) rules.vat_rates_used = [...used].sort((a, b) => b - a);
  } catch (e: any) {
    if (!productVatWarned) console.error('⚠️ VAT per product unavailable (has migrate_v11 run?):', e.message);
    productVatWarned = true;
  }
  return rules;
}

async function deliveryRules(merchantId: number): Promise<Pick<OrderRules, 'min_order' | 'delivery_fee' | 'free_over'>> {
  try {
    const [rows]: any = await pool.query(
      'SELECT min_order_value, delivery_fee, free_delivery_over FROM merchants WHERE id = ?',
      [merchantId]
    );
    if (!rows.length) return NO_RULES;
    const r = rows[0];
    return {
      min_order: Number(r.min_order_value) || 0,
      delivery_fee: Number(r.delivery_fee) || 0,
      free_over: Number(r.free_delivery_over) > 0 ? Number(r.free_delivery_over) : null,
    };
  } catch (e: any) {
    // Missing columns = migrate_v8 hasn't run. Keep taking orders the
    // old way rather than failing the customer.
    console.error('\u26a0\ufe0f Order rules unavailable (has migrate_v8 run?):', e.message);
    return NO_RULES;
  }
}

const pence = (n: number) => Math.round(Number(n || 0) * 100);

// One rate's share of a basket, £: the items at that rate, the part of
// the delivery charge that goes with them, and the VAT on the two.
export type VatLine = { rate: number; items: number; delivery: number; vat: number };

export type BasketPrice = {
  subtotal: number;       // items only, £, as the shop prices them
  delivery: number;       // £ charged for delivery (0 when free or off)
  vat: number;            // £ VAT in the total (added on top, or included), all rates
  vatRate: number | null; // the shop's rate; null = not VAT registered
  vatIncluded: boolean;   // true = already in the prices, false = added
  vatLines: VatLine[];    // one per rate in the basket, highest first; none when not VAT registered
  total: number;          // what the customer pays, £
  meetsMinimum: boolean;
  shortfall: number;      // £ still needed to reach the minimum
  freeDelivery: boolean;  // delivery waived because of the threshold
  toFreeDelivery: number; // £ more that would make delivery free (0 = n/a)
};

// Whole pence shared out in proportion to weights, the leftover pennies
// going to the biggest remainders, so the shares always add up exactly.
function splitByValue(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  const out = weights.map(() => 0);
  if (!total || !weights.length) return out;
  if (!sum) { out[0] = total; return out; }
  const raw = weights.map(w => total * w / sum);
  raw.forEach((x, i) => { out[i] = Math.floor(x); });
  let left = total - out.reduce((s, x) => s + x, 0);
  const order = raw.map((x, i) => ({ f: x - Math.floor(x), i })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i]++;
  return out;
}

// VAT is worked out per rate on items + delivery, rounded to the nearest
// penny. Delivery takes the goods' rate; when the goods have different
// rates, the charge is split between them by value. Minimum order and
// free delivery are judged on the items as priced, before VAT.
export function priceBasket(cart: CartItem[], rules: OrderRules): BasketPrice {
  const sub = cart.reduce((s, c) => s + pence(c.price) * c.qty, 0);
  const min = pence(rules.min_order);
  const fee = pence(rules.delivery_fee);
  const freeAt = rules.free_over ? pence(rules.free_over) : 0;
  const freeDelivery = fee > 0 && freeAt > 0 && sub >= freeAt;
  const delivery = freeDelivery ? 0 : fee;
  const net = sub + delivery;

  const vatLines: VatLine[] = [];
  let vat = 0;
  if (rules.vat_rate !== null && cart.length) {
    const byRate = new Map<number, number>();
    for (const c of cart) {
      const r = rules.product_vat?.[c.product_id] ?? rules.vat_rate;
      byRate.set(r, (byRate.get(r) || 0) + pence(c.price) * c.qty);
    }
    const rates = [...byRate.keys()].sort((a, b) => b - a);
    const shares = splitByValue(delivery, rates.map(r => byRate.get(r)!));
    rates.forEach((r, i) => {
      const base = byRate.get(r)! + shares[i];
      const v = r <= 0 ? 0 : rules.vat_inclusive ? Math.round(base * r / (100 + r)) : Math.round(base * r / 100);
      vat += v;
      vatLines.push({ rate: r, items: byRate.get(r)! / 100, delivery: shares[i] / 100, vat: v / 100 });
    });
  }
  const total = rules.vat_inclusive ? net : net + vat;
  return {
    subtotal: sub / 100,
    delivery: delivery / 100,
    vat: vat / 100,
    vatRate: rules.vat_rate,
    vatIncluded: rules.vat_inclusive,
    vatLines,
    total: total / 100,
    meetsMinimum: sub >= min,
    shortfall: Math.max(0, min - sub) / 100,
    freeDelivery,
    toFreeDelivery: fee > 0 && freeAt > 0 && !freeDelivery ? (freeAt - sub) / 100 : 0,
  };
}

// VAT is added at checkout to something on the menu.
const vatOnTop = (r: OrderRules) => r.vat_rate !== null && !r.vat_inclusive && r.vat_rates_used.some(x => x > 0);

// The line under the menu — nobody should meet the minimum, or VAT on
// top of the prices, for the first time at the checkout.
function rulesNote(r: OrderRules) {
  const vat = !vatOnTop(r) ? ''
    : r.vat_rates_used.length === 1 ? `Prices exclude VAT (${r.vat_rates_used[0]}% added at checkout)`
    : 'Prices exclude VAT (added at checkout)';
  const base = deliveryNote(r);
  if (!vat) return base;
  return base ? `${base} · ${vat}` : `🧾 ${vat}`;
}

function deliveryNote(r: OrderRules) {
  const bits: string[] = [];
  if (r.min_order > 0) bits.push(`Minimum order ${money(r.min_order)}`);
  if (r.delivery_fee > 0) {
    bits.push(`Delivery ${money(r.delivery_fee)}` + (r.free_over ? ` (free over ${money(r.free_over)})` : ''));
  }
  if (!bits.length) return '';
  return (r.delivery_fee > 0 ? '\ud83d\ude9a ' : '\ud83e\uddfa ') + bits.join(' \u00B7 ');
}

// Ask for the next queued item's quantity (items picked together in
// the old order form), or show the basket when they're all done.
async function askNextQuantity(ctx: BotContext, data: BotState) {
  const next = (data.queue || []).shift();
  if (!next) {
    data.pending = null;
    await setState(ctx.customerId, 'CART', data);
    await sendCartReview(ctx, data);
    return;
  }
  const left = (data.queue || []).length;
  await askQuantity(
    ctx, data,
    { id: next.product_id, name: next.name, price: next.price, unit: next.unit, photo: null },
    false,
    left > 0 ? `_${left} more item${left > 1 ? 's' : ''} after this_` : ''
  );
}

// Plain one-line summary for the dashboard chat log
function cartLines(cart: CartItem[]) {
  return cart.map(c => `${c.qty} x ${c.name} ${money(c.qty * c.price)}`).join(', ');
}

async function sendCartReview(ctx: BotContext, data: BotState, known?: OrderRules, note = '') {
  const rules = known || await getOrderRules(ctx.merchantId);
  const price = priceBasket(data.cart, rules);
  const top = note ? `${note}\n\n` : ''; // e.g. what changed because something sold out

  // Below the shop's minimum there is no Place order button at all,
  // just how much more to add. (cart_confirm checks again by itself:
  // an older basket message still has its button.)
  if (!price.meetsMinimum) {
    // Items only: delivery doesn't count towards the minimum, so it
    // stays off this message and "add £X more" is easy to follow.
    const fee = rules.delivery_fee > 0;
    const vatAdded = vatOnTop(rules);
    const before = [vatAdded ? 'VAT' : '', fee ? 'delivery' : ''].filter(Boolean).join(' and ');
    const body = fitted(n =>
      `${top}${itemLines(data.cart, n)}\n\n*${fee || vatAdded ? 'Subtotal' : 'Total'}: ${money(price.subtotal)}*\n\n` +
      `Our minimum order is *${money(rules.min_order)}*${before ? ` before ${before}` : ''}. ` +
      `Add *${money(price.shortfall)}* more to place your order.`);
    const wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, [
      { id: 'cart_add', title: 'Add more' },
      { id: 'cart_cancel', title: 'Cancel' },
    ], { header: '🧺 Your basket' });
    await ctx.logOutbound(`[Basket] ${cartLines(data.cart)} - ${money(price.subtotal)}, under the ${money(rules.min_order)} minimum`, wamid);
    return;
  }

  const body = fitted(n =>
    `${top}${itemLines(data.cart, n)}\n\n${totalsLines(price)}` +
    (price.toFreeDelivery > 0 ? `\n\n🚚 Add ${money(price.toFreeDelivery)} more for *free delivery*.` : '') +
    `\n\nReady to place the order?`);
  const wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, [
    { id: 'cart_add', title: 'Add more' },
    { id: 'cart_confirm', title: 'Place order' },
    { id: 'cart_cancel', title: 'Cancel' },
  ], { header: '🧺 Your basket' });
  await ctx.logOutbound(`[Basket] ${cartLines(data.cart)} - total ${money(price.total)}${inclText(price)}`, wamid);
}

// ── delivery address ─────────────────────────────────────────
// Asked after Place order, before anything is saved. The customer taps
// their last address, or types one; a typed address needs a UK
// postcode, so a stray chat message can't turn into an address. Either
// way they confirm it with ✅ Deliver here, and only that tap places
// the order. A location pin sent along the way is kept for the driver.
// The address is remembered on the customer for next time. Before
// migrate_v9 nothing can be stored, but orders still go through and
// the address is in the chat for the shop to see.
const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
const ADDRESS_WAIT_MS = 30 * 60 * 1000; // after this, typing is just chatting again
const BACK_TO_BASKET = { id: 'menu:basket', title: '🧺 Back to basket' };

// One tidy line with the postcode in capitals: "Flat 2, 12 High St, London E1 6AN".
export function tidyAddress(text: string) {
  let address = text.replace(/\s*\n+\s*/g, ', ').replace(/\s{2,}/g, ' ').replace(/(,\s*)+,/g, ',').trim().slice(0, 300);
  const m = address.match(POSTCODE);
  if (m) address = address.replace(m[0], `${m[1]} ${m[2]}`.toUpperCase());
  const rest = m ? address.replace(`${m[1]} ${m[2]}`.toUpperCase(), '') : address;
  return { address, hasPostcode: Boolean(m), hasStreet: rest.replace(/[^a-z0-9]/gi, '').length >= 4 };
}

// The ✅ button carries a fingerprint of the address it showed, so an
// old button can never send an order to a different address.
const addressButtonId = (address: string) =>
  'addr_ok:' + crypto.createHash('sha1').update(address).digest('hex').slice(0, 10);

async function savedAddress(customerId: number): Promise<{ address: string; pin: string | null } | null> {
  try {
    const [rows]: any = await pool.query('SELECT delivery_address, delivery_pin FROM customers WHERE id = ?', [customerId]);
    return rows[0]?.delivery_address ? { address: rows[0].delivery_address, pin: rows[0].delivery_pin || null } : null;
  } catch (e: any) {
    console.error('⚠️ Saved addresses unavailable (has migrate_v9 run?):', e.message);
    return null;
  }
}

// Place order → the address step. Offers the last address if there is one.
async function askAddress(ctx: BotContext, data: BotState, offerSaved = true) {
  const saved = offerSaved ? await savedAddress(ctx.customerId) : null;
  data.pending = null;
  data.address = saved?.address || null;
  data.addrSaved = Boolean(saved);
  if (offerSaved) data.pin = null; // "Change address" keeps a pin they already sent
  data.addrAt = Date.now();
  await setState(ctx.customerId, 'ADDR_WAIT', data);
  if (saved) {
    await confirmAddress(ctx, data);
    return;
  }
  const body =
    `Please type your full address with postcode.\n_e.g. Flat 2, 12 High Street, London E1 6AN_\n\n` +
    `Add delivery notes too if you like, such as a door code.`;
  const wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, [BACK_TO_BASKET], { header: '📍 Where should we deliver?' });
  await ctx.logOutbound('[Asked for the delivery address]', wamid);
}

async function confirmAddress(ctx: BotContext, data: BotState) {
  const address = data.address || '';
  const body =
    `*Deliver to:*\n${address}` + (data.pin ? '\n📍 Location pin added' : '') +
    `\n\n${data.addrSaved ? 'Shall we deliver your order here?' : 'Is this right?'}`;
  const wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, [
    { id: addressButtonId(address), title: '✅ Deliver here' },
    { id: 'addr_new', title: '✏️ Change address' },
    BACK_TO_BASKET,
  ], { header: '📍 Delivery address' });
  await ctx.logOutbound(`[Deliver here?] ${address}`, wamid);
}

// Something typed while we wait for the address.
async function takeAddress(ctx: BotContext, data: BotState, text: string) {
  const { address, hasPostcode, hasStreet } = tidyAddress(text);
  if (!hasPostcode || !hasStreet) {
    const ask = !hasPostcode
      ? 'I couldn’t find a postcode in that. Please send your full address *with the postcode*, e.g. _12 High Street, London E1 6AN_.'
      : 'Thanks! Please add your house number and street too, e.g. _12 High Street, London E1 6AN_.';
    const wamid = await sendButtons(ctx.channel, ctx.customerPhone, ask, [BACK_TO_BASKET]);
    await ctx.logOutbound(ask, wamid);
    return;
  }
  data.address = address;
  data.addrSaved = false;
  data.addrAt = Date.now();
  await setState(ctx.customerId, 'ADDR_WAIT', data);
  await confirmAddress(ctx, data);
}

// A location pin sent while we wait for the address.
async function takePin(ctx: BotContext, data: BotState, loc: any) {
  const lat = Number(loc?.latitude), lng = Number(loc?.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng)) data.pin = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  data.addrAt = Date.now();
  await setState(ctx.customerId, 'ADDR_WAIT', data);
  if (data.address) {
    await confirmAddress(ctx, data);
    return;
  }
  const near = [loc?.name, loc?.address].filter(Boolean).join(', ').slice(0, 200);
  const ask =
    `📍 Thanks, got your location${near ? ` (${near})` : ''}. ` +
    `Please also type your house or flat number, street and postcode, so the driver can find the door.`;
  const wamid = await sendButtons(ctx.channel, ctx.customerPhone, ask, [BACK_TO_BASKET]);
  await ctx.logOutbound(ask, wamid);
}

// ✅ Deliver here → the order. Basket and minimum are checked again:
// either may have changed since Place order was tapped.
async function placeOrder(ctx: BotContext, data: BotState) {
  if (data.cart.length === 0) {
    await sendMenu(ctx, data);
    return;
  }
  const rules = await getOrderRules(ctx.merchantId);
  if (!priceBasket(data.cart, rules).meetsMinimum) {
    await setState(ctx.customerId, 'CART', data);
    await sendCartReview(ctx, data, rules);
    return;
  }
  let pin = data.pin || null;
  if (!pin && data.addrSaved) pin = (await savedAddress(ctx.customerId))?.pin || null;
  if (!(await createOrder(ctx, data, rules, { address: data.address || null, pin }))) return;
  await setState(ctx.customerId, 'IDLE', { cart: [], pending: null, queue: [] });
}

// What saveOrder made: the order, its sums, its Pay link and receipt key.
export type SavedOrder = {
  id: number; orderNo: string; price: BasketPrice; total: number;
  link: { id: string; url: string } | null;   // Stripe checkout, when the shop takes cards
  receiptToken: string | null;                // the key to /receipt/… and /pay/… (migrate_v11)
  counted: number;                            // how many items came off stock counts
};

// The order itself, the same for the bot and for orders the shop takes by
// phone (phoneOrders.ts): stock, sums, VAT, its lines, the receipt key,
// where it goes, and the Pay link. { left } instead when something in it
// has run out (then nothing is saved, and left says what there is).
export async function saveOrder(merchantId: number, customerId: number, customerPhone: string,
                                cart: CartItem[], rules: OrderRules,
                                where: { address: string | null; pin: string | null },
                                source: 'phone' | null = null): Promise<{ order: SavedOrder } | { left: Map<number, number> }> {
  // Counted items come off their counts first, all together, so two
  // customers can never both buy the last one.
  const held = await takeStock(merchantId, cart.map(c => ({ product_id: c.product_id, qty: c.qty })));
  if (!held.ok) return { left: held.left };
  const price = priceBasket(cart, rules);
  const total = price.total; // items + delivery: what the customer pays
  const orderNo = `WZ${merchantId}-${Date.now().toString(36).toUpperCase()}`;

  // Taken but not yet written on an order line: goes back if saving fails.
  const owed = new Map(held.taken);
  let orderId: number;
  try {
    const [orderResult]: any = await pool.query(
      `INSERT INTO orders (merchant_id, customer_id, order_no, total_amount, status, payment_status)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [merchantId, customerId, orderNo, total, 'received', 'unpaid']
    );
    orderId = orderResult.insertId;
  } catch (e) {
    await giveBackStock(owed).catch(() => { /* logged by the caller's error */ });
    throw e;
  }
  // Taken by phone (migrate_v18, which phoneOrders.ts checks for first).
  if (source) {
    try {
      await pool.query('UPDATE orders SET source = ? WHERE id = ?', [source, orderId]);
    } catch (e: any) {
      console.error('⚠️ Order not marked as taken by phone (has migrate_v18 run?):', e.message);
    }
  }

  // Its own statement on purpose: with no delivery charge it never
  // runs, so ordering keeps working on a database without migrate_v8.
  if (price.delivery > 0) {
    await pool.query('UPDATE orders SET delivery_fee = ? WHERE id = ?', [price.delivery, orderId]);
  }
  // The same for VAT: only VAT-registered shops (which need migrate_v10
  // to have a rate at all) ever run this. vat_rate is the order's rate when
  // it has just one; an order with several keeps them in vat_breakdown.
  if (price.vatRate !== null) {
    try {
      await pool.query('UPDATE orders SET vat_rate = ?, vat_amount = ?, vat_included = ? WHERE id = ?',
        [price.vatLines.length === 1 ? price.vatLines[0].rate : null, price.vat, price.vatIncluded ? 1 : 0, orderId]);
    } catch (e: any) {
      console.error('⚠️ VAT not saved on the order (has migrate_v10 run?):', e.message);
    }
    await bestEffortV11('UPDATE orders SET vat_breakdown = ? WHERE id = ?', [JSON.stringify(price.vatLines), orderId]);
  }

  const lineRate = (c: CartItem) => price.vatRate === null ? null : (rules.product_vat[c.product_id] ?? price.vatRate);
  try {
    for (const item of cart) {
      const [ins]: any = await pool.query(
        `INSERT INTO order_items (order_id, product_id, name_snap, qty, unit_price, line_total)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [orderId, item.product_id, item.name, item.qty, item.price, item.qty * item.price]
      );
      if (price.vatRate !== null) await bestEffortV11('UPDATE order_items SET vat_rate = ? WHERE id = ?', [lineRate(item), ins.insertId]);
      // what this line took off the count, so cancelling puts back exactly that
      const took = Math.min(item.qty, owed.get(item.product_id) || 0);
      if (took > 0) {
        await pool.query('UPDATE order_items SET stock_taken = ? WHERE id = ?', [took, ins.insertId]);
        owed.set(item.product_id, (owed.get(item.product_id) || 0) - took);
      }
    }
  } catch (e) {
    await giveBackStock(owed).catch(() => { /* logged by the caller's error */ });
    throw e;
  }
  // The key to this order's receipt page (see receipt.ts).
  const token = crypto.randomBytes(16).toString('base64url');
  const keyed = await bestEffortV11('UPDATE orders SET receipt_token = ? WHERE id = ? AND receipt_token IS NULL', [token, orderId]);

  // Where it goes, on the order and on the customer for next time. Its
  // own statements, like delivery_fee above, so an order is never lost
  // on a database that hasn't had migrate_v9 yet.
  if (where.address || where.pin) {
    try {
      await pool.query('UPDATE orders SET delivery_address = ?, delivery_pin = ? WHERE id = ?', [where.address, where.pin, orderId]);
      await pool.query('UPDATE customers SET delivery_address = ?, delivery_pin = ? WHERE id = ?', [where.address, where.pin, customerId]);
    } catch (e: any) {
      console.error('⚠️ Delivery address not saved (has migrate_v9 run?):', e.message);
    }
  }

  // ── Payment link (Stripe) — delivery is its own line at checkout ──
  // VAT added on top is a line of its own too, one per rate, so Stripe
  // charges the same total the customer was shown. (VAT already in the
  // prices is in them.)
  const payItems = cart.map(c => ({ name: c.name, qty: c.qty, price: c.price }));
  if (price.delivery > 0) payItems.push({ name: 'Delivery', qty: 1, price: price.delivery });
  if (!price.vatIncluded) {
    for (const l of price.vatLines) if (l.vat > 0) payItems.push({ name: `VAT (${l.rate}%)`, qty: 1, price: l.vat });
  }
  const link = await createCheckoutForMerchant(merchantId, {
    orderNo, orderId,
    items: payItems,
    customerPhone,
  });
  if (link) await pool.query('UPDATE orders SET payment_ref = ? WHERE id = ?', [link.id, orderId]);
  const counted = [...held.taken.values()].reduce((a, b) => a + b, 0);
  return { order: { id: orderId, orderNo, price, total, link, receiptToken: keyed ? token : null, counted } };
}

// The order on WhatsApp: a "Pay £X" button when the shop takes cards (the
// link as plain text if WhatsApp won't take the button), otherwise the
// order confirmed. intro is a line above it (phone orders). Returns what
// to log in the chat.
export async function sendOrderMessage(o: {
  channel: Channel; merchantId: number; to: string; order: SavedOrder; cart: CartItem[];
  address: string | null; payUrl: string | null; intro?: string;
  log: (text: string, wamid: string | null) => Promise<void>;
}): Promise<{ wamid: string | null; logText: string }> {
  const { order, cart, price } = { order: o.order, cart: o.cart, price: o.order.price };
  const deliverTo = o.address ? `\n\n📍 *Deliver to:* ${o.address}` : '';
  const intro = o.intro ? `${o.intro}\n\n` : '';
  let wamid: string | null = null;
  let logText: string;
  if (o.payUrl) {
    // A "Pay £X" button instead of a long link. If WhatsApp won't take
    // the button for any reason, the link goes out as plain text.
    const body = fitted(n =>
      `${intro}${itemLines(cart, n)}\n\n${totalsLines(price, 'To pay')}${deliverTo}\n\n` +
      `Your order is confirmed as soon as payment goes through.`);
    logText = `🧾 *Order ${order.orderNo}*\n\n${body}\n\n💳 Pay here: ${o.payUrl}`;
    const asText = logText;
    let sent = false;
    try {
      wamid = await sendCtaUrl(o.channel, o.to, {
        header: `🧾 Order ${order.orderNo}`,
        body,
        footer: 'Secure payment by Stripe',
        buttonText: `💳 Pay ${money(order.total)}`,
        url: o.payUrl,
      });
      sent = true;
      keepFallback(wamid, `[merchant ${o.merchantId}] The Pay button for ${order.orderNo}`, async () => {
        await o.log(asText, await sendText(o.channel, o.to, asText));
      });
    } catch (e: any) {
      console.error('❌ Pay button failed, sending the link as text:', e.message);
    }
    if (!sent) wamid = await sendText(o.channel, o.to, logText);
  } else {
    logText =
      `✅ *Order confirmed*\nOrder no: *${order.orderNo}*\n\n${intro}` +
      `${itemLines(cart)}\n\n${totalsLines(price)}${deliverTo}\n\n` +
      `We’ll keep you posted as it’s prepared. Thank you!`;
    wamid = await sendText(o.channel, o.to, logText);
  }
  return { wamid, logText };
}

// A saved order's sums, the way the bot shows them (Track order, phone
// orders sent again). Whether delivery was free isn't kept, so a free
// delivery simply has no line.
export function orderPrice(o: any, cart: CartItem[]): BasketPrice {
  const subtotal = cart.reduce((s, c) => s + c.qty * c.price, 0);
  const vatLines = vatLinesOf(o, subtotal);
  return {
    subtotal, delivery: Number(o.delivery_fee) || 0, vat: Number(o.vat_amount) || 0,
    vatRate: vatLines.length ? vatLines[0].rate : null,
    vatIncluded: o.vat_included === null || o.vat_included === undefined ? true : Number(o.vat_included) === 1,
    vatLines, total: Number(o.total_amount), meetsMinimum: true, shortfall: 0, freeDelivery: false, toFreeDelivery: 0,
  };
}

// What the dashboard is told about a new order (order:new).
export function orderEvent(order: SavedOrder, customerId: number, cart: CartItem[],
                           where: { address: string | null; pin: string | null }, source: 'phone' | null = null) {
  const price = order.price;
  return {
    id: order.id, order_no: order.orderNo, customer_id: customerId,
    total_amount: order.total, delivery_fee: price.delivery,
    vat_rate: price.vatLines.length === 1 ? price.vatLines[0].rate : null, vat_amount: price.vat, vat_included: price.vatIncluded,
    vat_lines: price.vatLines,
    status: 'received', payment_status: 'unpaid',
    payment_link: order.link?.url || null,
    delivery_address: where.address, delivery_pin: where.pin,
    items: cart,
    ...(source ? { source } : {}),
  };
}

// The log line for a new order. It names the postcode only; the full
// address stays in the database.
export function orderLog(what: string, merchantId: number, order: SavedOrder, cart: CartItem[], address: string | null) {
  const pc = address?.match(POSTCODE);
  const to = pc ? ` · to ${`${pc[1]} ${pc[2]}`.toUpperCase()}` : address ? ' · address given' : ' · no address';
  return `[merchant ${merchantId}] ${what} ${order.orderNo} — ${money(order.total)}${inclText(order.price)} (${cart.length} items)` +
    `${order.link ? ' + payment link' : ''}${to}${order.counted ? ` · ${order.counted} off stock` : ''}`;
}

// false when it wasn't placed: something in the basket ran out while the
// customer was checking out (then they see the basket again, fixed).
async function createOrder(ctx: BotContext, data: BotState, rules: OrderRules,
                           where: { address: string | null; pin: string | null } = { address: null, pin: null }): Promise<boolean> {
  const saved = await saveOrder(ctx.merchantId, ctx.customerId, ctx.customerPhone, data.cart, rules, where);
  if ('left' in saved) {
    await fitBasket(ctx, data, saved.left, rules);
    return false;
  }
  const order = saved.order;
  const { wamid, logText } = await sendOrderMessage({
    channel: ctx.channel, merchantId: ctx.merchantId, to: ctx.customerPhone, order, cart: data.cart,
    address: where.address, payUrl: order.link?.url || null, log: ctx.logOutbound,
  });
  await ctx.logOutbound(logText, wamid);

  // Tell the merchant's dashboard, instantly.
  ctx.emit('order:new', orderEvent(order, ctx.customerId, data.cart, where));
  console.log(`🧾 ${orderLog('ORDER', ctx.merchantId, order, data.cart, where.address)}`);
  return true;
}

// ── The welcome (migrate_v18): Book new order, Track order, Other queries ──
const WELCOME_BUTTONS = [
  { id: 'w:order', title: '🛍️ Book new order' },
  { id: 'w:track', title: '📦 Track order' },
  { id: 'w:help', title: '💬 Other queries' },
];
const CHAT_PAUSE_MINUTES = Number(process.env.CHAT_PAUSE_MINUTES || 120);

// The shop's logo above its own words and the three buttons. If WhatsApp
// can't show the logo, the same message goes without it.
async function sendWelcome(ctx: BotContext, w: WelcomeSettings) {
  const info = await shopInfo(ctx.merchantId);
  const body = clip(fillWelcome(w.message || DEFAULT_WELCOME, info.name, firstName(ctx.customerName)), 1024);
  const logText = `${body}\n${WELCOME_BUTTONS.map(b => `[${b.title}]`).join(' ')}`;
  const photo = info.logo ? bannerPhoto(info.logo) : null;
  let wamid: string | null = null;
  if (photo) {
    try {
      wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, WELCOME_BUTTONS, { header: { link: photo } });
      keepFallback(wamid, `[merchant ${ctx.merchantId}] The welcome with the logo`, async () => {
        await ctx.logOutbound(logText, await sendButtons(ctx.channel, ctx.customerPhone, body, WELCOME_BUTTONS));
      });
    } catch (e: any) {
      console.error('❌ Welcome with the logo failed, sending it without:', e.message);
    }
  }
  if (!wamid) wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, WELCOME_BUTTONS);
  await ctx.logOutbound(logText, wamid);
  console.log(`👋 [merchant ${ctx.merchantId}] welcome sent${photo ? ' with the logo' : ''}`);
}

// "hi" and the like → the welcome (when the shop has it); "menu",
// "order"… → the menu. false: neither (ordinary chat), as before.
async function greet(ctx: BotContext, data: BotState, text: string): Promise<boolean> {
  const w = HELLO.test(text) && !MENU_WORD.test(text) ? await welcomeWanted(ctx.merchantId) : null;
  if (!w && !GREETING.test(text)) return false;
  // State first: a one-product shop's menu is a quantity question,
  // and that sets the state itself.
  data.pending = null;
  data.queue = [];
  await setState(ctx.customerId, data.cart.length > 0 ? 'CART' : 'IDLE', data);
  if (w) await sendWelcome(ctx, w);
  else await sendMenu(ctx, data, 1, true);
  return true;
}

// ── Track order ─────────────────────────────────────────────
// The customer's own orders only: found by their WhatsApp number (orders
// the shop took by phone too), or by an order number they type, which
// must be one of theirs.
const ORDER_NO = /\bWZ\d+-[A-Z0-9]{4,12}\b/i;
const TRACK = /^(please\s+)?(track(ing)?(\s+(my\s+)?orders?)?|(my\s+)?orders?\s+status|status(\s+of\s+my\s+orders?)?|my\s+orders?|order\s+update|any\s+update)(\s+please)?[\s?!.]*$/i;
const WHERE = /^((hi+|hello|hey)[\s,!.]+)?where('?s|\s+is)\s+my\s+(order|food|delivery|parcel)\b/i;
const TRACK_DAYS = 30;
const when = (d: any) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(d));
const ORDER_FIELDS = 'id, order_no, status, payment_status, payment_ref, total_amount, created_at';

function trackWanted(text: string) {
  const t = text.trim();
  return ORDER_NO.test(t) || TRACK.test(t) || WHERE.test(t);
}

// Where an order is, step by step.
function orderSteps(o: any): string {
  if (o.status === 'cancelled') {
    return o.payment_status === 'paid' ? '❌ Cancelled by the shop. As you’ve paid, the shop will refund you.' : '❌ Cancelled by the shop.';
  }
  const paid = o.payment_status === 'paid';
  const done = ['fulfilled', 'closed'].includes(o.status);
  const lines = ['✅ Order received'];
  if (o.payment_ref || paid) lines.push(paid ? '✅ Paid' : '⏳ Waiting for payment');
  lines.push(done ? '✅ Prepared' : o.status === 'processing' ? '⏳ Being prepared' : '◻️ Being prepared');
  lines.push(done ? '✅ Fulfilled' : '◻️ Fulfilled');
  return lines.join('\n');
}
function stepWord(o: any): string {
  if (o.status === 'cancelled') return 'Cancelled';
  if (o.payment_ref && o.payment_status !== 'paid') return 'Waiting for payment';
  return ({ received: 'Received', processing: 'Being prepared', fulfilled: 'Fulfilled', closed: 'Fulfilled' } as any)[o.status] || 'Received';
}

const BOOK_OR_HELP = [WELCOME_BUTTONS[0], WELCOME_BUTTONS[2]];

// One order: its lines, total and where it is. Unpaid with a Pay button
// (a fresh payment page every time, see /pay in phoneOrders.ts); otherwise
// Book new order and Other queries.
async function sendOrderStatus(ctx: BotContext, o: any) {
  const [items]: any = await pool.query('SELECT name_snap, qty, unit_price, line_total FROM order_items WHERE order_id = ? ORDER BY id', [o.id]);
  const cart: CartItem[] = items.map((it: any) => ({ product_id: 0, name: it.name_snap, unit: '', price: Number(it.unit_price), qty: Number(it.qty) }));
  const total = Number(o.total_amount);
  // Delivery and VAT as on the order message (best effort: an older
  // database gives just the total).
  let sums = `*Total: ${money(total)}*`;
  try {
    const [x]: any = await pool.query('SELECT total_amount, delivery_fee, vat_rate, vat_amount, vat_included, vat_breakdown FROM orders WHERE id = ?', [o.id]);
    if (x.length) sums = totalsLines(orderPrice(x[0], cart));
  } catch { /* before migrate_v11 */ }
  const body = fitted(n => `Placed ${when(o.created_at)}\n\n${itemLines(cart, n)}\n\n${sums}\n\n${orderSteps(o)}`);
  const header = `📦 Order ${o.order_no}`;
  let token: string | null = null;
  if (o.payment_ref && o.payment_status !== 'paid' && o.status !== 'cancelled' && publicBase()) {
    try {
      const [t]: any = await pool.query('SELECT receipt_token FROM orders WHERE id = ?', [o.id]);
      token = t[0]?.receipt_token || null;
    } catch { token = null; /* no migrate_v11: no Pay button here */ }
  }
  let wamid: string | null = null;
  let logText = `*${header}*\n${body}`;
  if (token) {
    const url = `${publicBase()}/pay/${token}`;
    logText += `\n\n💳 Pay here: ${url}`;
    const asText = logText;
    try {
      wamid = await sendCtaUrl(ctx.channel, ctx.customerPhone, { header, body, footer: 'Secure payment by Stripe', buttonText: `💳 Pay ${money(total)}`, url });
      keepFallback(wamid, `[merchant ${ctx.merchantId}] The Pay button for ${o.order_no}`, async () => {
        await ctx.logOutbound(asText, await sendText(ctx.channel, ctx.customerPhone, asText));
      });
    } catch (e: any) {
      console.error('❌ Pay button failed, sending the link as text:', e.message);
      wamid = await sendText(ctx.channel, ctx.customerPhone, asText);
    }
  } else {
    wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, BOOK_OR_HELP, { header });
    logText += `\n${BOOK_OR_HELP.map(b => `[${b.title}]`).join(' ')}`;
  }
  await ctx.logOutbound(logText, wamid);
}

// No order number: their one order on the go, straight away; several, a
// list to pick from; none on the go, their recent ones.
async function trackOrders(ctx: BotContext, typed = '') {
  const no = typed.match(ORDER_NO)?.[0]?.toUpperCase();
  if (no) {
    const [r]: any = await pool.query(`SELECT ${ORDER_FIELDS} FROM orders WHERE merchant_id = ? AND customer_id = ? AND order_no = ?`,
      [ctx.merchantId, ctx.customerId, no]);
    if (r.length) { await sendOrderStatus(ctx, r[0]); return; }
    const msg = `I can’t find order *${no}* for this WhatsApp number. Tap 📦 Track order to see your orders.`;
    const btns = [WELCOME_BUTTONS[1], WELCOME_BUTTONS[2]];
    await ctx.logOutbound(`${msg}\n${btns.map(b => `[${b.title}]`).join(' ')}`, await sendButtons(ctx.channel, ctx.customerPhone, msg, btns));
    return;
  }
  const [rows]: any = await pool.query(
    `SELECT ${ORDER_FIELDS} FROM orders
     WHERE merchant_id = ? AND customer_id = ? AND created_at > NOW() - INTERVAL ${TRACK_DAYS} DAY
     ORDER BY created_at DESC, id DESC LIMIT 10`,
    [ctx.merchantId, ctx.customerId]);
  const going = rows.filter((o: any) => ['received', 'processing'].includes(o.status));
  const show = going.length ? going : rows;
  if (!show.length) {
    const msg = `You have no orders with ${(await shopInfo(ctx.merchantId)).name} in the last ${TRACK_DAYS} days. Tap 🛍️ Book new order to start one.`;
    await ctx.logOutbound(`${msg}\n${BOOK_OR_HELP.map(b => `[${b.title}]`).join(' ')}`, await sendButtons(ctx.channel, ctx.customerPhone, msg, BOOK_OR_HELP));
    return;
  }
  if (show.length === 1) { await sendOrderStatus(ctx, show[0]); return; }
  const body = going.length ? `You have ${going.length} orders on the go. Which one would you like to check?` : 'Your recent orders. Which one would you like to check?';
  const wamid = await sendList(ctx.channel, ctx.customerPhone, {
    header: '📦 Your orders', body, buttonLabel: 'Choose an order', footer: 'Tap an order to see where it is',
    sections: [{
      title: going.length ? 'On the go' : 'Recent orders',
      rows: show.map((o: any) => ({ id: `trk:${o.id}`, title: o.order_no, description: `${money(Number(o.total_amount))} · ${stepWord(o)} · ${when(o.created_at)}` })),
    }],
  });
  await ctx.logOutbound(`[Your orders] ${show.map((o: any) => o.order_no).join(', ')}`, wamid);
}

// ── Other queries: chat with the shop, or call it ─────────
async function sendHelp(ctx: BotContext) {
  const info = await shopInfo(ctx.merchantId);
  const msg = `How would you like to get in touch with ${info.name}?`;
  const btns = [{ id: 'w:chat', title: '💬 Chat with us' }, { id: 'w:call', title: '📞 Call us' }, WELCOME_BUTTONS[0]];
  await ctx.logOutbound(`${msg}\n${btns.map(b => `[${b.title}]`).join(' ')}`, await sendButtons(ctx.channel, ctx.customerPhone, msg, btns));
}

// The bot steps aside for a while, so the customer's question reaches the
// shop (the dashboard shows they want to chat) without the bot answering.
// "menu" or "hi" on its own brings the bot back.
async function startChat(ctx: BotContext) {
  await pauseBot(ctx.customerId, CHAT_PAUSE_MINUTES);
  try {
    await pool.query('UPDATE conversation_state SET human_requested_at = NOW() WHERE customer_id = ?', [ctx.customerId]);
  } catch { /* no migrate_v18: the dashboard just has no marker */ }
  const info = await shopInfo(ctx.merchantId);
  const msg = `Sure! Type your question here and ${info.name} will reply as soon as they can. 🙂\n\nTo order instead, reply *menu* any time.`;
  await ctx.logOutbound(msg, await sendText(ctx.channel, ctx.customerPhone, msg));
  ctx.emit('chat:wanted', { customer_id: ctx.customerId, name: ctx.customerName });
  console.log(`💬 [merchant ${ctx.merchantId}] a customer asked to chat: the bot is quiet for them for ${CHAT_PAUSE_MINUTES} minutes`);
}

async function sendCallNumber(ctx: BotContext) {
  const w = await welcomeSettings(ctx.merchantId);
  const info = await shopInfo(ctx.merchantId);
  const num = callNumberText(w?.callNumber || null, ctx.channel.display_number);
  if (num) {
    const msg = `📞 Call ${info.name} on ${num}\n\nTap the number to call.`;
    await ctx.logOutbound(msg, await sendText(ctx.channel, ctx.customerPhone, msg));
    return;
  }
  const msg = `Sorry, ${info.name} hasn’t added a phone number yet. Tap 💬 Chat with us and they’ll reply here.`;
  const btns = [{ id: 'w:chat', title: '💬 Chat with us' }];
  await ctx.logOutbound(`${msg}\n[💬 Chat with us]`, await sendButtons(ctx.channel, ctx.customerPhone, msg, btns));
}

// Did this customer ask to chat (Chat with us) in the last day? Then only
// "menu" or a hello on its own wakes the bot, not "Hi, do you deliver…".
async function chatRequested(customerId: number): Promise<boolean> {
  try {
    const [r]: any = await pool.query(
      'SELECT 1 FROM conversation_state WHERE customer_id = ? AND human_requested_at > NOW() - INTERVAL 1 DAY', [customerId]);
    return r.length > 0;
  } catch {
    return false;
  }
}

// ── entry point: true = bot handled it, false = ordinary chat ─
export async function handleIncomingMessage(ctx: BotContext): Promise<boolean> {
  const message = normaliseTap(ctx.message);
  const { state, data } = await getState(ctx.customerId);
  // Mid-checkout: the next thing they type (or a pin) is their address.
  const waitingForAddress = state === 'ADDR_WAIT' && Date.now() - (data.addrAt || 0) < ADDRESS_WAIT_MS;

  // 0) Is the shop owner handling this conversation themselves?
  // If so the bot stays silent — EXCEPT when the customer explicitly
  // asks for it ("menu"), or is already mid-flow tapping its buttons.
  // Returning true means "handled", which also stops server.ts from
  // sending its fallback hint. Silence has to be total to be useful.
  if (await isBotPaused(ctx.customerId)) {
    const said = message.type === 'text' ? (message.text?.body || '').trim() : '';
    const wakeWord = message.type === 'text' && GREETING.test(said) &&
      (justAsking(said) || !(await chatRequested(ctx.customerId)));
    const midFlow  = message.type === 'interactive' ||
      (waitingForAddress && (message.type === 'text' || message.type === 'location'));
    if (!wakeWord && !midFlow) {
      console.log(`🤫 Bot paused for customer ${ctx.customerId} — shop owner is replying`);
      return true;
    }
    if (wakeWord) await clearPause(ctx.customerId);
  }

  // 1) Interactive replies (card and button taps, list picks)
  if (message.type === 'interactive') {
    const kind = message.interactive?.type;

    // ── Order form submitted: several items picked at once ──
    // (Forms already sitting in chats from before the cards still work.)
    if (kind === 'nfm_reply') {
      let picked: string[] = [];
      try {
        const raw = JSON.parse(message.interactive.nfm_reply?.response_json || '{}');
        const items = raw.items ?? raw.selected ?? [];
        picked = (Array.isArray(items) ? items : [items]).map((x: any) =>
          typeof x === 'string' ? x : String(x?.id ?? x?.value ?? '')
        ).filter(Boolean);
      } catch {
        picked = [];
      }

      if (!picked.length) {
        const msg = 'Nothing was selected. Reply *menu* to see our products.';
        const wamid = await sendText(ctx.channel, ctx.customerPhone, msg);
        await ctx.logOutbound(msg, wamid);
        return true;
      }

      const [rows]: any = await pool.query(
        `SELECT p.id, p.name, p.unit, p.price, par.name AS parent_name
         FROM products p
         LEFT JOIN products par ON par.id = p.parent_id
         WHERE p.merchant_id = ? AND p.active = 1 AND p.id IN (?)
         ORDER BY p.sort_order, p.id`,
        [ctx.merchantId, picked]
      );

      data.queue = rows.map((r: any) => ({
        product_id: r.id,
        name: r.parent_name ? `${r.parent_name} — ${r.name}` : r.name,
        unit: r.unit,
        price: Number(r.price),
      }));

      const n = data.queue.length;
      const intro = `✅ ${n} item${n > 1 ? 's' : ''} selected. Let’s get the quantities.`;
      const wamid = await sendText(ctx.channel, ctx.customerPhone, intro);
      await ctx.logOutbound(intro, wamid);

      await askNextQuantity(ctx, data);
      return true;
    }

    // ── A pick from the list menu ──
    if (kind === 'list_reply') {
      const rowId: string = message.interactive.list_reply?.id || '';
      if (rowId.startsWith('page_')) {
        await sendCatalog(ctx, Number(rowId.slice(5)) || 1);
        return true;
      }
      if (rowId.startsWith('prod_')) {
        await showDetails(ctx, data, Number(rowId.slice(5)));
        return true;
      }
      // ── the new menu's lists: sections, popular, more items, "which one?" ──
      if (rowId.startsWith('sec:')) { await sendSectionCards(ctx, data, rowId.slice(4)); return true; }
      if (rowId.startsWith('secs:')) { await sendSections(ctx, data, Number(rowId.slice(5)) || 1); return true; }
      if (rowId === 'popular') { await sendPopular(ctx, data); return true; }
      // ── an order picked from Track order's list (the customer's own only) ──
      if (rowId.startsWith('trk:')) {
        const [r]: any = await pool.query(`SELECT ${ORDER_FIELDS} FROM orders WHERE id = ? AND merchant_id = ? AND customer_id = ?`,
          [Number(rowId.slice(4)) || 0, ctx.merchantId, ctx.customerId]);
        if (r.length) await sendOrderStatus(ctx, r[0]);
        else await trackOrders(ctx);
        return true;
      }
      if (rowId.startsWith('mlist:')) {
        const [, pg, ...what] = rowId.split(':');
        await listFor(ctx, data, what.join(':'), Number(pg) || 1);
        return true;
      }
      if (rowId.startsWith('pick:')) {
        const [, pid, n] = rowId.split(':');
        const qty = Number(n);
        const item = await findItem(ctx.merchantId, Number(pid));
        if (!item) { await itemGone(ctx); return true; }
        if (!Number.isInteger(qty) || qty < 1 || qty > 9999) return true;
        await addCounted(ctx, data, { product_id: item.id, name: item.name, unit: item.unit, price: item.price }, qty);
        return true;
      }
      return true;
    }

    if (kind === 'button_reply') {
      const btnId: string = message.interactive.button_reply?.id || '';

      // ── The welcome's buttons, and Other queries' (migrate_v18) ──
      if (btnId === 'w:order') {
        await clearPause(ctx.customerId); // after Chat with us: they'd rather order now
        data.pending = null;
        data.queue = [];
        await setState(ctx.customerId, data.cart.length > 0 ? 'CART' : 'IDLE', data);
        await sendMenu(ctx, data, 1, false); // the welcome above already showed the logo
        return true;
      }
      if (btnId === 'w:track') { await trackOrders(ctx); return true; }
      if (btnId === 'w:help') { await sendHelp(ctx); return true; }
      if (btnId === 'w:chat') { await startChat(ctx); return true; }
      if (btnId === 'w:call') { await sendCallNumber(ctx); return true; }

      // ── On a card: 🛒 Add, or ℹ️ Details (the same, with the photo) ──
      if (btnId.startsWith('info:')) {
        await showDetails(ctx, data, Number(btnId.slice(5)));
        return true;
      }
      if (btnId.startsWith('add:')) {
        const item = await findItem(ctx.merchantId, Number(btnId.slice(4)));
        if (!item) await itemGone(ctx);
        else await askQuantity(ctx, data, item, false);
        return true;
      }

      // ── A quantity button: qty:<product id>:<how many> ──
      // The id travels with the button, so an older prompt still adds
      // the product it was showing.
      if (btnId.startsWith('qty:')) {
        const [, pid, n] = btnId.split(':');
        const qty = Number(n);
        const item = await findItem(ctx.merchantId, Number(pid));
        if (!item) {
          await itemGone(ctx);
          return true;
        }
        if (!Number.isInteger(qty) || qty < 1 || qty > 9999) return true;
        await addCounted(ctx, data, { product_id: item.id, name: item.name, unit: item.unit, price: item.price }, qty);
        return true;
      }

      // ── The board's buttons, and those under a section's cards (new menu) ──
      if (btnId === 'menu:start') { await sendSections(ctx, data); return true; }
      if (btnId === 'menu:popular') { await sendPopular(ctx, data); return true; }
      if (btnId === 'menu:again') { await orderAgain(ctx, data); return true; }
      if (btnId.startsWith('secp:')) {
        const m = btnId.match(/^secp:(\d+):([\s\S]*)$/);
        if (m) await sendSectionCards(ctx, data, m[2], Number(m[1]) || 1);
        return true;
      }
      if (btnId.startsWith('secl:') || btnId === 'poplist') { await listFor(ctx, data, btnId, 1); return true; }

      // ── Under the cards: the same menu as a list, the basket, next page ──
      if (btnId === 'menu:list') {
        const known = newMenuWanted() ? await menuFor(ctx.merchantId) : null;
        if (known?.menu.v16) await listFor(ctx, data, 'all', 1);
        else await sendCatalog(ctx, 1, false);
        return true;
      }
      if (btnId === 'menu:basket') {
        if (data.cart.length > 0) {
          data.pending = null;
          await setState(ctx.customerId, 'CART', data); // also leaves the address step
          await sendCartReview(ctx, data);
        } else {
          await sendMenu(ctx, data);
        }
        return true;
      }
      if (btnId.startsWith('menu:')) {
        await sendMenu(ctx, data, Number(btnId.slice(5)) || 1);
        return true;
      }

      if (btnId === 'cart_add') {
        data.pending = null;
        data.queue = [];
        await setState(ctx.customerId, 'CART', data);
        await sendMoreMenu(ctx, data);
        return true;
      }
      if (btnId === 'cart_confirm') {
        if (data.cart.length === 0) {
          await sendMenu(ctx, data);
          return true;
        }
        // Checked here too, not only when the buttons were drawn: an old
        // basket message keeps its Place order button, and the shop may
        // have raised its minimum since.
        const rules = await getOrderRules(ctx.merchantId);
        // Something may have sold out since it went in the basket.
        const short = await shortages(ctx.merchantId, data.cart);
        if (short) {
          await fitBasket(ctx, data, short, rules);
          return true;
        }
        if (!priceBasket(data.cart, rules).meetsMinimum) {
          await sendCartReview(ctx, data, rules);
          return true;
        }
        await askAddress(ctx, data); // the order is placed once they confirm where it goes
        return true;
      }

      // ── Delivery address: ✅ Deliver here / ✏️ Change address ──
      if (btnId.startsWith('addr_ok')) {
        if (data.cart.length === 0) {
          await sendMenu(ctx, data);
          return true;
        }
        if (state !== 'ADDR_WAIT' || !data.address) {
          await askAddress(ctx, data); // an old button: start the address step again
          return true;
        }
        if (btnId !== addressButtonId(data.address)) {
          await confirmAddress(ctx, data); // the address has changed since that button
          return true;
        }
        await placeOrder(ctx, data);
        return true;
      }
      if (btnId === 'addr_new') {
        if (data.cart.length === 0) {
          await sendMenu(ctx, data);
          return true;
        }
        await askAddress(ctx, data, false);
        return true;
      }
      if (btnId === 'cart_cancel') {
        await setState(ctx.customerId, 'IDLE', { cart: [], pending: null, queue: [] });
        const bye = 'Basket cleared. Reply *menu* any time to start a new order.';
        const wamid = await sendText(ctx.channel, ctx.customerPhone, bye);
        await ctx.logOutbound(bye, wamid);
        return true;
      }
      return true;
    }
    return true;
  }

  // 2) Text messages
  if (message.type === 'text') {
    const text: string = (message.text?.body || '').trim();
    // "menu" while a quantity is being asked opens the menu; it isn't a
    // wrong answer. ("order 5" has a number in it, so that's a quantity.)
    const wantsMenu = GREETING.test(text) && !/\d/.test(text);
    // "track", "where is my order?", or an order number (migrate_v18 or not)
    const tracking = trackWanted(text);

    if (state === 'QTY_WAIT' && data.pending && !wantsMenu && !tracking) {
      // "2", "two", "x3": that many of it
      const q = quantityOnly(text);
      if (q) {
        await addCounted(ctx, data, data.pending, q);
        return true;
      }
      // A whole order, or another dish, typed instead (new menu)
      if (newMenuWanted() && /[a-z]{3,}/i.test(text) && await typed(ctx, data, text)) return true;
      const qty = parseInt(text.replace(/\D/g, ''), 10);
      if (!qty || qty < 1 || qty > 9999) {
        const ask = `Sorry — please tap a number, or reply with one, for *${data.pending.name}*, e.g. *2*`;
        const wamid = await sendText(ctx.channel, ctx.customerPhone, ask);
        await ctx.logOutbound(ask, wamid);
        return true;
      }
      // (More items queued from an order form? addCounted asks the next one.)
      await addCounted(ctx, data, data.pending, qty);
      return true;
    }

    // Checkout: this is their address ("menu" still opens the menu).
    if (waitingForAddress && !wantsMenu && !ORDER_NO.test(text)) {
      await takeAddress(ctx, data, text);
      return true;
    }

    if (tracking) {
      await trackOrders(ctx, text);
      return true;
    }

    // An order, a dish or a section, typed (new menu): "2 samosa, 1 lassi"
    if (newMenuWanted() && !justAsking(text) && await typed(ctx, data, text)) return true;

    if ((GREETING.test(text) || HELLO.test(text)) && await greet(ctx, data, text)) return true;

    if ((state === 'CART' || state === 'ADDR_WAIT') && data.cart.length > 0) {
      const nudge = `You have ${data.cart.length} item(s) in your basket (${money(cartTotal(data.cart))}). Tap a button above, or reply *menu* to add more.`;
      const wamid = await sendText(ctx.channel, ctx.customerPhone, nudge);
      await ctx.logOutbound(nudge, wamid);
      return true;
    }

    return false; // ordinary chat — merchant handles it
  }

  // 3) A location pin: part of the address while we're asking for one,
  // otherwise just a message for the shop.
  if (message.type === 'location' && waitingForAddress) {
    await takePin(ctx, data, message.location);
    return true;
  }

  return false;
}
