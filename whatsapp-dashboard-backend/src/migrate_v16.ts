// src/migrate_v16.ts
// ─────────────────────────────────────────────────────────────
// The new WhatsApp menu: a menu board picture, sections, and dishes
// with a short description and dietary marks.
//
//   products.section       the menu section, e.g. "Starters"; NULL = none
//                          (an option takes its product's section)
//   products.description   one short line, e.g. "Crisp pastry, spiced
//                          potato & peas"; NULL = none
//   products.tags          marks, comma separated: v, vg, gf, halal,
//                          spicy, new, popular; NULL = none
//   merchants.menu_colour  the board's colour, e.g. #6B1D2A; NULL = picked
//                          from the shop's logo
//   merchants.sells_food   1 = food and drink (the board says "Our menu"
//                          and carries the allergy note), 0 = other
//                          products; NULL = worked out from the products
//
// Until this has run, customers get the menu as before (swipeable cards
// of every product). Nothing changes for a shop until it adds sections,
// descriptions or marks: its whole range is then one section.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v16.ts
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
  console.log('⏳ Migration v16 — the new WhatsApp menu\n');

  await step('Add products.section (the menu section; empty = none)',
    'ALTER TABLE products ADD COLUMN section VARCHAR(40) NULL DEFAULT NULL');
  await step('Add products.description (one short line about the item)',
    'ALTER TABLE products ADD COLUMN description VARCHAR(160) NULL DEFAULT NULL');
  await step('Add products.tags (vegetarian, vegan, gluten-free, halal, spicy, new, popular)',
    'ALTER TABLE products ADD COLUMN tags VARCHAR(60) NULL DEFAULT NULL');
  await step('Add merchants.menu_colour (the menu board colour; empty = from the logo)',
    'ALTER TABLE merchants ADD COLUMN menu_colour VARCHAR(7) NULL DEFAULT NULL');
  await step('Add merchants.sells_food (food and drink, or other products; empty = worked out)',
    'ALTER TABLE merchants ADD COLUMN sells_food TINYINT NULL DEFAULT NULL');

  console.log('\n🎉 Migration v16 complete.');
  console.log('   Once the new code is live, "hi" gets the menu board. Add sections, descriptions and marks with ✏️ on the Products page.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
