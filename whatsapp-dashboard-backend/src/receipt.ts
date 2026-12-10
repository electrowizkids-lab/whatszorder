// src/receipt.ts — the customer's receipt page
// ─────────────────────────────────────────────────────────────
// GET /receipt/<token> shows one order as a printable receipt. Customers
// open it from the "🧾 View receipt" button they get once they've paid;
// shops open it from the Receipt link on the dashboard's order card.
// "Print or save as PDF" gives a business customer a VAT receipt for
// its books.
//
// The token is 128 random bits stored on the order (migrate_v11), so a
// link can't be guessed and keeps working after a restart. The page is
// kept out of search engines and caches.
//
// What it shows follows HMRC's rules for VAT invoices: the shop's name,
// address and VAT number; when it was paid; what was bought, with each
// item's VAT rate; and for each rate the amount before VAT, the VAT and
// the total.
// ─────────────────────────────────────────────────────────────
import type { Request, Response } from 'express';
import crypto from 'crypto';
import pool from './db';

export type VatLine = { rate: number; items: number; delivery: number; vat: number };
const VAT_RATES = [0, 5, 20];

// ── VAT numbers ──────────────────────────────────────────────
// Accepts "GB 123 4567 89", "123456789", "gb123-4567-89", the 12-digit
// branch form, GD/HA numbers (government departments, health
// authorities) and the XI prefix (Northern Ireland). Stored compact with
// its prefix, "GB123456789"; null = no number; 'bad' = not a UK VAT number.
export function vatNumberFrom(raw: any): string | null | 'bad' {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).toUpperCase().replace(/[\s.-]/g, '');
  if (!s) return null;
  let prefix = 'GB';
  if (s.startsWith('GB') || s.startsWith('XI')) { prefix = s.slice(0, 2); s = s.slice(2); }
  if (/^\d{9}$/.test(s) || /^\d{12}$/.test(s) || /^(GD|HA)\d{3}$/.test(s)) return prefix + s;
  return 'bad';
}

// "GB123456789" → "GB 123 4567 89", the way HMRC writes them.
export function formatVatNumber(v: string | null | undefined): string {
  if (!v) return '';
  const p = v.slice(0, 2), n = v.slice(2);
  if (/^\d{9}$/.test(n)) return `${p} ${n.slice(0, 3)} ${n.slice(3, 7)} ${n.slice(7)}`;
  if (/^\d{12}$/.test(n)) return `${p} ${n.slice(0, 3)} ${n.slice(3, 7)} ${n.slice(7, 9)} ${n.slice(9)}`;
  return v;
}

// The shop's address as typed, tidied: one part per line, at most 300
// characters. null = none; 'bad' = too long.
export function addressFrom(raw: any): string | null | 'bad' {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).split(/\r?\n/).map(l => l.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n');
  if (!s) return null;
  return s.length > 300 ? 'bad' : s;
}

// ── links ────────────────────────────────────────────────────
function publicBase(): string | null {
  const b = (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^/\s]+$/.test(b) ? b : null;
}

export const newReceiptToken = () => crypto.randomBytes(16).toString('base64url');

// The page's address. Customers get it only when the server has a public
// https address (Render provides one); the dashboard falls back to the
// address it reached us on.
export function receiptUrl(token: string, req?: Request): string | null {
  const base = publicBase() || (req ? `${req.protocol}://${req.get('host')}` : null);
  return base ? `${base}/receipt/${token}` : null;
}

// An order's token, made the first time it's needed. null on a database
// without migrate_v11.
export async function ensureReceiptToken(orderId: number): Promise<string | null> {
  try {
    await pool.query('UPDATE orders SET receipt_token = ? WHERE id = ? AND receipt_token IS NULL', [newReceiptToken(), orderId]);
    const [rows]: any = await pool.query('SELECT receipt_token FROM orders WHERE id = ?', [orderId]);
    return rows[0]?.receipt_token || null;
  } catch {
    return null;
  }
}

