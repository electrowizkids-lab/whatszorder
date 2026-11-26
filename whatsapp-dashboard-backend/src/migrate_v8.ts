// src/migrate_v8.ts
// ─────────────────────────────────────────────────────────────
// Minimum order + delivery charge, set by each merchant in Settings.
//
//   merchants.min_order_value     basket subtotal (items only) needed
//                                 before the bot offers Place order
//   merchants.delivery_fee        added to every order that meets it
//   merchants.free_delivery_over  subtotal at which delivery is free
//                                 (NULL = never)
//   orders.delivery_fee           what THIS order was charged, frozen
//                                 at the time — changing the setting
//                                 later never rewrites old orders
//
// Everything defaults to 0 / NULL, which means "off": no merchant's
// bot behaves any differently until they type a value in Settings.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v8.ts
// Safe to re-run.
// ─────────────────────────────────────────────────────────────
import pool from './db';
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
  console.log('⏳ Migration v8 — minimum order + delivery charge\n');

  await step('Add merchants.min_order_value',
    `ALTER TABLE merchants ADD COLUMN min_order_value DECIMAL(10,2) NOT NULL DEFAULT 0`);
  await step('Add merchants.delivery_fee',
    `ALTER TABLE merchants ADD COLUMN delivery_fee DECIMAL(10,2) NOT NULL DEFAULT 0`);
  await step('Add merchants.free_delivery_over',
    `ALTER TABLE merchants ADD COLUMN free_delivery_over DECIMAL(10,2) NULL`);

  // total_amount stays "what the customer pays" (items + delivery), so
  // every existing report and the Stripe webhook keep working unchanged.
  await step('Add orders.delivery_fee',
    `ALTER TABLE orders ADD COLUMN delivery_fee DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER total_amount`);

  console.log('\n🎉 Migration v8 complete.');
  console.log('   Merchants can now set a minimum order and a delivery charge in Settings.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
