// src/migrate_v15.ts
// ─────────────────────────────────────────────────────────────
// Stock counts.
//
//   products.stock_qty        how many are left; NULL = not counted
//                             (every product starts this way, so no
//                             shop changes until it types a number)
//   products.low_stock_at     the dashboard warns at or below this;
//                             NULL = 5
//   order_items.stock_taken   how many each order line took off the
//                             count, so a cancelled order can put
//                             exactly that back
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v15.ts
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
  console.log('⏳ Migration v15 — stock counts\n');

  await step('Add products.stock_qty (how many are left; empty = not counted)',
    'ALTER TABLE products ADD COLUMN stock_qty INT NULL DEFAULT NULL');
  await step('Add products.low_stock_at (warn at or below; empty = 5)',
    'ALTER TABLE products ADD COLUMN low_stock_at INT NULL DEFAULT NULL');
  await step('Add order_items.stock_taken (what each order line took)',
    'ALTER TABLE order_items ADD COLUMN stock_taken INT NOT NULL DEFAULT 0');

  console.log('\n🎉 Migration v15 complete.');
  console.log('   Every product starts as not counted. A shop counts an item by typing how many it has, under ✏️ Edit on the Products page.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
