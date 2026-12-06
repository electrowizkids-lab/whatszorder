// src/menu.ts — the shop's menu, as the new WhatsApp menu sees it
// ─────────────────────────────────────────────────────────────
// One place that reads a shop's products for the menu board (board.ts),
// the sections and cards in WhatsApp (bot.ts) and typed orders
// (orderText.ts), so all three always agree.
//
//   • Sections come from products.section (migrate_v16), in the order of
//     their first product on the Products page. A product's options take
//     its section. A shop that hasn't named any sections has one, unnamed.
//   • Each thing a customer can buy is a MenuItem: a product, or one
//     option of a product ("Palm Leaf Plate — 10″ round").
//   • Sold-out items stay in the menu marked soldOut (the board shows
//     them crossed out); they are never offered as cards.
//   • "Popular": items the shop marks so, and its three best sellers of
//     the last 60 days (two or more orders each, the shop's own test
//     orders left out).
//
// Before migrate_v16 there are no sections, descriptions or marks, and
// v16 is false: the bot then sends the menu exactly as before.
// ─────────────────────────────────────────────────────────────
import pool from './db';
import { stockOf } from './stock';

export const TAGS = ['v', 'vg', 'gf', 'halal', 'spicy', 'new', 'popular'] as const;
export type Tag = typeof TAGS[number];
export const TAG_WORDS: Record<Tag, string> = {
  v: 'Vegetarian', vg: 'Vegan', gf: 'Gluten-free', halal: 'Halal', spicy: 'Spicy', new: 'New', popular: 'Popular',
};
// The marks printed after a dish's name, as on a printed menu
export const DIET: Tag[] = ['v', 'vg', 'gf', 'halal', 'spicy'];

// "vg,gf" → ['vg', 'gf']: known marks only, each once, in TAGS order.
// Vegan implies vegetarian, so a dish marked both just says VG.
export function parseTags(raw: any): Tag[] {
  const got = new Set(String(raw ?? '').toLowerCase().split(/[\s,;|]+/).filter(Boolean));
  const out = TAGS.filter(t => got.has(t));
  return out.includes('vg') ? out.filter(t => t !== 'v') : out;
}
// The other way round, for saving: null when there are none.
export function tagsText(tags: Tag[]): string | null {
  return tags.length ? tags.join(',') : null;
}

export const SECTION_MAX = 40;
export const DESCRIPTION_MAX = 160;
const UNNAMED_OTHER = 'Other';

export type MenuItem = {
  id: number;              // what goes in the basket (an option's own id)
  topId: number;           // the product it belongs to
  name: string;            // "Samosa", or "Palm Leaf Plate — 10″ round"
  product: string;         // the product's own name ("Palm Leaf Plate")
  option: string | null;   // the option's name ("10″ round"), or null
  price: number;
  unit: string;
  photo: string | null;
  description: string;     // '' when there's none
  tags: Tag[];
  section: string;         // '' in a shop without sections
  left: number | null;     // what's left of a counted item, null = not counted
  low: boolean;            // counted and at the shop's warning level
  soldOut: boolean;
  best: number;            // best-seller rank 1–3, 0 = not one
  popular: boolean;        // marked popular, or a best seller
};
export type MenuSection = { name: string; items: MenuItem[] };

export type Menu = {
  v16: boolean;            // sections etc. exist in this database
  named: boolean;          // the shop has named its sections
  sections: MenuSection[]; // in menu order; items include sold-out ones
  items: MenuItem[];       // everything, in menu order
  available: MenuItem[];   // what can be ordered now
  soldOut: number;         // how many are sold out
  popular: MenuItem[];     // available popular items, best sellers first (≤ 10)
};

export type ShopLook = {
  name: string;
  logo: string | null;
  colour: string | null;   // the shop's own choice; null = from the logo
  food: boolean | null;    // null = not chosen (work it out)
  ownNumbers: string[];    // the shop's own phone numbers, digits only
};

let v16Warned = false;
function warnV16(e: any) {
  if (!v16Warned) console.error('⚠️ Menu sections unavailable (has migrate_v16 run?):', e.message);
  v16Warned = true;
}
export const notMigrated = (e: any) => e?.code === 'ER_BAD_FIELD_ERROR';

export const HEX = /^#[0-9A-Fa-f]{6}$/;

// The shop's name, logo and menu choices, each column asked for on its
// own so an older database simply has fewer of them.
export async function shopLook(merchantId: number): Promise<ShopLook> {
  const [m]: any = await pool.query('SELECT business_name, login_phone FROM merchants WHERE id = ?', [merchantId]);
  const look: ShopLook = {
    name: String(m[0]?.business_name || 'Our shop').slice(0, 40),
    logo: null, colour: null, food: null,
    ownNumbers: [String(m[0]?.login_phone || '').replace(/\D/g, '')].filter(Boolean),
  };
  try {
    const [r]: any = await pool.query('SELECT logo_url FROM merchants WHERE id = ?', [merchantId]);
    look.logo = r[0]?.logo_url || null;
  } catch { /* before migrate_v12: no logo */ }
  try {
    const [r]: any = await pool.query('SELECT menu_colour, sells_food FROM merchants WHERE id = ?', [merchantId]);
    look.colour = HEX.test(String(r[0]?.menu_colour || '')) ? String(r[0].menu_colour).toUpperCase() : null;
    look.food = r[0]?.sells_food === null || r[0]?.sells_food === undefined ? null : Number(r[0].sells_food) === 1;
  } catch { /* before migrate_v16 */ }
  try {
    const [c]: any = await pool.query('SELECT display_number FROM merchant_channels WHERE merchant_id = ?', [merchantId]);
    for (const x of c) { const d = String(x.display_number || '').replace(/\D/g, ''); if (d) look.ownNumbers.push(d); }
  } catch { /* no channel table here */ }
  return look;
}

