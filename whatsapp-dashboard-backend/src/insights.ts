// src/insights.ts — Insights for UK shops
// ─────────────────────────────────────────────────────────────
// Worked out from each shop's own orders, on request, in UK time:
//
//   /api/insights/sales?days=28      what sells: money taken, best sellers,
//                                    rising and falling, bought together,
//                                    not selling, baskets left, unpaid orders
//   /api/insights/when?days=28       when: over time, busy days and hours,
//                                    each product's busiest day
//   /api/insights/customers          each customer's rhythm and usual basket;
//                                    who is due, overdue or lost
//   /api/insights/export/<kind>.csv  products, customers or orders
//
// A sale is an order that was paid, or completed (fulfilled or closed),
// and not cancelled or refunded. Orders placed from the shop's own
// WhatsApp number (its login number) are tests and are left out.
//
// Every "rising" or "falling" is tested: it is only shown when the
// change is big and very unlikely to be chance.
// ─────────────────────────────────────────────────────────────
import { Router, Response } from 'express';
import pool from './db';
import { AuthedRequest } from './auth';
import { requireFeature, hasFeature, OFF_MESSAGE } from './features';

export const TZ = 'Europe/London';
const DAY = 86_400_000;
export const PERIODS = [7, 28, 84, 365];
const CACHE_MS = 60_000;

