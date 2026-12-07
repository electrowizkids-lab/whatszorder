// src/migrate_v17.ts
// ─────────────────────────────────────────────────────────────
// Website enquiries: every message sent from the Contact page on
// yanvio.com is kept here before it is emailed (contact.ts), so none is
// lost if the email can't go at once. The Admin page lists them.
//
//   contact_messages   name, email, phone, message, page; when it came;
//                      when it was emailed (empty = not yet), how many
//                      tries, and the last reason it couldn't go.
//                      Kept for two years, then deleted.
//
// Run once, BEFORE deploying the new code:
//     npx ts-node src/migrate_v17.ts
// Safe to re-run.
// ─────────────────────────────────────────────────────────────
import pool from './db';
import dotenv from 'dotenv';
dotenv.config();

const migrate = async () => {
  console.log('⏳ Migration v17 — website enquiries\n');
  try {
    const [r]: any = await pool.query(`
      CREATE TABLE IF NOT EXISTS contact_messages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        email VARCHAR(160) NULL,
        phone VARCHAR(30) NULL,
        message TEXT NOT NULL,
        page VARCHAR(60) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        emailed_at TIMESTAMP NULL DEFAULT NULL,
        email_attempts INT NOT NULL DEFAULT 0,
        email_error VARCHAR(255) NULL,
        INDEX idx_contact_created (created_at),
        INDEX idx_contact_unsent (emailed_at, created_at)
      ) CHARACTER SET utf8mb4`);
    if (r.warningStatus) console.log('↩️  Create contact_messages — already done, skipping');
    else console.log('✅ Create contact_messages (website enquiries)');
  } catch (e: any) {
    console.error('❌ Create contact_messages failed:', e.message);
    throw e;
  }
  console.log('\n🎉 Migration v17 complete.');
  console.log('   Once the new code is live, the Contact page emails each message to the team, and the Admin page lists them.');
  await pool.end();
  process.exit(0);
};

migrate().catch(async (e) => {
  console.error('\n💥 Migration stopped:', e.message);
  await pool.end();
  process.exit(1);
});