// The products, with the v16 columns when the database has them.
async function productRows(merchantId: number): Promise<{ rows: any[]; v16: boolean }> {
  try {
    const [rows]: any = await pool.query(
      `SELECT id, parent_id, name, unit, price, image_url, active, section, description, tags
       FROM products WHERE merchant_id = ? ORDER BY sort_order, id`, [merchantId]);
    return { rows, v16: true };
  } catch (e: any) {
    if (!notMigrated(e)) throw e;
    warnV16(e);
    const [rows]: any = await pool.query(
      `SELECT id, parent_id, name, unit, price, image_url, active
       FROM products WHERE merchant_id = ? ORDER BY sort_order, id`, [merchantId]);
    return { rows, v16: false };
  }
}

// product id → best-seller rank (1–3): the most ordered items of the last
// 60 days, by number of orders, then by how many. An item needs two
// orders or more. The shop's own numbers (its test orders) don't count.
export async function bestSellers(merchantId: number, ownNumbers: string[] = []): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  try {
    const own = ownNumbers.length ? ownNumbers : ['-'];
    const [rows]: any = await pool.query(
      `SELECT oi.product_id, COUNT(DISTINCT oi.order_id) AS n, SUM(oi.qty) AS q
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN customers c ON c.id = o.customer_id
       WHERE o.merchant_id = ? AND o.status <> 'cancelled'
         AND o.created_at >= NOW() - INTERVAL 60 DAY
         AND c.whatsapp_id NOT IN (?)
         AND oi.product_id IS NOT NULL
       GROUP BY oi.product_id
       HAVING n >= 2
       ORDER BY n DESC, q DESC, oi.product_id
       LIMIT 3`, [merchantId, own]);
    rows.forEach((r: any, i: number) => out.set(Number(r.product_id), i + 1));
  } catch (e: any) {
    console.error('⚠️ Best sellers not worked out:', e.message);
  }
  return out;
}

export async function loadMenu(merchantId: number, ownNumbers: string[] = []): Promise<Menu> {
  const { rows, v16 } = await productRows(merchantId);
  const [stock, best] = await Promise.all([stockOf(merchantId), bestSellers(merchantId, ownNumbers)]);

  const kidsBy: Record<number, any[]> = {};
  for (const r of rows) if (r.parent_id) (kidsBy[r.parent_id] ||= []).push(r);
  const clean = (s: any) => String(s ?? '').replace(/\s+/g, ' ').trim();

  const items: MenuItem[] = [];
  const make = (r: any, top: any): MenuItem => {
    const isOpt = r.id !== top.id;
    const s = stock.get(r.id);
    // An option has its product's marks, unless it has marks of its own.
    const ownTags = parseTags(r.tags);
    const t = isOpt && ownTags.length ? ownTags : parseTags(top.tags);
    const rank = best.get(Number(r.id)) || 0;
    return {
      id: Number(r.id),
      topId: Number(top.id),
      name: isOpt ? `${clean(top.name)} — ${clean(r.name)}` : clean(r.name),
      product: clean(top.name),
      option: isOpt ? clean(r.name) : null,
      price: Number(r.price),
      unit: clean(r.unit),
      photo: r.image_url || (isOpt ? top.image_url : null) || null,
      description: clean(isOpt && clean(r.description) ? r.description : top.description).slice(0, DESCRIPTION_MAX),
      tags: t,
      section: clean(top.section).slice(0, SECTION_MAX),
      left: s ? s.left : null,
      low: Boolean(s && s.left > 0 && s.left <= s.warnAt),
      soldOut: Boolean(s && s.left <= 0),
      best: rank,
      popular: rank > 0 || t.includes('popular'),
    };
  };
  for (const top of rows.filter((r: any) => !r.parent_id && Number(r.active) === 1)) {
    const kids = kidsBy[top.id] || [];
    // A product with options is sold as its options. When the shop has
    // hidden every option, there's nothing of it to sell.
    if (kids.length) {
      for (const k of kids) if (Number(k.active) === 1) items.push(make(k, top));
    } else {
      items.push(make(top, top));
    }
  }

  const named = items.some(i => i.section);
  const order: string[] = [];
  const by = new Map<string, MenuItem[]>();
  let ownOther = false; // the shop has a section of its own called "Other"
  const spelling = new Map<string, string>(); // "mains" and "Mains" are one section, as first typed
  for (const it of items) {
    if (!it.section && named) it.section = UNNAMED_OTHER;
    else if (it.section.toLowerCase() === UNNAMED_OTHER.toLowerCase()) { it.section = UNNAMED_OTHER; ownOther = true; }
    const key = it.section.toLowerCase();
    if (!spelling.has(key)) spelling.set(key, it.section);
    it.section = spelling.get(key)!;
    if (!by.has(it.section)) { by.set(it.section, []); order.push(it.section); }
    by.get(it.section)!.push(it);
  }
  // Items without a section, in a shop whose other items have one, go
  // last, under "Other" (unless the shop placed an "Other" itself).
  if (named && by.has(UNNAMED_OTHER) && !ownOther) {
    order.splice(order.indexOf(UNNAMED_OTHER), 1);
    order.push(UNNAMED_OTHER);
  }
  const sections = order.map(name => ({ name, items: by.get(name)! }));
  const ordered = sections.flatMap(s => s.items);
  const available = ordered.filter(i => !i.soldOut);
  const popular = available.filter(i => i.popular)
    .sort((a, b) => (a.best || 99) - (b.best || 99) || ordered.indexOf(a) - ordered.indexOf(b))
    .slice(0, 10);
  return { v16, named, sections, items: ordered, available, soldOut: ordered.length - available.length, popular };
}

