// src/migrate_v10.ts
// ─────────────────────────────────────────────────────────────
// VAT.
//
//   merchants.vat_rate            NULL = not VAT registered (the default),
//                                 else 0, 5 or 20 — the UK rates
//   merchants.prices_include_vat  1 = product prices already include VAT
//                                 (shops selling to the public), 0 = VAT is
//                                 added at checkout (trade prices)
//   orders.vat_rate               the rate this order was charged at
//   orders.vat_amount             the VAT in its total (added or included)
//   orders.vat_included           1 = included in the prices, 0 = added on top
//
// Nothing changes for any shop until it picks a rate in Settings.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v10.ts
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
  console.log('⏳ Migration v10 — VAT\n');

  await step('Add merchants.vat_rate',
    `ALTER TABLE merchants ADD COLUMN vat_rate DECIMAL(5,2) NULL`);
  await step('Add merchants.prices_include_vat',
    `ALTER TABLE merchants ADD COLUMN prices_include_vat TINYINT(1) NOT NULL DEFAULT 1`);
  await step('Add orders.vat_rate',
    `ALTER TABLE orders ADD COLUMN vat_rate DECIMAL(5,2) NULL`);
  await step('Add orders.vat_amount',
    `ALTER TABLE orders ADD COLUMN vat_amount DECIMAL(10,2) NOT NULL DEFAULT 0`);
  await step('Add orders.vat_included',
    `ALTER TABLE orders ADD COLUMN vat_included TINYINT(1) NULL`);

  console.log('\n🎉 Migration v10 complete.');
  console.log('   Shops can now set their VAT rate in Settings; until they do, nothing changes.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