// ── UK dates ─────────────────────────────────────────────────
const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short',
});
const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export type Local = { date: string; dow: number; hour: number; month: string };
export function local(d: Date | string | number): Local {
  const p: Record<string, string> = {};
  for (const x of fmt.formatToParts(new Date(d))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, dow: WD.indexOf(p.weekday), hour: Number(p.hour) % 24, month: `${p.year}-${p.month}` };
}
const utcOf = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
export const addDays = (s: string, n: number) => new Date(utcOf(s) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((utcOf(b) - utcOf(a)) / DAY);
export const dowOf = (s: string) => (new Date(utcOf(s)).getUTCDay() + 6) % 7; // Monday = 0
const addMonths = (m: string, n: number) => { const t = +m.slice(0, 4) * 12 + (+m.slice(5, 7) - 1) + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };

// ── small statistics ─────────────────────────────────────────
export function median(a: number[]): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function lgamma(z: number): number { // Lanczos
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
// Two-sided exact binomial test of k out of n against one half: how
// likely a split at least this uneven is, if nothing had changed.
export function binomP(k: number, n: number): number {
  if (n <= 0) return 1;
  const m = Math.min(k, n - k);
  const lc = lgamma(n + 1);
  let tail = 0;
  for (let i = 0; i <= m; i++) tail += Math.exp(lc - lgamma(i + 1) - lgamma(n - i + 1) - n * Math.LN2);
  return Math.min(1, 2 * tail);
}
// Rising, falling or steady: this period's units (a) against the
// period before (b).
export function trendOf(a: number, b: number): 'rising' | 'falling' | null {
  const diff = a - b;
  if (Math.abs(diff) < 10) return null;
  if (b > 0 && Math.abs(diff) < 0.2 * b) return null;
  if (binomP(a, a + b) >= 0.05) return null;
  return diff > 0 ? 'rising' : 'falling';
}

// ── reading a shop's orders ──────────────────────────────────
type Order = {
  id: number; order_no: string; customer_id: number; name: string | null; phone: string;
  total: number; delivery: number; vat: number; status: string; payment: string; at: Date; l: Local;
};
type Item = { order_id: number; product_id: number | null; name_snap: string; qty: number; line_total: number };
type Product = { id: number; parent_id: number | null; name: string; unit: string | null; price: number; active: boolean; created_at: Date | null };

export const isSale = (o: { status: string; payment: string }) =>
  o.status !== 'cancelled' && o.payment !== 'refunded' && (o.payment === 'paid' || o.status === 'fulfilled' || o.status === 'closed');

async function ownNumber(mid: number): Promise<string> {
  const [m]: any = await pool.query('SELECT login_phone FROM merchants WHERE id = ?', [mid]);
  return String(m[0]?.login_phone || '');
}

async function ordersOf(mid: number, since: Date | null): Promise<Order[]> {
  const own = await ownNumber(mid);
  const [rows]: any = await pool.query(
    `SELECT o.id, o.order_no, o.customer_id, o.total_amount, o.delivery_fee, o.vat_amount, o.status, o.payment_status,
            o.created_at, c.name, c.whatsapp_id
     FROM orders o JOIN customers c ON c.id = o.customer_id
     WHERE o.merchant_id = ? ${since ? 'AND o.created_at >= ?' : ''} AND c.whatsapp_id <> ?
     ORDER BY o.created_at`, since ? [mid, since, own] : [mid, own]);
  return rows.map((r: any) => ({
    id: Number(r.id), order_no: r.order_no, customer_id: Number(r.customer_id), name: r.name || null, phone: String(r.whatsapp_id),
    total: Number(r.total_amount) || 0, delivery: Number(r.delivery_fee) || 0, vat: Number(r.vat_amount) || 0,
    status: r.status, payment: r.payment_status, at: new Date(r.created_at), l: local(r.created_at),
  }));
}

async function itemsOf(mid: number, since: Date | null): Promise<Item[]> {
  const [rows]: any = await pool.query(
    `SELECT oi.order_id, oi.product_id, oi.name_snap, oi.qty, oi.line_total
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.merchant_id = ? ${since ? 'AND o.created_at >= ?' : ''}`, since ? [mid, since] : [mid]);
  return rows.map((r: any) => ({
    order_id: Number(r.order_id), product_id: r.product_id == null ? null : Number(r.product_id),
    name_snap: String(r.name_snap || ''), qty: Number(r.qty) || 0, line_total: Number(r.line_total) || 0,
  }));
}

async function productsOf(mid: number): Promise<Map<number, Product>> {
  const [rows]: any = await pool.query(
    'SELECT id, parent_id, name, unit, price, active, created_at FROM products WHERE merchant_id = ?', [mid]);
  return new Map(rows.map((r: any) => [Number(r.id), {
    id: Number(r.id), parent_id: r.parent_id == null ? null : Number(r.parent_id), name: String(r.name), unit: r.unit || null,
    price: Number(r.price) || 0, active: Boolean(Number(r.active ?? 1)), created_at: r.created_at ? new Date(r.created_at) : null,
  }]));
}

// A product and, for an option, its parent. A product deleted since is
// grouped under the name it was sold with.
type Key = { key: string; name: string; option: string | null; leaf: string };
export function keyOf(it: { product_id: number | null; name_snap: string }, P: Map<number, Product>): Key {
  const p = it.product_id != null ? P.get(it.product_id) : undefined;
  if (p) {
    const par = p.parent_id != null ? P.get(p.parent_id) : undefined;
    if (par) return { key: `p${par.id}`, name: par.name, option: p.name, leaf: `p${p.id}` };
    return { key: `p${p.id}`, name: p.name, option: null, leaf: `p${p.id}` };
  }
  const [a, ...rest] = it.name_snap.split(' — ');
  const b = rest.join(' — ');
  return b ? { key: `n:${a}`, name: a, option: b, leaf: `n:${it.name_snap}` } : { key: `n:${a}`, name: a, option: null, leaf: `n:${a}` };
}

// ── the period ───────────────────────────────────────────────
export type Range = { days: number; from: string; to: string; prev_from: string; prev_to: string; today: string };
export function rangeOf(days: number, now = Date.now()): Range {
  const today = local(now).date;
  const from = addDays(today, -(days - 1));
  return { days, from, to: today, prev_from: addDays(from, -days), prev_to: addDays(from, -1), today };
}
const inRange = (d: string, a: string, b: string) => d >= a && d <= b;
const periodOf = (q: any) => { const n = Number(q); return PERIODS.includes(n) ? n : 28; };
const sinceFor = (days: number, now = Date.now()) => new Date(now - (2 * days + 3) * DAY);

const round2 = (n: number) => Math.round(n * 100) / 100;
// an average of money, rounded to the penny half up (worked in whole pence,
// so 425.975 doesn't come out as 425.97)
const perP = (sum: number, n: number) => (n ? Math.round(Math.round(sum * 100) / n) / 100 : 0);
const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null);

// ── what sells ───────────────────────────────────────────────
export async function salesInsights(mid: number, days: number, now = Date.now()) {
  const R = rangeOf(days, now);
  const since = sinceFor(days, now);
  const [orders, items, P] = await Promise.all([ordersOf(mid, since), itemsOf(mid, since), productsOf(mid)]);
  const [first]: any = await pool.query(
    `SELECT MIN(o.created_at) AS f FROM orders o JOIN customers c ON c.id = o.customer_id
     WHERE o.merchant_id = ? AND c.whatsapp_id <> ? AND o.status <> 'cancelled' AND o.payment_status <> 'refunded'
       AND (o.payment_status = 'paid' OR o.status IN ('fulfilled','closed'))`, [mid, await ownNumber(mid)]);
  const firstSale = first[0]?.f ? local(first[0].f).date : null;
  const comparable = Boolean(firstSale && firstSale <= R.prev_from);

  const sales = orders.filter(isSale);
  const cur = sales.filter(o => inRange(o.l.date, R.from, R.to));
  const prev = sales.filter(o => inRange(o.l.date, R.prev_from, R.prev_to));
  const curIds = new Set(cur.map(o => o.id));
  const prevIds = new Set(prev.map(o => o.id));

  // customers whose first sale ever falls in this period
  const [firsts]: any = await pool.query(
    `SELECT o.customer_id, MIN(o.created_at) AS f FROM orders o
     WHERE o.merchant_id = ? AND o.status <> 'cancelled' AND o.payment_status <> 'refunded'
       AND (o.payment_status = 'paid' OR o.status IN ('fulfilled','closed'))
     GROUP BY o.customer_id`, [mid]);
  const firstOf = new Map<number, string>(firsts.map((r: any) => [Number(r.customer_id), local(r.f).date]));

  const kpi = (list: Order[], a: string, b: string) => {
    const money = round2(list.reduce((s, o) => s + o.total, 0));
    const custs = new Set(list.map(o => o.customer_id));
    const fresh = [...custs].filter(c => { const f = firstOf.get(c); return Boolean(f && inRange(f, a, b)); }).length;
    return { money, orders: list.length, average: perP(money, list.length), customers: custs.size, new_customers: fresh };
  };
  const k = kpi(cur, R.from, R.to);
  const kp = comparable ? kpi(prev, R.prev_from, R.prev_to) : null;

  // products
  type Agg = { key: string; name: string; money: number; units: number; orders: Set<number>; customers: Set<number>;
    prev_units: number; prev_money: number; options: Map<string, { name: string; money: number; units: number }> };
  const agg = new Map<string, Agg>();
  const custOf = new Map(sales.map(o => [o.id, o.customer_id]));
  const byOrder = new Map<number, Set<string>>();
  for (const it of items) {
    const inCur = curIds.has(it.order_id), inPrev = prevIds.has(it.order_id);
    if (!inCur && !inPrev) continue;
    const kk = keyOf(it, P);
    let a = agg.get(kk.key);
    if (!a) agg.set(kk.key, a = { key: kk.key, name: kk.name, money: 0, units: 0, orders: new Set(), customers: new Set(), prev_units: 0, prev_money: 0, options: new Map() });
    if (inCur) {
      a.money += it.line_total; a.units += it.qty; a.orders.add(it.order_id); a.customers.add(custOf.get(it.order_id)!);
      if (kk.option) {
        const o = a.options.get(kk.leaf) || { name: kk.option, money: 0, units: 0 };
        o.money += it.line_total; o.units += it.qty; a.options.set(kk.leaf, o);
      }
      if (!byOrder.has(it.order_id)) byOrder.set(it.order_id, new Set());
      byOrder.get(it.order_id)!.add(kk.key);
    } else { a.prev_units += it.qty; a.prev_money += it.line_total; }
  }
  const productsSold = [...agg.values()].filter(a => a.units > 0)
    .sort((x, y) => y.money - x.money || y.units - x.units || x.name.localeCompare(y.name));
  const totalMoney = productsSold.reduce((s, a) => s + a.money, 0);
  let run = 0;
  const products = productsSold.map(a => {
    run += a.money;
    const band = totalMoney > 0 ? (run - a.money < 0.8 * totalMoney ? 'A' : run - a.money < 0.95 * totalMoney ? 'B' : 'C') : 'C';
    return {
      key: a.key, name: a.name, money: round2(a.money), units: a.units, orders: a.orders.size, customers: a.customers.size,
      share: totalMoney > 0 ? Math.round((a.money / totalMoney) * 1000) / 10 : 0, band,
      prev_units: comparable ? a.prev_units : null, change: comparable ? pct(a.units, a.prev_units) : null,
      trend: comparable ? trendOf(a.units, a.prev_units) : null,
      options: [...a.options.values()].sort((x, y) => y.money - x.money).map(o => ({ name: o.name, money: round2(o.money), units: o.units })),
    };
  });
  // products that stopped selling: sold last period, none this one
  const stopped = comparable ? [...agg.values()].filter(a => a.units === 0 && a.prev_units >= 10).map(a => ({ key: a.key, name: a.name, prev_units: a.prev_units })) : [];
  const top = products.filter(p => p.band === 'A');

  // bought together (this period)
  const nOrders = byOrder.size;
  const single = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const set of byOrder.values()) {
    const ks = [...set].sort();
    for (const a of ks) single.set(a, (single.get(a) || 0) + 1);
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      const pk = `${ks[i]}|${ks[j]}`;
      pairs.set(pk, (pairs.get(pk) || 0) + 1);
    }
  }
  const nameOf = new Map(productsSold.map(a => [a.key, a.name]));
  const together = [...pairs.entries()].map(([pk, n]) => {
    const [a, b] = pk.split('|');
    const lift = nOrders ? (n * nOrders) / ((single.get(a) || 1) * (single.get(b) || 1)) : 0;
    return { a: nameOf.get(a) || a, b: nameOf.get(b) || b, orders: n, lift: Math.round(lift * 10) / 10 };
  }).filter(p => p.orders >= 3 && p.lift >= 1.2).sort((x, y) => y.orders - x.orders || y.lift - x.lift).slice(0, 8);

  // not selling: active products (not a product with options) with no sale for 30 days
  const [last]: any = await pool.query(
    `SELECT oi.product_id, MAX(o.created_at) AS last_at FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.merchant_id = ? AND o.status <> 'cancelled' AND o.payment_status <> 'refunded'
       AND (o.payment_status = 'paid' OR o.status IN ('fulfilled','closed')) AND oi.product_id IS NOT NULL
     GROUP BY oi.product_id`, [mid]);
  const lastSold = new Map<number, string>(last.map((r: any) => [Number(r.product_id), local(r.last_at).date]));
  const parents = new Set([...P.values()].filter(p => p.parent_id != null).map(p => p.parent_id!)); // products with options
  const cut = addDays(R.today, -30);
  const slow = [...P.values()]
    .filter(p => p.active && !parents.has(p.id) && (p.parent_id == null || P.get(p.parent_id)?.active))
    .filter(p => !p.created_at || local(p.created_at).date <= cut)
    .map(p => ({ p, last: lastSold.get(p.id) || null }))
    .filter(x => !x.last || x.last < cut)
    .sort((x, y) => (x.last || '').localeCompare(y.last || ''))
    .map(({ p, last: l }) => {
      const par = p.parent_id != null ? P.get(p.parent_id) : null;
      return { name: par ? `${par.name} — ${p.name}` : p.name, price: p.price, last_sold: l, days: l ? daysBetween(l, R.today) : null };
    });

  // lost sales: unpaid orders left for a day, cancelled orders, baskets left
  const dayAgo = now - DAY;
  const inCur = (o: Order) => inRange(o.l.date, R.from, R.to);
  const unpaid = orders.filter(o => inCur(o) && o.status === 'received' && o.payment === 'unpaid' && o.at.getTime() < dayAgo)
    .map(o => ({ order_no: o.order_no, customer_id: o.customer_id, customer: o.name, phone: o.phone, total: o.total, at: o.at.toISOString() }))
    .sort((x, y) => y.at.localeCompare(x.at));
  const cancelled = orders.filter(o => inCur(o) && o.status === 'cancelled');
  const [bk]: any = await pool.query(
    `SELECT cs.customer_id, cs.cart_json, cs.updated_at, c.name, c.whatsapp_id
     FROM conversation_state cs JOIN customers c ON c.id = cs.customer_id
     WHERE c.merchant_id = ? AND cs.updated_at IS NOT NULL AND c.whatsapp_id <> ?`, [mid, await ownNumber(mid)]);
  const twoHours = now - 2 * 3_600_000;
  const baskets: any[] = [];
  const leftItems = new Map<string, { name: string; baskets: number; units: number }>();
  for (const r of bk) {
    const at = new Date(r.updated_at);
    if (at.getTime() > twoHours || !inRange(local(at).date, R.from, R.to)) continue;
    let data: any = null;
    try { data = typeof r.cart_json === 'string' ? JSON.parse(r.cart_json) : r.cart_json; } catch { /* not a basket */ }
    const cart = Array.isArray(data?.cart) ? data.cart.filter((x: any) => Number(x?.qty) > 0) : [];
    if (!cart.length) continue;
    const value = round2(cart.reduce((s: number, x: any) => s + (Number(x.price) || 0) * (Number(x.qty) || 0), 0));
    baskets.push({ customer_id: Number(r.customer_id), customer: r.name || null, phone: String(r.whatsapp_id), at: at.toISOString(), value,
      items: cart.map((x: any) => ({ name: String(x.name || ''), qty: Number(x.qty) || 0 })) });
    for (const x of cart) {
      const kk = keyOf({ product_id: x.product_id == null ? null : Number(x.product_id), name_snap: String(x.name || '') }, P);
      const e = leftItems.get(kk.key) || { name: kk.name, baskets: 0, units: 0 };
      e.baskets += 1; e.units += Number(x.qty) || 0;
      leftItems.set(kk.key, e);
    }
  }
  baskets.sort((x, y) => y.at.localeCompare(x.at));

  return {
    range: R, first_sale: firstSale, comparable,
    kpis: { ...k, prev: kp },
    products, total_money: round2(totalMoney),
    top: { count: top.length, of: products.length, share: top.length ? Math.round(top.reduce((s, p) => s + p.share, 0)) : 0, names: top.map(p => p.name) },
    stopped, together, slow,
    lost: {
      unpaid: { count: unpaid.length, value: round2(unpaid.reduce((s, o) => s + o.total, 0)), list: unpaid.slice(0, 20) },
      cancelled: { count: cancelled.length, value: round2(cancelled.reduce((s, o) => s + o.total, 0)) },
      baskets: { count: baskets.length, value: round2(baskets.reduce((s, b) => s + b.value, 0)), list: baskets.slice(0, 20),
        top_items: [...leftItems.values()].sort((x, y) => y.baskets - x.baskets || y.units - x.units).slice(0, 5) },
    },
  };
}

