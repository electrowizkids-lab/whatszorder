// src/migrate_v9.ts
// ─────────────────────────────────────────────────────────────
// Delivery addresses.
//
//   orders.delivery_address      where THIS order goes, as the customer
//                                confirmed it at checkout
//   orders.delivery_pin          "lat,lng" when they also sent a location
//                                pin (handy for the driver), else NULL
//   customers.delivery_address   their last address, offered next time
//   customers.delivery_pin       the pin that went with it
//
// Everything is NULL until a customer gives an address; old orders
// simply have none.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v9.ts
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
  console.log('⏳ Migration v9 — delivery addresses\n');

  await step('Add orders.delivery_address',
    `ALTER TABLE orders ADD COLUMN delivery_address VARCHAR(400) NULL AFTER delivery_fee`);
  await step('Add orders.delivery_pin',
    `ALTER TABLE orders ADD COLUMN delivery_pin VARCHAR(40) NULL AFTER delivery_address`);
  await step('Add customers.delivery_address',
    `ALTER TABLE customers ADD COLUMN delivery_address VARCHAR(400) NULL`);
  await step('Add customers.delivery_pin',
    `ALTER TABLE customers ADD COLUMN delivery_pin VARCHAR(40) NULL AFTER delivery_address`);

  console.log('\n🎉 Migration v9 complete.');
  console.log('   The bot can now ask for, remember and pass on delivery addresses.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