// ── an order's VAT, rate by rate ─────────────────────────────
// From vat_breakdown (orders since migrate_v11), or rebuilt from the
// single rate orders had before that. [] = no VAT on this order.
export function vatLinesOf(o: any, itemsTotal = 0): VatLine[] {
  let raw = o?.vat_breakdown;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = null; } }
  if (Array.isArray(raw)) {
    return raw
      .filter((l: any) => l && VAT_RATES.includes(Number(l.rate)))
      .map((l: any) => ({ rate: Number(l.rate), items: Number(l.items) || 0, delivery: Number(l.delivery) || 0, vat: Number(l.vat) || 0 }));
  }
  if (o?.vat_rate === null || o?.vat_rate === undefined || o?.vat_included === null || o?.vat_included === undefined) return [];
  return [{ rate: Number(o.vat_rate), items: itemsTotal, delivery: Number(o.delivery_fee) || 0, vat: Number(o.vat_amount) || 0 }];
}

// ── the page ─────────────────────────────────────────────────
export type ReceiptData = {
  shop: { name: string; address: string | null; vatNumber: string | null };
  order: {
    no: string; createdAt: Date; status: string; paymentStatus: string;
    total: number; delivery: number; vatIncluded: boolean | null; vatLines: VatLine[];
    customer: string | null; address: string | null;
  };
  items: { name: string; qty: number; unitPrice: number; lineTotal: number; rate: number | null }[];
  payment: { gateway: string; at: Date | null } | null;
};

const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const gbp = (n: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n);
const p = (n: number) => Math.round(Number(n || 0) * 100);
const when = (d: Date) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
}).format(d);

export function renderReceipt(r: ReceiptData): string {
  const { shop, order: o } = r;
  const paid = o.paymentStatus === 'paid';
  const cancelled = o.status === 'cancelled';
  const lines = o.vatLines;
  const hasVat = lines.length > 0 && o.vatIncluded !== null;
  const single = lines.length === 1 ? lines[0].rate : null;

  const kind = !paid ? 'Order summary · not paid'
    : hasVat && shop.vatNumber ? 'VAT receipt' : 'Receipt';
  const status = cancelled && paid ? ['cancelled', 'Paid · order cancelled, refund due']
    : cancelled ? ['cancelled', 'Cancelled']
    : paid ? ['paid', r.payment?.gateway === 'stripe' ? 'Paid by card' : 'Paid']
    : ['unpaid', 'Not paid yet'];
  const date = paid && r.payment?.at ? r.payment.at : o.createdAt;

  // VAT by rate, in pence: net (before VAT), VAT, gross (with VAT)
  const byRate = lines.map(l => {
    const base = p(l.items) + p(l.delivery), vat = p(l.vat);
    return o.vatIncluded ? { rate: l.rate, net: base - vat, vat, gross: base } : { rate: l.rate, net: base, vat, gross: base + vat };
  });
  const netTotal = byRate.reduce((s, x) => s + x.net, 0);
  const taxed = byRate.filter(x => x.vat > 0);
  const deliveryShares = lines.filter(l => p(l.delivery) > 0);
  const deliveryRate = !hasVat || !o.delivery ? '' : deliveryShares.length > 1 ? 'split*' : deliveryShares.length === 1 ? `${deliveryShares[0].rate}%` : single !== null ? `${single}%` : '';

  const rateOf = (it: ReceiptData['items'][number]) => it.rate !== null ? it.rate : single;
  const rows = r.items.map(it => `
      <tr><td>${esc(it.name)}</td><td class="num">${it.qty}</td><td class="num">${gbp(it.unitPrice)}</td>` +
      (hasVat ? `<td class="num">${rateOf(it) === null ? '' : `${rateOf(it)}%`}</td>` : '') +
      `<td class="num">${gbp(it.lineTotal)}</td></tr>`).join('');
  const deliveryRow = o.delivery > 0 ? `
      <tr><td>Delivery</td><td class="num"></td><td class="num"></td>${hasVat ? `<td class="num">${deliveryRate}</td>` : ''}<td class="num">${gbp(o.delivery)}</td></tr>` : '';

  let totals = '';
  if (hasVat && !o.vatIncluded) {
    totals = `<div><span>Total before VAT</span><span>${gbp(netTotal / 100)}</span></div>` +
      taxed.map(x => `<div><span>VAT ${x.rate}%</span><span>${gbp(x.vat / 100)}</span></div>`).join('') +
      `<div class="grand"><span>${paid ? 'Total paid' : 'Total'}</span><span>${gbp(o.total)}</span></div>`;
  } else {
    totals = `<div class="grand"><span>${paid ? 'Total paid' : 'Total'}</span><span>${gbp(o.total)}</span></div>` +
      (hasVat ? taxed.map(x => `<div class="sub"><span>Includes VAT ${x.rate}%</span><span>${gbp(x.vat / 100)}</span></div>`).join('') +
        `<div class="sub"><span>Total before VAT</span><span>${gbp(netTotal / 100)}</span></div>` : '');
  }

  const vatTable = hasVat ? `
    <table class="vat">
      <thead><tr><th>VAT rate</th><th class="num">Before VAT</th><th class="num">VAT</th><th class="num">Total</th></tr></thead>
      <tbody>${byRate.map(x => `<tr><td>${x.rate}%</td><td class="num">${gbp(x.net / 100)}</td><td class="num">${gbp(x.vat / 100)}</td><td class="num">${gbp(x.gross / 100)}</td></tr>`).join('')}</tbody>
    </table>` : '';

  const notes: string[] = [];
  if (hasVat) notes.push(o.vatIncluded ? 'Prices include VAT.' : 'Prices exclude VAT.');
  if (deliveryRate === 'split*') {
    notes.push('* Delivery is charged at the goods’ VAT rates, split by value: ' +
      deliveryShares.map(l => `${gbp(l.delivery)} at ${l.rate}%`).join(', ') + '.');
  }

  const meta: [string, string][] = [['Order', esc(o.no)], [paid ? 'Paid on' : 'Ordered on', esc(when(date))]];
  if (paid && when(o.createdAt) !== when(date)) meta.push(['Ordered on', esc(when(o.createdAt))]);
  meta.push(['Status', `<span class="status ${status[0]}">${esc(status[1])}</span>`]);
  if (o.customer) meta.push(['Customer', esc(o.customer)]);
  if (o.address) meta.push(['Deliver to', esc(o.address)]);

  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(paid ? 'Receipt' : 'Order')} ${esc(o.no)} · ${esc(shop.name)}</title>