// ── when ─────────────────────────────────────────────────────
export function weekdayFactors(units: number[], occurrences: number[], k = 30): { factors: number[]; n: number } {
  const n = units.reduce((s, x) => s + x, 0);
  const days = occurrences.reduce((s, x) => s + x, 0);
  if (!n || !days) return { factors: units.map(() => 1), n };
  const avg = n / days;
  const raw = units.map((u, i) => (occurrences[i] ? (u / occurrences[i]) / avg : 1));
  const shrunk = raw.map(f => 1 + (f - 1) * (n / (n + k)));
  const mean = shrunk.reduce((s, x) => s + x, 0) / shrunk.length;
  return { factors: shrunk.map(f => f / mean), n };
}

export async function whenInsights(mid: number, days: number, now = Date.now()) {
  const R = rangeOf(days, now);
  const [orders, items, P] = await Promise.all([ordersOf(mid, sinceFor(days, now)), itemsOf(mid, sinceFor(days, now)), productsOf(mid)]);
  const sales = orders.filter(o => isSale(o) && inRange(o.l.date, R.from, R.to));
  const firstDay = sales.length ? sales[0].l.date : null;

  // over time: by day (7 or 28 days), by week (84), by month (365)
  type Pt = { label: string; from: string; to: string; money: number; orders: number; partial?: boolean };
  const series: Pt[] = [];
  let unit: 'day' | 'week' | 'month';
  if (days <= 28) {
    unit = 'day';
    for (let i = days - 1; i >= 0; i--) { const d = addDays(R.today, -i); series.push({ label: d, from: d, to: d, money: 0, orders: 0 }); }
  } else if (days <= 84) {
    unit = 'week';
    for (let i = days / 7 - 1; i >= 0; i--) { const to = addDays(R.today, -7 * i); series.push({ label: addDays(to, -6), from: addDays(to, -6), to, money: 0, orders: 0 }); }
  } else {
    unit = 'month';
    // the 12 months up to this one; in a month's first week, the 12 full months before it
    const thisMonth = R.today.slice(0, 7);
    const m0 = +R.today.slice(8, 10) < 7 ? addMonths(thisMonth, -1) : thisMonth;
    for (let i = 11; i >= 0; i--) { const m = addMonths(m0, -i); series.push({ label: m, from: `${m}-01`, to: addDays(`${addMonths(m, 1)}-01`, -1), money: 0, orders: 0, partial: m === thisMonth }); }
  }
  // the 12 months can reach back before the 365-day period
  const monthSales = unit === 'month' ? orders.filter(o => isSale(o) && o.l.date >= series[0].from) : sales;
  for (const o of monthSales) {
    const pt = series.find(p => o.l.date >= p.from && o.l.date <= p.to);
    if (pt) { pt.money += o.total; pt.orders += 1; }
  }
  for (const p of series) p.money = round2(p.money);

  // busy days: average money per weekday, counting only days since the first sale in the period
  const start = firstDay && firstDay > R.from ? firstDay : R.from;
  const occ = [0, 0, 0, 0, 0, 0, 0];
  if (firstDay) for (let d = start; d <= R.to; d = addDays(d, 1)) occ[dowOf(d)]++;
  const wdMoney = [0, 0, 0, 0, 0, 0, 0], wdOrders = [0, 0, 0, 0, 0, 0, 0];
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const o of sales) { wdMoney[o.l.dow] += o.total; wdOrders[o.l.dow] += 1; heat[o.l.dow][o.l.hour] += 1; }
  const weekdays = WD.map((name, i) => ({
    day: name, days: occ[i], orders: wdOrders[i], money: round2(wdMoney[i]),
    avg_money: perP(wdMoney[i], occ[i]), avg_orders: occ[i] ? Math.round((wdOrders[i] / occ[i]) * 10) / 10 : 0,
  }));

  // each product's busiest day (products with at least 20 sold)
  const saleIds = new Map(sales.map(o => [o.id, o]));
  const per = new Map<string, { name: string; units: number[] }>();
  for (const it of items) {
    const o = saleIds.get(it.order_id);
    if (!o) continue;
    const kk = keyOf(it, P);
    const e = per.get(kk.key) || { name: kk.name, units: [0, 0, 0, 0, 0, 0, 0] };
    e.units[o.l.dow] += it.qty;
    per.set(kk.key, e);
  }
  const patterns = [...per.values()].filter(e => e.units.reduce((s, x) => s + x, 0) >= 20).map(e => {
    const { factors, n } = weekdayFactors(e.units, occ);
    const best = factors.indexOf(Math.max(...factors));
    const low = factors.indexOf(Math.min(...factors));
    return { name: e.name, units: n, busiest: WD[best], lift: Math.round((factors[best] - 1) * 100), quietest: WD[low], dip: Math.round((1 - factors[low]) * 100) };
  }).filter(p => p.lift >= 25).sort((x, y) => y.units - x.units).slice(0, 8);

  return { range: R, first_sale_in_period: firstDay, unit, series, weekdays, heat, patterns, orders: sales.length };
}

