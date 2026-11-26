// src/bot.ts — the ordering bot (Phase 2 + Razorpay payment links)
// ─────────────────────────────────────────────────────────────
// Flow: IDLE ─"hi/menu"─▶ catalog ─tap item─▶ QTY_WAIT ─number─▶
// CART (buttons) ─Confirm─▶ order created ➜ payment link sent
// (when Razorpay keys are configured) ➜ webhook marks it PAID.
// Without Razorpay keys, orders confirm exactly as before.
// ─────────────────────────────────────────────────────────────
import pool from './db';
import { Channel, sendText, sendList, sendButtons, sendImage, sendFlow, ListSection, flowOwnerWaba } from './wa';
import { createCheckoutForMerchant } from './stripe';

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

async function sendCatalog(ctx: BotContext, page = 1) {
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
          row: { id: `prod_${k.id}`, title: k.name, description: `${money(k.price)} \u00B7 ${k.unit}` },
        });
      }
    } else {
      entries.push({
        section: '\ud83d\uded2 Menu',
        row: { id: `prod_${t.id}`, title: t.name, description: `${money(t.price)} \u00B7 ${t.unit}` },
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

  // Page 1 gets the scannable price-list card first
  if (p === 1) {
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

// ── money + receipt formatting ─────────────────────────────
// WhatsApp renders text between triple backticks in a monospace
// font, which lets us align prices into a real receipt column.
const money = (n: number) => '\u00A3' + Number(n || 0).toFixed(2);

function cartTotal(cart: CartItem[]) {
  return cart.reduce((s, c) => s + c.qty * c.price, 0);
}

const W = 30; // safe monospace width on a phone

function padRow(label: string, amount: string) {
  const room = W - amount.length - 1;
  const lbl = label.length > room ? label.slice(0, room - 1) + '.' : label;
  return lbl + ' '.repeat(Math.max(1, W - lbl.length - amount.length)) + amount;
}

// A monospace receipt block: aligned item lines, rule, total.
// When the shop charges delivery, Subtotal and Delivery lines sit
// above the total so the customer sees exactly what they pay for.
function receipt(cart: CartItem[], totalLabel = 'TOTAL', price?: BasketPrice) {
  const rows = cart.map(c => padRow(`${c.qty} x ${c.name}`, money(c.qty * c.price)));
  const rule = '-'.repeat(W);
  const extra: string[] = [];
  if (price && (price.delivery > 0 || price.freeDelivery)) {
    extra.push(padRow('Subtotal', money(price.subtotal)));
    extra.push(padRow('Delivery', price.freeDelivery ? 'FREE' : money(price.delivery)));
  }
  const tot = padRow(totalLabel, money(price ? price.total : cartTotal(cart)));
  return '```' + rows.join('\n') + '\n' + rule + '\n' + [...extra, tot].join('\n') + '```';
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

// Plain one-line summary for the dashboard chat log
// ── Multi-select menu via WhatsApp Flows ────────────────────
// Falls back to the tappable list if no flow is configured.
const FLOW_ID = process.env.WHATSAPP_FLOW_ID;
const FLOW_SCREEN = process.env.WHATSAPP_FLOW_SCREEN || 'ORDER';
const FLOW_MAX = 20; // CheckboxGroup limit

async function sendFlowMenu(ctx: BotContext): Promise<boolean> {
  if (!FLOW_ID) return false;

  // The form belongs to the WhatsApp account it was built in, and Meta
  // refuses it from any other account's number (#131009). Shops in any
  // other account go straight to the product list, with no failed call.
  const owner = await flowOwnerWaba(FLOW_ID);
  if (!owner || String(ctx.channel.waba_id || '') !== owner) return false;

  const [rows]: any = await pool.query(
    `SELECT p.id, p.name, p.unit, p.price, par.name AS parent_name
     FROM products p
     LEFT JOIN products par ON par.id = p.parent_id
     WHERE p.merchant_id = ? AND p.active = 1
       AND (p.parent_id IS NOT NULL
            OR NOT EXISTS (SELECT 1 FROM products k
                           WHERE k.parent_id = p.id AND k.active = 1))
     ORDER BY p.sort_order, p.id
     LIMIT ?`,
    [ctx.merchantId, FLOW_MAX]
  );
  if (rows.length < 2) return false; // CheckboxGroup needs at least 2

  const [mrows]: any = await pool.query('SELECT business_name FROM merchants WHERE id = ?', [ctx.merchantId]);
  const business = (mrows[0]?.business_name || 'Our shop').slice(0, 40);

  const products = rows.map((r: any) => ({
    id: String(r.id),
    title: (r.parent_name ? `${r.parent_name} \u2014 ${r.name}` : r.name).slice(0, 80),
    description: `${money(r.price)} \u00B7 ${r.unit}`.slice(0, 300),
  }));

  try {
    const wamid = await sendFlow(ctx.channel, ctx.customerPhone, {
      flowId: FLOW_ID,
      flowToken: `c${ctx.customerId}-${Date.now()}`,
      header: business,
      // plus the shop's minimum order / delivery line, when it has one
      body: ['Tick everything you need, then tap Continue. We\u2019ll ask how many of each.',
             rulesNote(await getOrderRules(ctx.merchantId))].filter(Boolean).join('\n\n'),
      footer: 'Choose as many as you like',
      cta: 'Start order',
      screen: FLOW_SCREEN,
      data: { products },
    });
    await ctx.logOutbound('[Sent order form]', wamid);
    return true;
  } catch (e: any) {
    console.error('\u274c Flow send failed, falling back to list:', e.message);
    return false;
  }
}

// Ask for the next queued item's quantity, or review the basket if done.
async function askNextQuantity(ctx: BotContext, data: BotState) {
  const next = (data.queue || []).shift();
  if (!next) {
    data.pending = null;
    await setState(ctx.customerId, 'CART', data);
    await sendCartReview(ctx, data);
    return;
  }
  data.pending = next;
  await setState(ctx.customerId, 'QTY_WAIT', data);
  const left = (data.queue || []).length;
  const ask =
    `*${next.name}*\n${money(next.price)} \u00B7 ${next.unit}\n\n` +
    `How many would you like? Reply with a number, e.g. *2*` +
    (left > 0 ? `\n\n_${left} more item${left > 1 ? 's' : ''} after this_` : '');
  const wamid = await sendText(ctx.channel, ctx.customerPhone, ask);
  await ctx.logOutbound(ask, wamid);
}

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
      `\ud83e\uddfa *Your basket*\n\n` +
      receipt(data.cart, fee ? 'SUBTOTAL' : 'TOTAL') +
      `\n\nOur minimum order is *${money(rules.min_order)}*${fee ? ' before delivery' : ''}. ` +
      `Add *${money(price.shortfall)}* more to place your order.`;
    const wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, [
      { id: 'cart_add', title: 'Add more' },
      { id: 'cart_cancel', title: 'Cancel' },
    ]);
    await ctx.logOutbound(`[Basket] ${cartLines(data.cart)} - ${money(price.subtotal)}, under the ${money(rules.min_order)} minimum`, wamid);
    return;
  }

  const body =
    `\ud83e\uddfa *Your basket*\n\n` +
    receipt(data.cart, 'TOTAL', price) +
    (price.toFreeDelivery > 0 ? `\n\n\ud83d\ude9a Add ${money(price.toFreeDelivery)} more for *free delivery*.` : '') +
    `\n\nReady to place the order?`;
  const wamid = await sendButtons(ctx.channel, ctx.customerPhone, body, [
    { id: 'cart_add', title: 'Add more' },
    { id: 'cart_confirm', title: 'Place order' },
    { id: 'cart_cancel', title: 'Cancel' },
  ]);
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

  let confirmText: string;
  if (link) {
    await pool.query('UPDATE orders SET payment_ref = ? WHERE id = ?', [link.id, orderId]);
    confirmText =
      `\ud83e\uddfe *Order ${orderNo}*\n\n` +
      receipt(data.cart, 'TO PAY', price) +
      `\n\n\ud83d\udcb3 *Pay securely here*\n${link.url}\n\n` +
      `Your order is confirmed the moment payment clears.`;
  } else {
    confirmText =
      `\u2705 *Order confirmed*\n\nOrder no: *${orderNo}*\n\n` +
      receipt(data.cart, 'TOTAL', price) +
      `\n\nWe\u2019ll keep you posted as it\u2019s prepared. Thank you!`;
  }

  const wamid = await sendText(ctx.channel, ctx.customerPhone, confirmText);
  await ctx.logOutbound(confirmText, wamid);

  // Tell the merchant's dashboard, instantly.
  ctx.emit('order:new', {
    id: orderId, order_no: orderNo, customer_id: ctx.customerId,
    total_amount: total, delivery_fee: price.delivery,
    status: 'received', payment_status: 'unpaid',
    payment_link: link?.url || null,
    items: data.cart,
  });

  const incl = price.delivery > 0 ? ` incl. ${money(price.delivery)} delivery` : '';
  console.log(`\ud83e\uddfe [merchant ${ctx.merchantId}] ORDER ${orderNo} \u2014 ${money(total)}${incl} (${data.cart.length} items)${link ? ' + payment link' : ''}`);
}

// ── entry point: true = bot handled it, false = ordinary chat ─
export async function handleIncomingMessage(ctx: BotContext): Promise<boolean> {
  const { message } = ctx;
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

  // 1) Interactive replies (list picks and button taps)
  if (message.type === 'interactive') {
    const kind = message.interactive?.type;

    // ── Flow submitted: several items picked at once ──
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
        const msg = 'Nothing was selected. Reply *menu* to open the order form again.';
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
        name: r.parent_name ? `${r.parent_name} \u2014 ${r.name}` : r.name,
        unit: r.unit,
        price: Number(r.price),
      }));

      const n = data.queue.length;
      const intro = `\u2705 ${n} item${n > 1 ? 's' : ''} selected. Let\u2019s get the quantities.`;
      const wamid = await sendText(ctx.channel, ctx.customerPhone, intro);
      await ctx.logOutbound(intro, wamid);

      await askNextQuantity(ctx, data);
      return true;
    }

    if (kind === 'list_reply') {
      const rowId: string = message.interactive.list_reply?.id || '';
      if (rowId.startsWith('page_')) {
        const nextPage = Number(rowId.slice(5)) || 1;
        await sendCatalog(ctx, nextPage);
        return true;
      }
      if (rowId.startsWith('prod_')) {
        const productId = Number(rowId.slice(5));
        const [rows]: any = await pool.query(
          `SELECT p.id, p.name, p.unit, p.price, p.image_url,
                  par.name AS parent_name, par.image_url AS parent_image
           FROM products p
           LEFT JOIN products par ON par.id = p.parent_id
           WHERE p.id = ? AND p.merchant_id = ? AND p.active = 1`,
          [productId, ctx.merchantId]
        );
        if (rows.length === 0) {
          const msg = 'That item is no longer available. Reply *menu* to see the current catalog.';
          const wamid = await sendText(ctx.channel, ctx.customerPhone, msg);
          await ctx.logOutbound(msg, wamid);
          return true;
        }
        const p = rows[0];
        const fullName = p.parent_name ? `${p.parent_name} — ${p.name}` : p.name;
        const photo = p.image_url || p.parent_image;

        // Show the customer what they picked (photo + price), then ask quantity.
        if (photo) {
          try {
            const imgWamid = await sendImage(ctx.channel, ctx.customerPhone, {
              link: photo,
              caption: `*${fullName}*\n${money(p.price)} \u00B7 ${p.unit}`,
            });
            await ctx.logOutbound(`[Photo] ${fullName}`, imgWamid);
          } catch (imgErr: any) {
            console.error('❌ Product photo failed:', imgErr.message); // continue without it
          }
        }

        data.pending = { product_id: p.id, name: fullName, unit: p.unit, price: Number(p.price) };
        await setState(ctx.customerId, 'QTY_WAIT', data);
        const ask =
          `*${fullName}*\n${money(p.price)} \u00B7 ${p.unit}\n\n` +
          `How many would you like? Just reply with a number, e.g. *2*`;
        const wamid = await sendText(ctx.channel, ctx.customerPhone, ask);
        await ctx.logOutbound(ask, wamid);
        return true;
      }
      return true;
    }

    if (kind === 'button_reply') {
      const btnId: string = message.interactive.button_reply?.id || '';

      if (btnId === 'cart_add') {
        const usedFlow = await sendFlowMenu(ctx);
        if (!usedFlow) await sendCatalog(ctx);
        await setState(ctx.customerId, 'CART', data);
        return true;
      }
      if (btnId === 'cart_confirm') {
        if (data.cart.length === 0) {
          await sendCatalog(ctx);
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

    if (state === 'QTY_WAIT' && data.pending) {
      const qty = parseInt(text.replace(/\D/g, ''), 10);
      if (!qty || qty < 1 || qty > 9999) {
        const ask = `Sorry \u2014 please reply with just a number for *${data.pending.name}*, e.g. *2*`;
        const wamid = await sendText(ctx.channel, ctx.customerPhone, ask);
        await ctx.logOutbound(ask, wamid);
        return true;
      }
      data.cart.push({ ...data.pending, qty });
      data.pending = null;

      // More items queued from the Flow? Ask the next one.
      if ((data.queue || []).length > 0) {
        await askNextQuantity(ctx, data);
        return true;
      }

      await setState(ctx.customerId, 'CART', data);
      await sendCartReview(ctx, data);
      return true;
    }

    if (GREETING.test(text)) {
      const usedFlow = await sendFlowMenu(ctx);
      if (!usedFlow) await sendCatalog(ctx);
      await setState(ctx.customerId, data.cart.length > 0 ? 'CART' : 'IDLE', data);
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
