// src/migrate_v13.ts
// ─────────────────────────────────────────────────────────────
// Yanvio subscriptions: what each shop pays Yanvio.
//
//   billing_settings   the settings on the Admin page: billing on/off,
//                      free trial, warnings and reminders, VAT
//   billing_plans      the plans on sale: name, price before VAT, what's included
//   merchant_billing   each shop: free trial, Stripe subscription, exempt,
//                      when a payment failed
//   billing_reminders  the reminders each shop has had, so none goes twice
//   billing_events     the Stripe events already handled, so none counts twice
//
// It adds one plan, "Yanvio", at £20 a month + VAT. Change the price,
// the words or add plans on the Admin page.
//
// The shops already on Yanvio are marked exempt (test accounts), on
// the first run only. Change any of them on the Admin page later.
//
// Billing stays OFF until it's switched on on the Admin page.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v13.ts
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

const FEATURES = [
  'Customers order on WhatsApp from swipeable product cards',
  'Basket, delivery address and a Pay button in the chat',
  'Payments go straight to your own Stripe account',
  'Minimum order, delivery charge and VAT worked out for you',
  'Receipts with your VAT number',
  'Your logo on the WhatsApp menu',
  'Live orders dashboard',
].join('\n');

const migrate = async () => {
  console.log('⏳ Migration v13 — Yanvio subscriptions\n');

  await step('Create billing_settings',
    `CREATE TABLE billing_settings (
       name VARCHAR(64) NOT NULL PRIMARY KEY,
       value TEXT NOT NULL,
       updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  await step('Create billing_plans',
    `CREATE TABLE billing_plans (
       id INT AUTO_INCREMENT PRIMARY KEY,
       code VARCHAR(40) NOT NULL,
       name VARCHAR(60) NOT NULL,
       description VARCHAR(200) NOT NULL DEFAULT '',
       features TEXT NULL,
       price_pence INT NOT NULL,
       billing_interval VARCHAR(10) NOT NULL DEFAULT 'month',
       active TINYINT(1) NOT NULL DEFAULT 1,
       sort_order INT NOT NULL DEFAULT 0,
       stripe_product_id VARCHAR(64) NULL,
       stripe_price_id VARCHAR(64) NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       UNIQUE KEY uniq_billing_plan_code (code)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  await step('Create merchant_billing',
    `CREATE TABLE merchant_billing (
       merchant_id INT NOT NULL PRIMARY KEY,
       exempt TINYINT(1) NOT NULL DEFAULT 0,
       trial_ends_at DATETIME NULL,
       plan_code VARCHAR(40) NULL,
       status VARCHAR(24) NULL,
       stripe_customer_id VARCHAR(64) NULL,
       stripe_subscription_id VARCHAR(64) NULL,
       livemode TINYINT(1) NULL,
       period_end DATETIME NULL,
       cancel_at_period_end TINYINT(1) NOT NULL DEFAULT 0,
       past_due_since DATETIME NULL,
       updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       KEY idx_merchant_billing_customer (stripe_customer_id),
       KEY idx_merchant_billing_trial (trial_ends_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  await step('Create billing_reminders',
    `CREATE TABLE billing_reminders (
       merchant_id INT NOT NULL,
       kind VARCHAR(60) NOT NULL,
       sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       PRIMARY KEY (merchant_id, kind)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  await step('Create billing_events',
    `CREATE TABLE billing_events (
       event_id VARCHAR(100) NOT NULL PRIMARY KEY,
       type VARCHAR(80) NOT NULL,
       received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  // The first plan, only if there's none yet.
  const [p]: any = await pool.query(
    `INSERT INTO billing_plans (code, name, description, features, price_pence, billing_interval, active, sort_order)
     SELECT 'standard', 'Yanvio', 'Everything you need to take orders on WhatsApp.', ?, 2000, 'month', 1, 1
     FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM billing_plans)`,
    [FEATURES]
  );
  if (p.affectedRows) console.log('✅ Plan added: "Yanvio", £20.00 a month + VAT (change it on the Admin page)');
  else console.log('↩️  Plans are already there — skipping');

  // The shops already on Yanvio are test accounts: exempt, on the first run only.
  const [done]: any = await pool.query("SELECT 1 FROM billing_settings WHERE name = '_v13_exempted'");
  if (!done.length) {
    const [shops]: any = await pool.query('SELECT id, business_name FROM merchants ORDER BY id');
    if (shops.length) {
      await pool.query(
        'INSERT INTO merchant_billing (merchant_id, exempt) VALUES ? ON DUPLICATE KEY UPDATE exempt = 1',
        [shops.map((s: any) => [s.id, 1])]
      );
    }
    await pool.query("INSERT INTO billing_settings (name, value) VALUES ('_v13_exempted', ?)", [new Date().toISOString()]);
    console.log(`✅ ${shops.length} shop(s) already on Yanvio marked exempt (they never pay; change that on the Admin page):`);
    for (const s of shops) console.log(`     shop ${s.id}  ${s.business_name}`);
  } else {
    console.log('↩️  Shops already on Yanvio were marked exempt on the first run — skipping');
  }

  console.log('\n🎉 Migration v13 complete.');
  console.log('   Billing is OFF: every shop works as before until it is switched on on the Admin page.');
  console.log('   Put your own shop number from the list above in ADMIN_MERCHANT_IDS on Render to see the Admin page.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