// ── customers ────────────────────────────────────────────────
// How regular customers' gaps between orders spread out, each gap divided
// by that customer's usual gap. With few regulars, a typical spread is
// assumed (a Weibull curve of shape 2.5, average 1).
export function survivalFrom(ratios: number[]): (x: number) => number {
  if (ratios.length >= 30) {
    const s = [...ratios].sort((a, b) => a - b);
    const N = s.length;
    return (x: number) => {
      let lo = 0, hi = N; // count of ratios <= x
      while (lo < hi) { const m = (lo + hi) >> 1; if (s[m] <= x) lo = m + 1; else hi = m; }
      return (N - lo + 0.5) / (N + 1);
    };
  }
  const k = 2.5, lam = 1 / Math.exp(lgamma(1 + 1 / k));
  return (x: number) => Math.exp(-Math.pow(Math.max(0, x) / lam, k));
}
// The chance of an order in the next 7 days, t days after the last one,
// for a customer whose usual gap is g days.
export function chanceIn7(t: number, g: number, S: (x: number) => number): number {
  const a = S(t / g), b = S((t + 7) / g);
  if (a <= 0) return 0;
  return Math.max(0, Math.min(1, (a - b) / a));
}
export type Status = 'due' | 'overdue' | 'lost' | 'regular' | 'returning' | 'new' | 'one-off';
export function statusOf(visits: number, t: number, g: number | null, p7: number | null): Status {
  if (visits >= 3 && g) {
    if (t > Math.max(3 * g, 45)) return 'lost';
    if (t > 1.5 * g) return 'overdue';
    if ((p7 ?? 0) >= 0.5) return 'due';
    return 'regular';
  }
  if (visits === 2) return t > 90 ? 'lost' : 'returning';
  return t <= 30 ? 'new' : 'one-off';
}

