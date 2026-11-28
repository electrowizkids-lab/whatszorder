// src/migrate_v11.ts
// ─────────────────────────────────────────────────────────────
// VAT per product, and receipts.
//
//   products.vat_rate          NULL = the shop's rate (the default), else
//                              0, 5 or 20 for this product and its options
//   order_items.vat_rate       the rate each line was charged at
//   orders.vat_breakdown       the order's VAT rate by rate (JSON)
//   orders.receipt_token       the key in the order's receipt link
//   merchants.vat_number       shown on receipts
//   merchants.business_address shown on receipts
//
// Existing orders get their receipt key, and VAT orders from before
// this update get their lines' rate, so their receipts work too.
// Nothing changes for any shop until it sets these in the dashboard.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v11.ts
// Safe to re-run.
// ─────────────────────────────────────────────────────────────
import pool from './db';
import crypto from 'crypto';
import dotenv from 'dotenv';
dotenv.config();

const TOLERATE = new Set([
  'ER_TABLE_EXISTS_ERROR', 'ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME',
  'ER_CANT_DROP_FIELD_OR_KEY', 'ER_DUP_ENTRY', 'ER_FK_DUP_NAME',
]);

async function step(label: string, sql: string, params: any[] = []) {
  try {
    await pool.query(sql, params);
    console.log(`✅ ${label}`);
  } catch (e: any) {
    if (TOLERATE.has(e.code)) console.log(`↩️  ${label} — already done, skipping`);
    else { console.error(`❌ ${label} failed:`, e.message); throw e; }
  }
}

const migrate = async () => {
  console.log('⏳ Migration v11 — VAT per product, and receipts\n');

  await step('Add products.vat_rate',
    `ALTER TABLE products ADD COLUMN vat_rate DECIMAL(5,2) NULL`);
  await step('Add order_items.vat_rate',
    `ALTER TABLE order_items ADD COLUMN vat_rate DECIMAL(5,2) NULL`);
  await step('Add orders.vat_breakdown',
    `ALTER TABLE orders ADD COLUMN vat_breakdown TEXT NULL`);
  await step('Add orders.receipt_token',
    `ALTER TABLE orders ADD COLUMN receipt_token VARCHAR(32) NULL`);
  await step('Index orders.receipt_token',
    `ALTER TABLE orders ADD UNIQUE KEY uq_orders_receipt_token (receipt_token)`);
  await step('Add merchants.vat_number',
    `ALTER TABLE merchants ADD COLUMN vat_number VARCHAR(20) NULL`);
  await step('Add merchants.business_address',
    `ALTER TABLE merchants ADD COLUMN business_address VARCHAR(300) NULL`);

  // Existing VAT orders had one rate, so each of their lines had it too.
  const [lines]: any = await pool.query(
    `UPDATE order_items oi JOIN orders o ON o.id = oi.order_id
     SET oi.vat_rate = o.vat_rate
     WHERE oi.vat_rate IS NULL AND o.vat_rate IS NOT NULL`
  );
  console.log(`✅ VAT rate filled in on ${lines.affectedRows} line(s) of earlier VAT orders`);

  // A receipt key for every existing order: 128 random bits each, set
  // 200 orders at a time.
  const [todo]: any = await pool.query('SELECT id FROM orders WHERE receipt_token IS NULL');
  for (let i = 0; i < todo.length; i += 200) {
    const ids: number[] = todo.slice(i, i + 200).map((o: any) => o.id);
    const cases = ids.map(() => 'WHEN ? THEN ?').join(' ');
    const params = ids.flatMap(id => [id, crypto.randomBytes(16).toString('base64url')]);
    await pool.query(
      `UPDATE orders SET receipt_token = CASE id ${cases} END WHERE id IN (?) AND receipt_token IS NULL`,
      [...params, ids]
    );
  }
  console.log(`✅ Receipt links made for ${todo.length} existing order(s)`);

  console.log('\n🎉 Migration v11 complete.');
  console.log('   Shops can now set a VAT rate per product, and their VAT number and address for receipts.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
