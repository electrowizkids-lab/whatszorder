// src/migrate_v12.ts
// ─────────────────────────────────────────────────────────────
// Shop logo, and the setup page for new shops.
//
//   merchants.logo_url            the logo the shop uploaded (Cloudinary):
//                                 shown above the WhatsApp menu and in the
//                                 corner of drawn product cards
//   merchants.setup_completed_at  when the shop pressed "Save and finish"
//                                 on the setup page; until then it lands
//                                 there after logging in
//
// Shops already using Yanvio (with products, a Stripe account or
// orders) count as set up, so they keep landing on Orders.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v12.ts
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
  console.log('⏳ Migration v12 — shop logo, and setup for new shops\n');

  await step('Add merchants.logo_url',
    `ALTER TABLE merchants ADD COLUMN logo_url VARCHAR(500) NULL`);
  await step('Add merchants.setup_completed_at',
    `ALTER TABLE merchants ADD COLUMN setup_completed_at DATETIME NULL`);

  const [r]: any = await pool.query(
    `UPDATE merchants m SET setup_completed_at = NOW()
     WHERE setup_completed_at IS NULL AND (
       EXISTS (SELECT 1 FROM products p WHERE p.merchant_id = m.id) OR
       EXISTS (SELECT 1 FROM merchant_payment_accounts a WHERE a.merchant_id = m.id) OR
       EXISTS (SELECT 1 FROM orders o WHERE o.merchant_id = m.id)
     )`
  );
  console.log(`✅ ${r.affectedRows} shop(s) already in use marked as set up`);

  console.log('\n🎉 Migration v12 complete.');
  console.log('   Shops can upload a logo; new shops get the setup page after logging in.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
