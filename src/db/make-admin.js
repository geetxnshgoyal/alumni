// Make someone an admin from the terminal:  npm run make-admin -- someone@example.com
//
// - If the account exists, it is promoted to ADMIN right away.
// - If it doesn't exist yet, the email is invited: it becomes ADMIN when it signs up (password or Google).
// - Once a real admin exists, the old demo admin (admin@alumni.test, whose password was public) is
//   removed. Its campaigns, surveys, events and job posts are handed to the new admin first, so nothing is lost.
//   Pass --keep-demo-admin to skip that.
//
// Local database:  npm run make-admin -- someone@example.com
// Live (Render):    npm run make-admin:live -- someone@example.com
//   uses LIVE_DATABASE_URL from your .env (Render -> alumni_db -> Connect -> External Database URL).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });

// --live must switch databases before ./pool connects (dotenv never overrides a value set here).
const LIVE = process.argv.includes('--live');
if (LIVE) {
  if (!process.env.LIVE_DATABASE_URL) {
    console.error('Add LIVE_DATABASE_URL=<Render External Database URL> to your .env first.');
    process.exit(1);
  }
  process.env.DATABASE_URL = process.env.LIVE_DATABASE_URL;
  process.env.DATABASE_SSL = 'true';
}

const { pool, withTransaction } = require('./pool');
const adminAccess = require('../modules/admin/adminAccess.model');
const audit = require('../modules/audit/audit.model');

const DEMO_ADMIN_EMAIL = 'admin@alumni.test';

async function removeDemoAdmin(newAdminId) {
  return withTransaction(async (db) => {
    const { rows } = await db.query('SELECT user_id FROM users WHERE email = $1', [DEMO_ADMIN_EMAIL]);
    if (!rows.length || rows[0].user_id === newAdminId) return null;
    const demoId = rows[0].user_id;

    // Hand over what the demo admin created (campaigns/surveys block the delete; events/jobs would be deleted with it).
    const moved = {};
    for (const [table, column] of [['campaign', 'created_by'], ['survey', 'created_by'], ['event', 'created_by'], ['job_post', 'posted_by']]) {
      moved[table] = (await db.query(`UPDATE ${table} SET ${column} = $1 WHERE ${column} = $2`, [newAdminId, demoId])).rowCount;
    }
    await db.query('DELETE FROM donation WHERE donor_id = $1', [demoId]); // test donations; they block the delete
    await db.query('DELETE FROM users WHERE user_id = $1', [demoId]); // profile, notifications, sessions cascade
    await audit.log({ actorId: newAdminId, action: 'DEMO_ADMIN_REMOVED', entityName: 'users', entityId: demoId }, db);
    return moved;
  });
}

async function main() {
  const email = (process.argv.slice(2).find((a) => !a.startsWith('--')) || '').trim().toLowerCase();
  const keepDemo = process.argv.includes('--keep-demo-admin');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('Usage: npm run make-admin -- someone@example.com   (live site: npm run make-admin:live -- someone@example.com)');
    process.exitCode = 1;
    return;
  }

  console.log(`Database: ${LIVE ? 'LIVE (Render)' : 'local'}`);
  const { rows } = await pool.query('SELECT user_id, role FROM users WHERE email = $1', [email]);
  if (!rows.length) {
    const invited = await adminAccess.createInvite(email, null);
    await audit.log({ action: 'ADMIN_INVITED', entityName: 'admin_invite' });
    console.log(
      invited
        ? `${email} has no account yet. Invited: it becomes an admin as soon as it signs up (email or Google).`
        : `${email} was already invited. It becomes an admin as soon as it signs up.`
    );
    console.log('The demo admin is kept until a real admin account exists; run this again after signing up.');
    return;
  }

  const user = rows[0];
  if (user.role === 'ADMIN') {
    console.log(`${email} is already an admin.`);
  } else {
    await adminAccess.setRole(user.user_id, 'ADMIN');
    await audit.log({ action: 'ADMIN_GRANTED', entityName: 'users', entityId: user.user_id });
    console.log(`${email} is now an admin. They should sign out and back in to see the Admin console.`);
  }

  if (keepDemo || email === DEMO_ADMIN_EMAIL) return;
  const moved = await removeDemoAdmin(user.user_id);
  if (moved) {
    const summary = Object.entries(moved).filter(([, n]) => n).map(([t, n]) => `${n} ${t}`).join(', ');
    console.log(`Removed the demo admin ${DEMO_ADMIN_EMAIL}.${summary ? ` Moved to ${email}: ${summary}.` : ''}`);
  }
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
