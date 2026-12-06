// src/stock.ts — stock counts (migrate_v15)
// ─────────────────────────────────────────────────────────────
// A shop can count how many it has left of anything a customer can
// buy: a product, or each option of a product (products.stock_qty).
// NULL means "not counted", which is how every product starts, so
// nothing changes for a shop until it types a number.
//
//   • When an order is placed, its items come off the counts in one
//     transaction, so two customers can never both buy the last one.
//     Each order line keeps what it took (order_items.stock_taken).
//   • When the order is cancelled, they go back on.
//   • At 0 the item leaves the WhatsApp menu until it's restocked.
//   • products.low_stock_at: at or below this the dashboard warns in
//     red (NULL = LOW_STOCK_DEFAULT).
//
// Before migrate_v15 every function here quietly does nothing (and the
// log says why, once), so the bot and the dashboard work as before.
// ─────────────────────────────────────────────────────────────
import pool from './db';

export const LOW_STOCK_DEFAULT = 5;
export const STOCK_MAX = 999999;

export type Stock = { left: number; warnAt: number };

let warned = false;
function warnOnce(e: any) {
  if (!warned) console.error('⚠️ Stock counts unavailable (has migrate_v15 run?):', e.message);
  warned = true;
}
const notMigrated = (e: any) => e?.code === 'ER_BAD_FIELD_ERROR';

// The counted items of a shop, or of just these ids: id → what's left.
// Items that aren't counted are simply not in the map.
export async function stockOf(merchantId: number, ids?: number[]): Promise<Map<number, Stock>> {
  const out = new Map<number, Stock>();
  if (ids && !ids.length) return out;
  try {
    const [rows]: any = await pool.query(
      `SELECT id, stock_qty, low_stock_at FROM products
       WHERE merchant_id = ? AND stock_qty IS NOT NULL${ids ? ' AND id IN (?)' : ''}`,
      ids ? [merchantId, ids] : [merchantId]
    );
    for (const r of rows) {
      out.set(Number(r.id), {
        left: Math.max(0, Number(r.stock_qty)),
        warnAt: r.low_stock_at === null || r.low_stock_at === undefined ? LOW_STOCK_DEFAULT : Number(r.low_stock_at),
      });
    }
  } catch (e: any) {
    warnOnce(e); // shown as not counted; placing the order checks again
  }
  return out;
}

export type Taken = Map<number, number>; // product id → how many came off its count
// ok false: nothing was taken; left says what there is of each counted item.
export type TakeResult = { ok: boolean; taken: Taken; left: Map<number, number> };

// Takes a basket's items off the counts, all or nothing. When something
// has fewer left than the basket wants, nothing is taken and `left` says
// what there is of each counted item.
export async function takeStock(merchantId: number, lines: { product_id: number; qty: number }[]): Promise<TakeResult> {
  const need = new Map<number, number>();
  for (const l of lines) need.set(l.product_id, (need.get(l.product_id) || 0) + l.qty);
  if (!need.size) return { ok: true, taken: new Map(), left: new Map() };
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let rows: any[];
    try {
      [rows] = (await conn.query(
        'SELECT id, stock_qty FROM products WHERE merchant_id = ? AND id IN (?) AND stock_qty IS NOT NULL FOR UPDATE',
        [merchantId, [...need.keys()]]
      )) as any;
    } catch (e: any) {
      await conn.rollback();
      if (!notMigrated(e)) throw e;
      warnOnce(e);
      return { ok: true, taken: new Map(), left: new Map() };
    }
    const left = new Map<number, number>(rows.map((r: any) => [Number(r.id), Math.max(0, Number(r.stock_qty))]));
    if ([...left].some(([id, n]) => (need.get(id) || 0) > n)) {
      await conn.rollback();
      return { ok: false, taken: new Map(), left };
    }
    for (const id of left.keys()) {
      await conn.query('UPDATE products SET stock_qty = stock_qty - ? WHERE id = ?', [need.get(id), id]);
    }
    await conn.commit();
    return { ok: true, taken: new Map([...left.keys()].map(id => [id, need.get(id)!])), left };
  } catch (e) {
    try { await conn.rollback(); } catch { /* the connection is gone */ }
    throw e;
  } finally {
    conn.release();
  }
}

// Puts stock back that was taken for an order that then couldn't be saved.
export async function giveBackStock(taken: Taken) {
  for (const [id, n] of taken) {
    if (n > 0) await pool.query('UPDATE products SET stock_qty = stock_qty + ? WHERE id = ? AND stock_qty IS NOT NULL', [n, id]);
  }
}

// A cancelled order puts back what it took, line by line, once: a second
// call finds nothing left to give back. Items the shop has stopped
// counting since stay uncounted. Returns how many items went back.
export async function releaseOrderStock(orderId: number): Promise<number> {
  let conn: any;
  try {
    conn = await pool.getConnection();
  } catch (e: any) {
    console.error('⚠️ Stock not put back for a cancelled order:', e.message);
    return 0;
  }
  try {
    await conn.beginTransaction();
    const [rows]: any = await conn.query(
      'SELECT id, product_id, stock_taken FROM order_items WHERE order_id = ? AND stock_taken > 0 FOR UPDATE', [orderId]
    );
    let n = 0;
    for (const r of rows) {
      await conn.query('UPDATE products SET stock_qty = stock_qty + ? WHERE id = ? AND stock_qty IS NOT NULL', [r.stock_taken, r.product_id]);
      await conn.query('UPDATE order_items SET stock_taken = 0 WHERE id = ?', [r.id]);
      n += Number(r.stock_taken);
    }
    await conn.commit();
    return n;
  } catch (e: any) {
    try { await conn.rollback(); } catch { /* the connection is gone */ }
    if (notMigrated(e)) warnOnce(e);
    else console.error('⚠️ Stock not put back for a cancelled order:', e.message);
    return 0;
  } finally {
    conn.release();
  }
}
