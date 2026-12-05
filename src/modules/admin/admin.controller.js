const { query } = require('../../db/pool');
const ApiError = require('../../utils/ApiError');
const { paginationMeta } = require('../../utils/pagination');
const users = require('../users/users.model');
const notifications = require('../notifications/notifications.model');
const audit = require('../audit/audit.model');
const adminAccess = require('./adminAccess.model');

// GET /api/admin/stats
async function stats(req, res) {
  const { rows: verification } = await query(
    `SELECT verification_status AS status, COUNT(*)::int AS count FROM alumni_profile GROUP BY verification_status`
  );
  const { rows: byDepartment } = await query(
    `SELECT d.dept_code AS "deptCode", d.dept_name AS "deptName", COUNT(ap.user_id)::int AS alumni
       FROM department d
       LEFT JOIN alumni_profile ap ON ap.dept_id = d.dept_id AND ap.verification_status = 'VERIFIED'
      GROUP BY d.dept_id ORDER BY alumni DESC, d.dept_name`
  );
  const { rows: [modules] } = await query(
    `SELECT (SELECT COUNT(*) FROM connection WHERE status = 'ACCEPTED')::int AS "connections",
            (SELECT COUNT(*) FROM job_post WHERE status = 'OPEN')::int AS "openJobs",
            (SELECT COUNT(*) FROM job_application)::int AS "jobApplications",
            (SELECT COUNT(*) FROM campaign WHERE status = 'ACTIVE')::int AS "activeCampaigns",
            (SELECT COALESCE(SUM(amount), 0) FROM donation WHERE donation_status = 'SUCCESS')::float AS "donationsRaised",
            (SELECT COUNT(*) FROM success_story WHERE status = 'SUBMITTED')::int AS "storiesToReview",
            (SELECT COUNT(*) FROM feedback WHERE status <> 'CLOSED')::int AS "openFeedback"`
  );
  res.json({
    data: {
      users: await users.countsByRole(),
      alumniVerification: Object.fromEntries(verification.map((r) => [r.status, r.count])),
      byDepartment,
      modules,
    },
  });
}

// PATCH /api/admin/alumni/:id/verification
async function verifyAlumni(req, res) {
  const { id } = req.valid.params;
  const { status, note } = req.valid.body;

  const result = await users.setVerification(id, status, req.user.id);
  if (!result) throw ApiError.notFound('Alumni profile not found');

  await notifications.notify(id, {
    type: 'VERIFICATION',
    title: status === 'VERIFIED' ? 'Your alumni profile has been verified' : 'Your alumni profile verification was rejected',
    body: note ?? null,
    linkUrl: '#/profile',
  });
  await audit.log({ actorId: req.user.id, action: `ALUMNI_${status}`, entityName: 'alumni_profile', entityId: id, ip: req.ip });

  res.json({ data: result });
}

// PATCH /api/admin/users/:id/status
async function setAccountStatus(req, res) {
  const { id } = req.valid.params;
  const { accountStatus } = req.valid.body;

  if (id === req.user.id) throw ApiError.badRequest('You cannot change the status of your own account');

  const result = await users.setAccountStatus(id, accountStatus);
  if (!result) throw ApiError.notFound('User not found');

  await audit.log({ actorId: req.user.id, action: `USER_${accountStatus}`, entityName: 'users', entityId: id, ip: req.ip });
  res.json({ data: result });
}

// GET /api/admin/audit-logs
async function auditLogs(req, res) {
  const params = req.valid.query;
  const { rows, total } = await audit.list(params);
  res.json({ data: rows, pagination: paginationMeta(params, total) });
}

