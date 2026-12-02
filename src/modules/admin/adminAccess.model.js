const { query } = require('../../db/pool');

async function listAdmins() {
  const { rows } = await query(
    `SELECT user_id AS "userId", email, full_name AS "fullName", account_status AS "accountStatus",
            created_at AS "createdAt", last_login_at AS "lastLoginAt"
       FROM users
      WHERE role = 'ADMIN'
      ORDER BY full_name`
  );
  return rows;
}

async function listInvites() {
  const { rows } = await query(
    `SELECT ai.email, ai.created_at AS "createdAt", u.full_name AS "invitedBy"
       FROM admin_invite ai
       LEFT JOIN users u ON u.user_id = ai.invited_by
      ORDER BY ai.created_at DESC`
  );
  return rows;
}

// Returns true if a new invite was stored, false if one already existed.
async function createInvite(email, invitedBy) {
  const { rowCount } = await query(
    `INSERT INTO admin_invite (email, invited_by) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING`,
    [email, invitedBy]
  );
  return rowCount > 0;
}

async function deleteInvite(email) {
  const { rowCount } = await query('DELETE FROM admin_invite WHERE email = $1', [email]);
  return rowCount > 0;
}

// Called inside the sign-up transaction: if this email was invited, the new account becomes ADMIN.
async function claimInvite(db, userId, email) {
  const { rowCount } = await db.query('DELETE FROM admin_invite WHERE email = $1', [email.toLowerCase().trim()]);
  if (!rowCount) return false;
  await db.query(`UPDATE users SET role = 'ADMIN' WHERE user_id = $1`, [userId]);
  return true;
}

async function setRole(userId, role) {
  const { rows } = await query(
    `UPDATE users SET role = $2 WHERE user_id = $1
     RETURNING user_id AS "userId", email, full_name AS "fullName", role`,
    [userId, role]
  );
  return rows[0];
}

// The role an admin goes back to when admin access is removed, based on the profile they have.
async function fallbackRole(userId) {
  const { rows } = await query(
    `SELECT EXISTS (SELECT 1 FROM alumni_profile WHERE user_id = $1) AS alumni,
            EXISTS (SELECT 1 FROM student_profile WHERE user_id = $1) AS student`,
    [userId]
  );
  if (rows[0].alumni) return 'ALUMNI';
  if (rows[0].student) return 'STUDENT';
  return null;
}

module.exports = { listAdmins, listInvites, createInvite, deleteInvite, claimInvite, setRole, fallbackRole };