<style>
  :root { color-scheme: light; --ink: #1b1f24; --muted: #5d6874; --line: #e3e6ea; --bg: #f2f3f5; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  .paper { max-width: 640px; margin: 28px auto; background: #fff; padding: 30px 28px; border-radius: 14px; box-shadow: 0 1px 3px rgba(0,0,0,.08), 0 8px 24px rgba(0,0,0,.05); }
  h1 { font-size: 21px; margin: 0 0 4px; overflow-wrap: anywhere; }
  .addr { color: var(--muted); white-space: pre-line; }
  .vatno { color: var(--muted); margin-top: 2px; }
  .kind { margin-top: 24px; font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); font-weight: 700; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 5px 16px; margin: 10px 0 0; }
  dt { color: var(--muted); } dd { margin: 0; overflow-wrap: anywhere; }
  .status { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: 13px; font-weight: 600; }
  .paid { background: #e2f3e9; color: #1d6b43; } .unpaid { background: #fff0d4; color: #8a5300; } .cancelled { background: #fde3e3; color: #9b2525; }
  table { width: 100%; border-collapse: collapse; margin-top: 22px; }
  th { text-align: left; font-size: 12px; color: var(--muted); font-weight: 600; border-bottom: 1px solid var(--line); padding: 6px 5px; }
  td { padding: 9px 5px; border-bottom: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .totals { margin: 14px 0 0 auto; width: min(100%, 330px); }
  .totals div { display: flex; justify-content: space-between; gap: 16px; padding: 3px 5px; font-variant-numeric: tabular-nums; }
  .totals .grand { font-weight: 700; font-size: 17px; border-top: 2px solid var(--ink); margin-top: 6px; padding-top: 9px; }
  .totals .sub { color: var(--muted); font-size: 14px; }
  table.vat { margin-top: 26px; font-size: 14px; }
  .note { color: var(--muted); font-size: 13px; margin: 12px 0 0; }
  .actions { margin-top: 26px; }
  button { font: inherit; font-weight: 600; padding: 11px 18px; border-radius: 10px; border: 0; background: var(--ink); color: #fff; cursor: pointer; }
  .foot { margin-top: 28px; padding-top: 14px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12.5px; }
  @media (max-width: 680px) { .paper { margin: 0; border-radius: 0; padding: 24px 16px; box-shadow: none; } th, td { padding-left: 3px; padding-right: 3px; } }
  @media print { body { background: #fff; } .paper { box-shadow: none; margin: 0; max-width: none; padding: 0; } .actions { display: none; } }
</style>
</head>
<body>
<main class="paper">
  <header>
    <h1>${esc(shop.name)}</h1>
    ${shop.address ? `<div class="addr">${esc(shop.address)}</div>` : ''}
    ${shop.vatNumber && hasVat ? `<div class="vatno">VAT no. ${esc(formatVatNumber(shop.vatNumber))}</div>` : ''}
  </header>
  <div class="kind">${esc(kind)}</div>
  <dl>${meta.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
  <table>
    <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th>${hasVat ? '<th class="num">VAT</th>' : ''}<th class="num">Amount</th></tr></thead>
    <tbody>${rows}${deliveryRow}
    </tbody>
  </table>
  <div class="totals">${totals}</div>${vatTable}
  ${notes.map(n => `<p class="note">${esc(n)}</p>`).join('\n  ')}
  <div class="actions"><button type="button" onclick="window.print()">Print or save as PDF</button></div>
  <div class="foot">Ordered on WhatsApp from ${esc(shop.name)} · Receipt by Yanvio</div>
</main>
</body>
</html>`;
}

// A page with a heading and a line of text (also /pay, phoneOrders.ts).
export function plainPage(title: string, text: string) {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${esc(title)}</title>
<style>body{margin:0;background:#f2f3f5;color:#1b1f24;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
main{max-width:520px;margin:12vh auto;padding:0 20px}h1{font-size:20px}</style></head>
<body><main><h1>${esc(title)}</h1><p>${esc(text)}</p></main></body></html>`;
}

async function loadReceipt(token: string): Promise<ReceiptData | null> {
  const [rows]: any = await pool.query(
    `SELECT o.id, o.order_no, o.total_amount, o.delivery_fee, o.status, o.payment_status, o.created_at,
            o.delivery_address, o.vat_rate, o.vat_amount, o.vat_included, o.vat_breakdown,
            c.name AS customer_name, m.business_name, m.business_address, m.vat_number
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     JOIN merchants m ON m.id = o.merchant_id
     WHERE o.receipt_token = ? LIMIT 1`,
    [token]
  );
  if (!rows.length) return null;
  const o = rows[0];
  const [items]: any = await pool.query(
    'SELECT name_snap, qty, unit_price, line_total, vat_rate FROM order_items WHERE order_id = ? ORDER BY id', [o.id]
  );
  const [pays]: any = await pool.query(
    "SELECT gateway, created_at FROM payments WHERE order_id = ? AND status = 'paid' ORDER BY id LIMIT 1", [o.id]
  );
  const itemsTotal = items.reduce((s: number, it: any) => s + Number(it.line_total), 0);
  return {
    shop: { name: o.business_name || 'Shop', address: o.business_address || null, vatNumber: o.vat_number || null },
    order: {
      no: o.order_no, createdAt: new Date(o.created_at), status: o.status, paymentStatus: o.payment_status,
      total: Number(o.total_amount), delivery: Number(o.delivery_fee) || 0,
      vatIncluded: o.vat_included === null || o.vat_included === undefined ? null : Number(o.vat_included) === 1,
      vatLines: vatLinesOf(o, itemsTotal),
      customer: o.customer_name || null, address: o.delivery_address || null,
    },
    items: items.map((it: any) => ({
      name: it.name_snap, qty: Number(it.qty), unitPrice: Number(it.unit_price), lineTotal: Number(it.line_total),
      rate: it.vat_rate === null || it.vat_rate === undefined ? null : Number(it.vat_rate),
    })),
    payment: pays.length ? { gateway: pays[0].gateway, at: pays[0].created_at ? new Date(pays[0].created_at) : null } : null,
  };
}

// GET /receipt/:token, mounted in server.ts (no login: the token is the key).
export async function receiptRoute(req: Request, res: Response) {
  res.set({
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  const token = String(req.params.token || '');
  const missing = () => res.status(404).type('html').send(plainPage('Receipt not found', 'This receipt link isn’t valid. Ask the shop to send it again.'));
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return missing();
  try {
    const data = await loadReceipt(token);
    if (!data) return missing();
    res.type('html').send(renderReceipt(data));
  } catch (e: any) {
    console.error('❌ Receipt page failed:', e.message);
    res.status(500).type('html').send(plainPage('Receipt unavailable', 'Sorry, this receipt can’t be shown right now. Please try again in a minute.'));
  }
}