export async function customerInsights(mid: number, now = Date.now()) {
  const today = local(now).date;
  const orders = (await ordersOf(mid, null)).filter(isSale);
  const items = await itemsOf(mid, new Date(now - 400 * DAY));
  const P = await productsOf(mid);
  const itemsBy = new Map<number, Item[]>();
  for (const it of items) { if (!itemsBy.has(it.order_id)) itemsBy.set(it.order_id, []); itemsBy.get(it.order_id)!.push(it); }

  type C = { id: number; name: string | null; phone: string; orders: Order[] };
  const byC = new Map<number, C>();
  for (const o of orders) {
    let c = byC.get(o.customer_id);
    if (!c) byC.set(o.customer_id, c = { id: o.customer_id, name: o.name, phone: o.phone, orders: [] });
    c.orders.push(o);
  }
  // each regular's own gaps, for the shop's spread
  const ratios: number[] = [];
  const base = [...byC.values()].map(c => {
    const daysSet = [...new Set(c.orders.map(o => o.l.date))].sort();
    const gaps = daysSet.slice(1).map((d, i) => daysBetween(daysSet[i], d));
    const g = daysSet.length >= 3 ? Math.max(1, median(gaps)) : daysSet.length === 2 ? Math.max(1, gaps[0]) : null;
    if (daysSet.length >= 3 && g) for (const x of gaps) ratios.push(x / g);
    return { c, daysSet, gaps, g };
  });
  const S = survivalFrom(ratios);
  const d90 = addDays(today, -89);
  const list = base.map(({ c, daysSet, g }) => {
    const last = daysSet[daysSet.length - 1];
    const t = daysBetween(last, today);
    const visits = daysSet.length;
    const p7 = visits >= 3 && g ? Math.round(chanceIn7(t, g, S) * 100) / 100 : null;
    const status = statusOf(visits, t, g, p7);
    // usual basket: in at least half of the last (up to) 6 orders
    const recent = c.orders.slice(-6);
    const seen = new Map<string, { name: string; n: number; qty: number[] }>();
    for (const o of recent) {
      const inOrder = new Map<string, { name: string; qty: number }>();
      for (const it of itemsBy.get(o.id) || []) {
        const kk = keyOf(it, P);
        const nm = kk.option ? `${kk.name} — ${kk.option}` : kk.name;
        const e = inOrder.get(kk.leaf) || { name: nm, qty: 0 };
        e.qty += it.qty; inOrder.set(kk.leaf, e);
      }
      for (const [leaf, e] of inOrder) {
        const s = seen.get(leaf) || { name: e.name, n: 0, qty: [] };
        s.n += 1; s.qty.push(e.qty); seen.set(leaf, s);
      }
    }
    const need = recent.length >= 2 ? Math.ceil(recent.length / 2) : 1;
    const basket = [...seen.values()].filter(s => s.n >= need)
      .sort((a, b) => b.n - a.n || median(b.qty) - median(a.qty)).slice(0, 5)
      .map(s => ({ name: s.name, qty: Math.round(median(s.qty)), in_orders: s.n, of: recent.length }));
    const spend = round2(c.orders.reduce((s, o) => s + o.total, 0));
    const spend90 = round2(c.orders.filter(o => o.l.date >= d90).reduce((s, o) => s + o.total, 0));
    return {
      id: c.id, name: c.name, phone: c.phone, status, orders: c.orders.length, visits,
      first: daysSet[0], last, days_since: t, gap: g ? Math.round(g * 10) / 10 : null,
      next: g && (status === 'regular' || status === 'due' || status === 'returning') ? addDays(last, Math.round(g)) : null,
      chance_7d: p7, spend, spend_90d: spend90, basket,
    };
  });
  // due: most likely first; overdue: furthest past their usual gap first;
  // regulars: next expected first; everyone else: biggest spenders first
  const rank: Record<Status, number> = { due: 0, overdue: 1, regular: 2, returning: 3, new: 4, lost: 5, 'one-off': 6 };
  const within = (a: typeof list[number], b: typeof list[number]) => {
    if (a.status === 'due') return (b.chance_7d ?? 0) - (a.chance_7d ?? 0);
    if (a.status === 'overdue') return b.days_since / (b.gap || 1) - a.days_since / (a.gap || 1);
    if (a.status === 'regular') return String(a.next).localeCompare(String(b.next));
    return 0;
  };
  list.sort((a, b) => rank[a.status] - rank[b.status] || within(a, b) || b.spend - a.spend || a.id - b.id);
  const counts: Record<string, number> = { due: 0, overdue: 0, lost: 0, regular: 0, returning: 0, new: 0, 'one-off': 0 };
  for (const c of list) counts[c.status]++;
  const repeat = list.filter(c => c.orders >= 2).length;
  const expected = list.filter(c => c.chance_7d != null && c.status !== 'lost').reduce((s, c) => s + (c.chance_7d || 0), 0);
  return {
    today, counts, total: list.length,
    repeat_rate: list.length ? Math.round((repeat / list.length) * 100) : 0,
    expected_7d: Math.round(expected * 10) / 10,
    rhythm_from: ratios.length >= 30 ? 'shop' : 'typical',
    top: [...list].filter(c => c.spend_90d > 0).sort((a, b) => b.spend_90d - a.spend_90d).slice(0, 5)
      .map(c => ({ id: c.id, name: c.name, phone: c.phone, spend_90d: c.spend_90d, orders: c.orders })),
    customers: list,
  };
}

