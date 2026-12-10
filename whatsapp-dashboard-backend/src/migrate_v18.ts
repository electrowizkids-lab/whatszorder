// src/migrate_v18.ts
// ─────────────────────────────────────────────────────────────
// The WhatsApp welcome, Track order, and orders taken by phone.
//
//   merchants.welcome_message   the shop's own welcome text, with {shop}
//                               and {name} filled in; NULL = the default
//   merchants.welcome_on        0 = "hi" goes straight to the menu, as
//                               before; NULL or 1 = the welcome
//   merchants.call_number       the number customers can call; NULL = the
//                               shop's WhatsApp number
//   orders.source               'phone' for an order the shop took by
//                               phone; NULL = ordered on WhatsApp
//   orders.wa_status            how a phone order reached the customer:
//                               sent, template, waiting or failed
//   orders.wa_error             why it hasn't, in plain words
//   conversation_state.human_requested_at
//                               when the customer tapped "Chat with us"
//                               (the dashboard shows it until the shop
//                               replies)
//   wa_templates                the WhatsApp message templates Yanvio has
//                               added to each shop's WhatsApp account, and
//                               whether WhatsApp has approved them
//
// Until this has run, "hi" gets the menu as before, and the Orders page
// has no New order button.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v18.ts
// Safe to re-run.
// ─────────────────────────────────────────────────────────────
import pool from './db';
import dotenv from 'dotenv';
dotenv.config();

const TOLERATE = new Set(['ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME', 'ER_CANT_DROP_FIELD_OR_KEY']);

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
  console.log('⏳ Migration v18 — WhatsApp welcome, Track order, phone orders\n');

  await step('Add merchants.welcome_message (the shop’s welcome text; empty = the default)',
    'ALTER TABLE merchants ADD COLUMN welcome_message TEXT CHARACTER SET utf8mb4 NULL DEFAULT NULL');
  await step('Add merchants.welcome_on (0 = "hi" goes straight to the menu)',
    'ALTER TABLE merchants ADD COLUMN welcome_on TINYINT NULL DEFAULT NULL');
  await step('Add merchants.call_number (the number customers can call; empty = the WhatsApp number)',
    'ALTER TABLE merchants ADD COLUMN call_number VARCHAR(30) NULL DEFAULT NULL');
  await step('Add orders.source (phone = taken by phone)',
    'ALTER TABLE orders ADD COLUMN source VARCHAR(10) NULL DEFAULT NULL');
  await step('Add orders.wa_status (how a phone order reached the customer)',
    'ALTER TABLE orders ADD COLUMN wa_status VARCHAR(12) NULL DEFAULT NULL');
  await step('Add orders.wa_error (why it hasn’t)',
    'ALTER TABLE orders ADD COLUMN wa_error VARCHAR(255) NULL DEFAULT NULL');
  await step('Index orders.wa_status (phone orders still to send)',
    'ALTER TABLE orders ADD INDEX idx_orders_wa_status (wa_status)');
  await step('Add conversation_state.human_requested_at (the customer asked to chat)',
    'ALTER TABLE conversation_state ADD COLUMN human_requested_at DATETIME NULL DEFAULT NULL');

  try {
    const [r]: any = await pool.query(`
      CREATE TABLE IF NOT EXISTS wa_templates (
        id INT AUTO_INCREMENT PRIMARY KEY,
        waba_id VARCHAR(40) NOT NULL,
        name VARCHAR(64) NOT NULL,
        language VARCHAR(10) NOT NULL,
        status VARCHAR(20) NOT NULL,
        category VARCHAR(20) NULL,
        meta_id VARCHAR(40) NULL,
        reason VARCHAR(255) NULL,
        url VARCHAR(255) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        checked_at TIMESTAMP NULL DEFAULT NULL,
        UNIQUE KEY uq_wa_template (waba_id, name, language)
      ) CHARACTER SET utf8mb4`);
    if (r.warningStatus) console.log('↩️  Create wa_templates — already done, skipping');
    else console.log('✅ Create wa_templates (the WhatsApp messages for phone orders)');
  } catch (e: any) {
    console.error('❌ Create wa_templates failed:', e.message);
    throw e;
  }

  console.log('\n🎉 Migration v18 complete.');
  console.log('   Once the new code is live, "hi" gets the shop’s welcome, and the Orders page has + New order.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
