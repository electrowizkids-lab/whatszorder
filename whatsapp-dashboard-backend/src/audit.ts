// src/audit.ts — the Admin page's history: every change, who made it, when,
// and what it was before and after. Writing it never stops the change itself.
import pool from './db';

let warned = false;

export async function audit(adminId: number | undefined, area: 'features' | 'billing', what: string,
  opts: { merchantId?: number | null; before?: any; after?: any; note?: string | null } = {}): Promise<void> {
  const j = (v: any) => (v === undefined ? null : JSON.stringify(v));
  try {
    await pool.query(
      `INSERT INTO admin_audit (admin_id, merchant_id, area, what, before_json, after_json, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [adminId ?? null, opts.merchantId ?? null, area, what.slice(0, 200), j(opts.before), j(opts.after),
        opts.note ? String(opts.note).slice(0, 200) : null]
    );
  } catch (e: any) {
    if (!warned) console.warn('⚠️ Admin history not saved (has migrate_v14 run?):', e?.message || e);
    warned = true;
  }
}

export async function history(limit = 100, merchantId?: number): Promise<any[]> {
  const n = Math.max(1, Math.min(500, Math.floor(limit)));
  const [rows]: any = await pool.query(
    `SELECT a.id, a.admin_id, a.merchant_id, a.area, a.what, a.before_json, a.after_json, a.note, a.created_at,
            m.business_name AS shop_name, ad.business_name AS admin_name
     FROM admin_audit a
     LEFT JOIN merchants m ON m.id = a.merchant_id
     LEFT JOIN merchants ad ON ad.id = a.admin_id
     ${merchantId ? 'WHERE a.merchant_id = ?' : ''}
     ORDER BY a.id DESC LIMIT ${n}`,
    merchantId ? [merchantId] : []
  );
  const parse = (s: any) => { try { return s == null ? null : JSON.parse(s); } catch { return s; } };
  return rows.map((r: any) => ({
    id: Number(r.id), area: r.area, what: r.what, note: r.note, at: r.created_at,
    admin: r.admin_id ? { id: r.admin_id, name: r.admin_name } : null,
    shop: r.merchant_id ? { id: r.merchant_id, name: r.shop_name } : null,
    before: parse(r.before_json), after: parse(r.after_json),
  }));
}