// ── downloads ────────────────────────────────────────────────
// A cell that starts like a formula is written as text, so a customer's
// name can't run in a spreadsheet.
export function csvCell(v: any): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csv = (rows: any[][]) => '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'; // the mark tells Excel it's UTF-8
// A number written so a spreadsheet keeps it as text (no leading +, which it
// would read as a sum, and a space, so it isn't turned into 4.47E+11):
// UK numbers the UK way (07700 900122), others as 00 and the country code.
export function phoneCsv(p: string): string {
  const s = String(p || '').replace(/\D/g, '');
  if (s.length === 12 && s.startsWith('442')) return `0${s.slice(2, 4)} ${s.slice(4, 8)} ${s.slice(8)}`;
  if (s.length === 12 && s.startsWith('44')) return `0${s.slice(2, 6)} ${s.slice(6)}`;
  return s ? `00${s.slice(0, 2)} ${s.slice(2)}` : '';
}

async function exportRows(mid: number, kind: string, days: number): Promise<any[][] | null> {
  if (kind === 'products') {
    const s = await salesInsights(mid, days);
    return [['Product', 'Option', 'Sales value (£)', 'Number sold', 'Orders', 'Customers', 'Share of sales (%)', 'Change in number sold (%)', 'Trend'],
      ...s.products.flatMap(p => [[p.name, '', p.money.toFixed(2), p.units, p.orders, p.customers, p.share, p.change ?? '', p.trend ?? ''],
        ...p.options.map(o => [p.name, o.name, o.money.toFixed(2), o.units, '', '', '', '', ''])])];
  }
  if (kind === 'customers') {
    const s = await customerInsights(mid);
    return [['Name', 'WhatsApp number', 'Status', 'Orders', 'First order', 'Last order', 'Days since last order', 'Usual gap (days)', 'Chance of ordering in 7 days (%)', 'Spent in all (£)', 'Spent in 90 days (£)', 'Usual basket'],
      ...s.customers.map(c => [c.name || '', phoneCsv(c.phone), c.status, c.orders, c.first, c.last, c.days_since, c.gap ?? '', c.chance_7d == null ? '' : Math.round(c.chance_7d * 100),
        c.spend.toFixed(2), c.spend_90d.toFixed(2), c.basket.map(b => `${b.qty} × ${b.name}`).join('; ')])];
  }
  if (kind === 'orders') {
    const R = rangeOf(days);
    const orders = (await ordersOf(mid, sinceFor(days))).filter(o => inRange(o.l.date, R.from, R.to));
    const items = await itemsOf(mid, sinceFor(days));
    const by = new Map<number, Item[]>();
    for (const it of items) { if (!by.has(it.order_id)) by.set(it.order_id, []); by.get(it.order_id)!.push(it); }
    const t = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return [['Order', 'Date', 'Time', 'Customer', 'WhatsApp number', 'Status', 'Payment', 'Counts as a sale', 'Items', 'Delivery (£)', 'VAT (£)', 'Total (£)'],
      ...orders.map(o => [o.order_no, o.l.date, t.format(o.at), o.name || '', phoneCsv(o.phone), o.status, o.payment, isSale(o) ? 'yes' : 'no',
        (by.get(o.id) || []).map(it => `${it.qty} × ${it.name_snap}`).join('; '), o.delivery.toFixed(2), o.vat.toFixed(2), o.total.toFixed(2)])];
  }
  return null;
}