// One CSV cell. Values starting with = + - @ (or a tab/CR) are prefixed with ' so spreadsheet apps
// show them as text instead of running them as formulas (CSV/formula injection).
const csvCell = (value) => {
  let text = value === null || value === undefined ? '' : String(value instanceof Date ? value.toISOString() : value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

const AUDIT_EXPORT_LIMIT = 10000;

// GET /api/admin/audit-logs/export?action&outcome&from&to: the filtered audit log as a CSV download.
// shortcut: exports the newest 10,000 matching rows in one response; stream it if logs grow much larger.
async function exportAuditLogs(req, res) {
  const { action, outcome, from, to } = req.valid.query;
  const { rows } = await audit.list({ action, outcome, from, to, page: 1, limit: AUDIT_EXPORT_LIMIT });

  await audit.log({ actorId: req.user.id, action: 'AUDIT_EXPORT', entityName: 'audit_log', ip: req.ip });

  const header = ['Time (UTC)', 'Actor email', 'Actor ID', 'Action', 'Entity', 'Entity ID', 'Outcome', 'Error code', 'IP address'];
  const lines = rows.map((l) =>
    [l.createdAt, l.actorEmail, l.actorId, l.action, l.entityName, l.entityId, l.outcome, l.errorCode, l.ipAddress].map(csvCell).join(',')
  );
  const day = new Date().toISOString().slice(0, 10);
  res
    .set('Content-Type', 'text/csv; charset=utf-8')
    .set('Content-Disposition', `attachment; filename="gradlink-audit-log-${day}.csv"`)
    .send([header.map(csvCell).join(','), ...lines].join('\r\n'));
}

// GET /api/admin/users
async function listUsers(req, res) {
  const params = req.valid.query;
  const { rows, total } = await users.listUsers(params);
  res.json({ data: rows, pagination: paginationMeta(params, total) });
}

// GET /api/admin/admins — current admins and emails invited to become admin
async function listAdminAccess(req, res) {
  res.json({ data: { admins: await adminAccess.listAdmins(), invites: await adminAccess.listInvites() } });
}

// POST /api/admin/admins { email }
// Existing account -> promoted to ADMIN now. Unknown email -> invite; the account becomes ADMIN on sign-up.
async function grantAdmin(req, res) {
  const { email } = req.valid.body;
  const user = await users.findByEmail(email);

  if (user) {
    if (user.role === 'ADMIN') throw ApiError.conflict(`${email} is already an admin`);
    const updated = await adminAccess.setRole(user.user_id, 'ADMIN');
    await notifications.notify(user.user_id, {
      type: 'ROLE_CHANGED',
      title: 'You have been granted admin access',
      body: `Granted by ${req.user.fullName}. Sign out and back in to see the Admin console.`,
      linkUrl: '#/admin',
    });
    await audit.log({ actorId: req.user.id, action: 'ADMIN_GRANTED', entityName: 'users', entityId: user.user_id, ip: req.ip });
    return res.json({ data: { status: 'PROMOTED', user: updated } });
  }

  if (!(await adminAccess.createInvite(email, req.user.id))) {
    throw ApiError.conflict(`${email} has already been invited as an admin`);
  }
  await audit.log({ actorId: req.user.id, action: 'ADMIN_INVITED', entityName: 'admin_invite', ip: req.ip });
  res.status(201).json({ data: { status: 'INVITED', email } });
}

// DELETE /api/admin/admins/:id — remove admin access; the user goes back to their alumni/student role
async function revokeAdmin(req, res) {
  const { id } = req.valid.params;
  if (id === req.user.id) throw ApiError.badRequest('You cannot remove your own admin access');

  const user = await users.findById(id);
  if (!user || user.role !== 'ADMIN') throw ApiError.notFound('Admin not found');

  const role = await adminAccess.fallbackRole(id);
  if (!role) {
    throw ApiError.badRequest('This admin has no alumni or student profile to fall back to. Suspend the account instead.');
  }

  const updated = await adminAccess.setRole(id, role);
  await audit.log({ actorId: req.user.id, action: 'ADMIN_REVOKED', entityName: 'users', entityId: id, ip: req.ip });
  res.json({ data: updated });
}

// DELETE /api/admin/admin-invites { email }
async function cancelAdminInvite(req, res) {
  const { email } = req.valid.body;
  if (!(await adminAccess.deleteInvite(email))) throw ApiError.notFound('Invite not found');
  await audit.log({ actorId: req.user.id, action: 'ADMIN_INVITE_CANCELLED', entityName: 'admin_invite', ip: req.ip });
  res.status(204).end();
}

module.exports = {
  exportAuditLogs,
  stats,
  verifyAlumni,
  setAccountStatus,
  auditLogs,
  listUsers,
  listAdminAccess,
  grantAdmin,
  revokeAdmin,
  cancelAdminInvite,
};
