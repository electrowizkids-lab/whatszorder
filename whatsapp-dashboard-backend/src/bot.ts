// src/bot.ts — the ordering bot
// ─────────────────────────────────────────────────────────────
// Flow: "hi" / "menu" ─▶ swipeable photo cards (🛒 Add · ℹ️ Details)
// ─▶ How many? [1] [2] [5] or a typed number ─▶ basket (Add more ·
// Place order · Cancel) ─▶ order saved ➜ a "💳 Pay £X" button when
// the shop has Stripe connected ➜ Stripe's webhook marks it PAID.
// The classic list menu is always one tap away, and it is what goes
// out whenever the cards can't be sent.
// ─────────────────────────────────────────────────────────────
import pool from './db';
import { Channel, sendText, sendList, sendButtons, ListSection, sendCarousel, sendCtaUrl, MediaRef } from './wa';
import { createCheckoutForMerchant } from './stripe';
import { productCardUrl } from './cards';

const GREETING = /^(hi|hii+|hello|hey|namaste|namaskar|menu|order|start|catalog|catalogue)\b/i;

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

type CartItem = { product_id: number; name: string; unit: string; price: number; qty: number };
type BotState = {
  cart: CartItem[];
  pending: Omit<CartItem, 'qty'> | null;
  // Items picked in the Flow that still need a quantity, asked one by one
  queue?: Omit<CartItem, 'qty'>[];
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

  const entries: { section: string; row: { id: string; title: string; description: string } }[] = [];
  for (const t of tops) {
    const kids = kidsBy[t.id] || [];
    if (kids.length) {
      for (const k of kids) {
        entries.push({
          section: t.name,
          row: { id: `prod_${k.id}`, title: k.name, description: priceLine(k.price, k.unit) },
        });
      }
    } else {
      entries.push({
        section: '\ud83d\uded2 Menu',
        row: { id: `prod_${t.id}`, title: t.name, description: priceLine(t.price, t.unit) },
      });
    }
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

type Sellable = { id: number; name: string; price: number; unit: string; photo: string | null };

// Everything a customer can order, in the dashboard's order: products
// with options become one card per option ("Palm Plate — 10″").
async function loadSellables(merchantId: number): Promise<Sellable[]> {
  const [rows]: any = await pool.query(
    `SELECT id, parent_id, name, unit, price, image_url FROM products
     WHERE merchant_id = ? AND active = 1
     ORDER BY sort_order, id`,
    [merchantId]
  );
  const kidsBy: Record<number, any[]> = {};
  for (const r of rows) if (r.parent_id) (kidsBy[r.parent_id] ||= []).push(r);
  const out: Sellable[] = [];
  for (const t of rows.filter((r: any) => !r.parent_id)) {
    const kids = kidsBy[t.id] || [];
    if (kids.length) {
      for (const k of kids) out.push({ id: k.id, name: `${t.name} — ${k.name}`, price: Number(k.price), unit: k.unit, photo: k.image_url || t.image_url || null });
    } else {
      out.push({ id: t.id, name: t.name, price: Number(t.price), unit: t.unit, photo: t.image_url || null });
    }
  }
  return out;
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

// The picture for a product: its photo, or a card drawn by cards.ts.
// Throws when neither is possible, which sends the caller to its plan B.
function cardImage(item: Sellable, shop: string): MediaRef {
  if (item.photo) return { link: cardPhoto(item.photo) };
  return { link: productCardUrl({ shop, name: item.name, price: money(item.price), unit: item.unit }) };
}

// ── When WhatsApp can't deliver a rich message ──────────────
// Cards and pictures are accepted at once and downloaded by WhatsApp a
// moment later. If a picture can't be fetched, or the customer's app
// can't show the message, a "failed" status arrives on the webhook
// instead, and server.ts hands it to sendFallbackFor. Each such message
// keeps a plain alternative here for 15 minutes.
const FALLBACK_MS = 15 * 60 * 1000;
const fallbacks = new Map<string, { at: number; what: string; run: () => Promise<void> }>();

function keepFallback(wamid: string | null, what: string, run: () => Promise<void>) {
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

// The product prompt: name, price and quantity buttons 1 / 2 / 5. With
// withPhoto (ℹ️ Details, list picks) the product's picture sits on top.
// The number buttons carry the product id, so tapping an old prompt
// later still adds the right product.
async function askQuantity(ctx: BotContext, data: BotState, item: Sellable, withPhoto: boolean, extra = '') {
  data.pending = { product_id: item.id, name: item.name, unit: item.unit, price: item.price };
  await setState(ctx.customerId, 'QTY_WAIT', data);
  const body =
    `*${item.name}*\n${priceLine(item.price, item.unit)}\n\n` +
    `How many would you like? Tap a number, or type one.` +
    (extra ? `\n\n${extra}` : '');
  const buttons = QTY_CHOICES.map(n => ({ id: `qty:${item.id}:${n}`, title: String(n) }));
  const plain = () => sendButtons(ctx.channel, ctx.customerPhone, body, buttons);
  const label = `[How many?] ${item.name} · ${money(item.price)}`;

  let wamid: string | null = null;
  let sent = false;
  if (withPhoto) {
    try {
      const header = cardImage(item, item.photo ? '' : await shopName(ctx.merchantId));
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

async function sendMenu(ctx: BotContext, data: BotState, page = 1) {
  if (process.env.MENU_CARDS === 'off') {
    await sendCatalog(ctx);
    return;
  }
  const items = await loadSellables(ctx.merchantId);
  if (items.length === 0) {
    const msg = 'Our catalog is being set up. Please check back soon!';
    const wamid = await sendText(ctx.channel, ctx.customerPhone, msg);
    await ctx.logOutbound(msg, wamid);
    return;
  }
  const shop = await shopName(ctx.merchantId);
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
      image: cardImage(it, shop),
      text: `*${clip(it.name, 100)}*\n${priceLine(it.price, it.unit)}`,
      buttons: [
        { id: `add:${it.id}`, title: '🛒 Add' },
        { id: `info:${it.id}`, title: 'ℹ️ Details' },
      ],
    }));
    const body = [
      `🛍️ *${shop}*`,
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
const money = (n: number) => '\u00A3' + Number(n || 0).toFixed(2);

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

function itemLines(cart: CartItem[]): string {
  const lines = cart.slice(0, BASKET_MAX_LINES)
    .map(c => `• ${c.qty} × ${clip(c.name, 60)} — ${money(c.qty * c.price)}`);
  if (cart.length > BASKET_MAX_LINES) lines.push(`• …and ${cart.length - BASKET_MAX_LINES} more`);
  return lines.join('\n');
}

// Subtotal and Delivery only appear when the shop charges delivery.
function totalsLines(price: BasketPrice, totalLabel = 'Total'): string {
  const lines: string[] = [];
  if (price.delivery > 0 || price.freeDelivery) {
    lines.push(`Subtotal: ${money(price.subtotal)}`);
    lines.push(`Delivery: ${price.freeDelivery ? 'FREE' : money(price.delivery)}`);
  }
  lines.push(`*${totalLabel}: ${money(price.total)}*`);
  return lines.join('\n');
}

// ── minimum order + delivery charge ─────────────────────────
// Each merchant sets these in Settings. 0 / blank means "off", and
// that's the default, so nobody's bot changes until they choose to.
// Sums are done in whole pence: 0.1 + 0.2 isn't 0.3 in floating
// point, and "add £0.00 more" is not a message to send a customer.
type OrderRules = { min_order: number; delivery_fee: number; free_over: number | null };
const NO_RULES: OrderRules = { min_order: 0, delivery_fee: 0, free_over: null };

async function getOrderRules(merchantId: number): Promise<OrderRules> {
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

type BasketPrice = {
  subtotal: number;       // items only, £
  delivery: number;       // £ charged for delivery (0 when free or off)
  total: number;          // what the customer pays, £
  meetsMinimum: boolean;
  shortfall: number;      // £ still needed to reach the minimum
  freeDelivery: boolean;  // delivery waived because of the threshold
  toFreeDelivery: number; // £ more that would make delivery free (0 = n/a)
};

export function priceBasket(cart: CartItem[], rules: OrderRules): BasketPrice {
  const sub = cart.reduce((s, c) => s + pence(c.price) * c.qty, 0);
  const min = pence(rules.min_order);
  const fee = pence(rules.delivery_fee);
  const freeAt = rules.free_over ? pence(rules.free_over) : 0;
  const freeDelivery = fee > 0 && freeAt > 0 && sub >= freeAt;
  const delivery = freeDelivery ? 0 : fee;
  return {
    subtotal: sub / 100,
    delivery: delivery / 100,
    total: (sub + delivery) / 100,
    meetsMinimum: sub >= min,
    shortfall: Math.max(0, min - sub) / 100,
    freeDelivery,
    toFreeDelivery: fee > 0 && freeAt > 0 && !freeDelivery ? (freeAt - sub) / 100 : 0,
  };
}

// The line under the price list — nobody should meet the minimum
// for the first time at the checkout.
function rulesNote(r: OrderRules) {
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

async function sendCartReview(ctx: BotContext, data: BotState, known?: OrderRules) {
  const rules = known || await getOrderRules(ctx.merchantId);
  const price = priceBasket(data.cart, rules);

  // Below the shop's minimum there is no Place order button at all,
  // just how much more to add. (cart_confirm checks again by itself:
  // an older basket message still has its button.)
  if (!price.meetsMinimum) {
    // Items only: delivery doesn't count towards the minimum, so it
    // stays off this message and "add £X more" is easy to follow.
    const fee = rules.delivery_fee > 0;
    const body =
      `${itemLines(data.cart)}\n\n*${fee ? 'Subtotal' : 'Total'}: ${money(price.subtotal)}*\n\n` +
      `Our minimum order is *${money(rules.min_order)}*${fee ? ' before delivery' : ''}. ` +
      `Add *${money(price.shortfall)}* more to place your order.`;
    const wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, [
      { id: 'cart_add', title: 'Add more' },
      { id: 'cart_cancel', title: 'Cancel' },
    ], { header: '🧺 Your basket' });
    await ctx.logOutbound(`[Basket] ${cartLines(data.cart)} - ${money(price.subtotal)}, under the ${money(rules.min_order)} minimum`, wamid);
    return;
  }

  const body =
    `${itemLines(data.cart)}\n\n${totalsLines(price)}` +
    (price.toFreeDelivery > 0 ? `\n\n🚚 Add ${money(price.toFreeDelivery)} more for *free delivery*.` : '') +
    `\n\nReady to place the order?`;
  const wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, [
    { id: 'cart_add', title: 'Add more' },
    { id: 'cart_confirm', title: 'Place order' },
    { id: 'cart_cancel', title: 'Cancel' },
  ], { header: '🧺 Your basket' });
  const incl = price.delivery > 0 ? ` incl. ${money(price.delivery)} delivery` : '';
  await ctx.logOutbound(`[Basket] ${cartLines(data.cart)} - total ${money(price.total)}${incl}`, wamid);
}

async function createOrder(ctx: BotContext, data: BotState, rules: OrderRules) {
  const price = priceBasket(data.cart, rules);
  const total = price.total; // items + delivery: what the customer pays
  const orderNo = `WZ${ctx.merchantId}-${Date.now().toString(36).toUpperCase()}`;

  const [orderResult]: any = await pool.query(
    `INSERT INTO orders (merchant_id, customer_id, order_no, total_amount, status, payment_status)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [ctx.merchantId, ctx.customerId, orderNo, total, 'received', 'unpaid']
  );
  const orderId = orderResult.insertId;

  // Its own statement on purpose: with no delivery charge it never
  // runs, so ordering keeps working on a database without migrate_v8.
  if (price.delivery > 0) {
    await pool.query('UPDATE orders SET delivery_fee = ? WHERE id = ?', [price.delivery, orderId]);
  }

  for (const item of data.cart) {
    await pool.query(
      `INSERT INTO order_items (order_id, product_id, name_snap, qty, unit_price, line_total)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [orderId, item.product_id, item.name, item.qty, item.price, item.qty * item.price]
    );
  }

  // ── Payment link (Stripe) — delivery is its own line at checkout ──
  const payItems = data.cart.map(c => ({ name: c.name, qty: c.qty, price: c.price }));
  if (price.delivery > 0) payItems.push({ name: 'Delivery', qty: 1, price: price.delivery });
  const link = await createCheckoutForMerchant(ctx.merchantId, {
    orderNo, orderId,
    items: payItems,
    customerPhone: ctx.customerPhone,
  });

  let wamid: string | null = null;
  let logText: string;
  if (link) {
    await pool.query('UPDATE orders SET payment_ref = ? WHERE id = ?', [link.id, orderId]);
    // A "Pay £X" button instead of a long link. If WhatsApp won't take
    // the button for any reason, the link goes out as plain text.
    const body =
      `${itemLines(data.cart)}\n\n${totalsLines(price, 'To pay')}\n\n` +
      `Your order is confirmed as soon as payment goes through.`;
    logText = `🧾 *Order ${orderNo}*\n\n${body}\n\n💳 Pay here: ${link.url}`;
    const asText = logText;
    let sent = false;
    try {
      wamid = await sendCtaUrl(ctx.channel, ctx.customerPhone, {
        header: `🧾 Order ${orderNo}`,
        body,
        footer: 'Secure payment by Stripe',
        buttonText: `💳 Pay ${money(total)}`,
        url: link.url,
      });
      sent = true;
      keepFallback(wamid, `[merchant ${ctx.merchantId}] The Pay button for ${orderNo}`, async () => {
        await ctx.logOutbound(asText, await sendText(ctx.channel, ctx.customerPhone, asText));
      });
    } catch (e: any) {
      console.error('❌ Pay button failed, sending the link as text:', e.message);
    }
    if (!sent) wamid = await sendText(ctx.channel, ctx.customerPhone, logText);
  } else {
    logText =
      `✅ *Order confirmed*\nOrder no: *${orderNo}*\n\n` +
      `${itemLines(data.cart)}\n\n${totalsLines(price)}\n\n` +
      `We’ll keep you posted as it’s prepared. Thank you!`;
    wamid = await sendText(ctx.channel, ctx.customerPhone, logText);
  }
  await ctx.logOutbound(logText, wamid);

  // Tell the merchant's dashboard, instantly.
  ctx.emit('order:new', {
    id: orderId, order_no: orderNo, customer_id: ctx.customerId,
    total_amount: total, delivery_fee: price.delivery,
    status: 'received', payment_status: 'unpaid',
    payment_link: link?.url || null,
    items: data.cart,
  });

  const incl = price.delivery > 0 ? ` incl. ${money(price.delivery)} delivery` : '';
  console.log(`🧾 [merchant ${ctx.merchantId}] ORDER ${orderNo} — ${money(total)}${incl} (${data.cart.length} items)${link ? ' + payment link' : ''}`);
}

// ── entry point: true = bot handled it, false = ordinary chat ─
export async function handleIncomingMessage(ctx: BotContext): Promise<boolean> {
  const message = normaliseTap(ctx.message);
  const { state, data } = await getState(ctx.customerId);

  // 0) Is the shop owner handling this conversation themselves?
  // If so the bot stays silent — EXCEPT when the customer explicitly
  // asks for it ("menu"), or is already mid-flow tapping its buttons.
  // Returning true means "handled", which also stops server.ts from
  // sending its fallback hint. Silence has to be total to be useful.
  if (await isBotPaused(ctx.customerId)) {
    const wakeWord = message.type === 'text' && GREETING.test((message.text?.body || '').trim());
    const midFlow  = message.type === 'interactive';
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
        const item = await findItem(ctx.merchantId, Number(rowId.slice(5)));
        if (!item) await itemGone(ctx);
        else await askQuantity(ctx, data, item, true);
        return true;
      }
      return true;
    }

    if (kind === 'button_reply') {
      const btnId: string = message.interactive.button_reply?.id || '';

      // ── On a card: 🛒 Add, or ℹ️ Details (the same, with the photo) ──
      if (btnId.startsWith('add:') || btnId.startsWith('info:')) {
        const item = await findItem(ctx.merchantId, Number(btnId.slice(btnId.indexOf(':') + 1)));
        if (!item) await itemGone(ctx);
        else await askQuantity(ctx, data, item, btnId.startsWith('info:'));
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
        addToCart(data, { product_id: item.id, name: item.name, unit: item.unit, price: item.price }, qty);
        data.pending = null;
        if ((data.queue || []).length > 0) {
          await askNextQuantity(ctx, data);
          return true;
        }
        await setState(ctx.customerId, 'CART', data);
        await sendCartReview(ctx, data);
        return true;
      }

      // ── Under the cards: the same menu as a list, the basket, next page ──
      if (btnId === 'menu:list') {
        await sendCatalog(ctx, 1, false);
        return true;
      }
      if (btnId === 'menu:basket') {
        if (data.cart.length > 0) await sendCartReview(ctx, data);
        else await sendMenu(ctx, data);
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
        await sendMenu(ctx, data);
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
        if (!priceBasket(data.cart, rules).meetsMinimum) {
          await sendCartReview(ctx, data, rules);
          return true;
        }
        await createOrder(ctx, data, rules);
        await setState(ctx.customerId, 'IDLE', { cart: [], pending: null, queue: [] });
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

    if (state === 'QTY_WAIT' && data.pending && !wantsMenu) {
      const qty = parseInt(text.replace(/\D/g, ''), 10);
      if (!qty || qty < 1 || qty > 9999) {
        const ask = `Sorry — please tap a number, or reply with one, for *${data.pending.name}*, e.g. *2*`;
        const wamid = await sendText(ctx.channel, ctx.customerPhone, ask);
        await ctx.logOutbound(ask, wamid);
        return true;
      }
      addToCart(data, data.pending, qty);
      data.pending = null;

      // More items queued from an order form? Ask the next one.
      if ((data.queue || []).length > 0) {
        await askNextQuantity(ctx, data);
        return true;
      }

      await setState(ctx.customerId, 'CART', data);
      await sendCartReview(ctx, data);
      return true;
    }

    if (GREETING.test(text)) {
      // State first: a one-product shop's menu is a quantity question,
      // and that sets the state itself.
      data.pending = null;
      data.queue = [];
      await setState(ctx.customerId, data.cart.length > 0 ? 'CART' : 'IDLE', data);
      await sendMenu(ctx, data);
      return true;
    }

    if (state === 'CART' && data.cart.length > 0) {
      const nudge = `You have ${data.cart.length} item(s) in your basket (${money(cartTotal(data.cart))}). Tap a button above, or reply *menu* to add more.`;
      const wamid = await sendText(ctx.channel, ctx.customerPhone, nudge);
      await ctx.logOutbound(nudge, wamid);
      return true;
    }

    return false; // ordinary chat — merchant handles it
  }

  return false;
}