// ── routes ───────────────────────────────────────────────────
const cache = new Map<string, { at: number; v: any }>();
async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const c = cache.get(key);
  if (c && Date.now() - c.at < CACHE_MS) return c.v;
  const v = await fn();
  cache.set(key, { at: Date.now(), v });
  if (cache.size > 2000) for (const [k, e] of cache) if (Date.now() - e.at > CACHE_MS) cache.delete(k);
  return v;
}

export const insightsRouter = Router();
insightsRouter.use(requireFeature('insights'));

const fail = (res: Response, what: string, e: any) => {
  console.error(`Error working out ${what}:`, e);
  res.status(500).json({ error: 'Insights didn’t load. Please try again.' });
};

insightsRouter.get('/sales', async (req: AuthedRequest, res: Response) => {
  const days = periodOf(req.query.days);
  try { res.json(await cached(`${req.merchantId}:sales:${days}`, () => salesInsights(req.merchantId!, days))); }
  catch (e) { fail(res, 'sales insights', e); }
});
insightsRouter.get('/when', async (req: AuthedRequest, res: Response) => {
  const days = periodOf(req.query.days);
  try { res.json(await cached(`${req.merchantId}:when:${days}`, () => whenInsights(req.merchantId!, days))); }
  catch (e) { fail(res, 'when insights', e); }
});
// One page of customers at a time: a busy shop has thousands.
// ?status=due|overdue|…|all  &q=name or number  &offset=0  &limit=25
insightsRouter.get('/customers', requireFeature('insights_customers'), async (req: AuthedRequest, res: Response) => {
  try {
    const all = await cached(`${req.merchantId}:customers`, () => customerInsights(req.merchantId!));
    const status = String(req.query.status || 'all');
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
    const qd = q.replace(/\D/g, '');
    const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
    const limit = Math.max(1, Math.min(100, Math.floor(Number(req.query.limit) || 25)));
    const match = all.customers.filter(c => (status === 'all' || c.status === status)
      && (!q || String(c.name || '').toLowerCase().includes(q) || (qd.length >= 3 && c.phone.includes(qd))));
    const { customers: _all, ...rest } = all;
    res.json({ ...rest, status, q, offset, matches: match.length, list: match.slice(offset, offset + limit) });
  } catch (e) { fail(res, 'customer insights', e); }
});
insightsRouter.get('/export/:kind', requireFeature('insights_export'), async (req: AuthedRequest, res: Response) => {
  const kind = String(req.params.kind).replace(/\.csv$/, '');
  if (kind === 'customers' && !(await hasFeature(req.merchantId!, 'insights_customers'))) {
    return res.status(403).json({ error: OFF_MESSAGE, feature: 'insights_customers' });
  }
  const days = periodOf(req.query.days);
  try {
    const rows = await exportRows(req.merchantId!, kind, days);
    if (!rows) return res.status(404).json({ error: 'No such download.' });
    const R = rangeOf(days);
    const name = kind === 'customers' ? `yanvio-customers-${R.today}.csv` : `yanvio-${kind}-${R.from}-to-${R.to}.csv`;
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${name}"`);
    res.set('Access-Control-Expose-Headers', 'Content-Disposition'); // the dashboard is on another site
    res.set('Cache-Control', 'no-store');
    res.send(csv(rows));
  } catch (e) { fail(res, `the ${kind} download`, e); }
});

// All-time totals for the Orders page (every order, not only the latest
// 100 the dashboard loads). For every shop: no switch needed.
export async function orderTotals(mid: number) {
  const [r]: any = await pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN total_amount ELSE 0 END), 0) AS taken
     FROM orders WHERE merchant_id = ?`, [mid]);
  return { orders: Number(r[0]?.n) || 0, taken: round2(Number(r[0]?.taken) || 0) };
}
