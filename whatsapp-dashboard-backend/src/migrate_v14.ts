// src/migrate_v14.ts
// ─────────────────────────────────────────────────────────────
// Insights for UK shops, and Admin's feature switches.
//
//   feature_settings   each feature for every shop: on or off for all
//                      shops, and the emergency off
//   plan_features      the features each plan includes
//   merchant_features  a shop's own switch: on or off, until a date,
//                      with a note
//   admin_audit        every change made on the Admin page: who, when,
//                      before and after
//   orders index       (merchant_id, created_at), so Insights can read a
//                      shop's orders by date quickly
//
// Every feature starts OFF for every shop: nothing changes until it's
// switched on on the Admin page.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v14.ts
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
  console.log('⏳ Migration v14 — Insights and feature switches\n');

  await step('Create feature_settings (each feature, for every shop)', `
    CREATE TABLE feature_settings (
      feature_key VARCHAR(40) NOT NULL,
      everyone    ENUM('on','off') NULL,
      kill_switch TINYINT(1) NOT NULL DEFAULT 0,
      updated_by  INT NULL,
      updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (feature_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  await step('Create plan_features (what each plan includes)', `
    CREATE TABLE plan_features (
      plan_code   VARCHAR(40) NOT NULL,
      feature_key VARCHAR(40) NOT NULL,
      created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (plan_code, feature_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  await step('Create merchant_features (a shop’s own switches)', `
    CREATE TABLE merchant_features (
      merchant_id INT NOT NULL,
      feature_key VARCHAR(40) NOT NULL,
      state       ENUM('on','off') NOT NULL,
      ends_at     DATETIME NULL,
      limit_value INT NULL,
      note        VARCHAR(200) NULL,
      updated_by  INT NULL,
      updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (merchant_id, feature_key),
      KEY idx_mf_feature (feature_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  await step('Create admin_audit (the Admin page’s history)', `
    CREATE TABLE admin_audit (
      id          BIGINT NOT NULL AUTO_INCREMENT,
      admin_id    INT NULL,
      merchant_id INT NULL,
      area        VARCHAR(20) NOT NULL,
      what        VARCHAR(200) NOT NULL,
      before_json TEXT NULL,
      after_json  TEXT NULL,
      note        VARCHAR(200) NULL,
      created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_audit_created (created_at),
      KEY idx_audit_merchant (merchant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  await step('Index orders by shop and date (for Insights)',
    'ALTER TABLE orders ADD INDEX idx_orders_merchant_created (merchant_id, created_at)');

  console.log('\n🎉 Migration v14 complete.');
  console.log('   Insights is OFF for every shop. Switch it on for a shop, a plan or all shops in Admin → Feature switches.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