// ── Food and drink, or other products? ──────────────────────
// The shop's own choice when it has made one. Otherwise: any dietary
// mark says food; so do the names, when enough of them are food words.
const FOOD_WORDS = new Set((
  'biryani curry korma masala tikka paneer samosa bhaji pakora dosa idli thali naan roti paratha chapati dal daal lassi chai ' +
  'pizza burger burgers chips fries kebab kebabs shawarma wrap wraps falafel hummus gyro doner sandwich sandwiches toastie panini ' +
  'salad soup noodles noodle rice pasta lasagne risotto curry ramen sushi bao dumpling dumplings dim sum tacos taco burrito nachos ' +
  'chicken lamb beef pork fish prawn prawns cod haddock salmon tofu egg eggs bacon sausage halloumi cheese vegan veggie ' +
  'cake cakes brownie cookie cookies doughnut donut croissant pastry pastries muffin scone bread loaf sourdough bun buns bagel pie pies tart ' +
  'dessert desserts pudding ice cream gelato jamun kulfi waffle pancake pancakes crepe ' +
  'coffee latte cappuccino espresso americano mocha tea juice smoothie milkshake shake lemonade soda cola drink drinks water ' +
  'breakfast lunch dinner brunch starter starters main mains side sides platter meal meals combo grill grilled fried roast'
).split(/\s+/));

export function looksLikeFood(menu: Menu): boolean {
  if (menu.items.some(i => i.tags.some(t => DIET.includes(t)))) return true;
  const words = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (menu.named && menu.sections.some(s => words(s.name).some(w => FOOD_WORDS.has(w)))) return true;
  const tops = new Map<number, string>();
  for (const i of menu.items) tops.set(i.topId, i.product);
  const names = [...tops.values()];
  if (!names.length) return false;
  const hits = names.filter(n => words(n).some(w => FOOD_WORDS.has(w) || FOOD_WORDS.has(w.replace(/s$/, '')))).length;
  return hits / names.length >= 0.3;
}

// ── "Order again": the customer's last order ────────────────
export type LastOrder = { at: Date | null; lines: { item: MenuItem; qty: number }[]; gone: string[] };

export async function lastOrder(merchantId: number, customerId: number, menu: Menu): Promise<LastOrder | null> {
  const [o]: any = await pool.query(
    `SELECT id, created_at FROM orders WHERE merchant_id = ? AND customer_id = ? AND status <> 'cancelled'
     ORDER BY id DESC LIMIT 1`, [merchantId, customerId]);
  if (!o.length) return null;
  const [rows]: any = await pool.query(
    'SELECT product_id, name_snap, qty FROM order_items WHERE order_id = ? ORDER BY id', [o[0].id]);
  const lines: { item: MenuItem; qty: number }[] = [];
  const gone: string[] = [];
  for (const r of rows) {
    // sold-out dishes stay (the basket says so); hidden or deleted ones are gone
    const item = menu.items.find(i => i.id === Number(r.product_id));
    const qty = Math.max(1, Math.min(9999, Number(r.qty) || 1));
    if (!item) { gone.push(String(r.name_snap || 'An item')); continue; }
    const same = lines.find(l => l.item.id === item.id);
    if (same) same.qty = Math.min(9999, same.qty + qty);
    else lines.push({ item, qty });
  }
  return { at: o[0].created_at ? new Date(o[0].created_at) : null, lines, gone };
}

// Does the shop take card payments (its own Stripe account)?
export async function paysByCard(merchantId: number): Promise<boolean> {
  try {
    const [r]: any = await pool.query(
      "SELECT 1 AS ok FROM merchant_payment_accounts WHERE merchant_id = ? AND gateway = 'stripe' AND status = 'active' LIMIT 1", [merchantId]);
    return r.length > 0;
  } catch {
    return false;
  }
}
