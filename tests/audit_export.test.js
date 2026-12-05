const { api, setupDb, resetDb, closeDb, createDepartment, createUser, auth, pool } = require('./helpers');

beforeAll(setupDb);
afterAll(closeDb);
beforeEach(resetDb);

describe('GET /api/admin/audit-logs/export (CSV)', () => {
  let admin, alumni;

  beforeEach(async () => {
    const deptId = await createDepartment();
    admin = await createUser({ role: 'ADMIN', fullName: 'Export Admin' });
    alumni = await createUser({ deptId, role: 'ALUMNI' });
    await pool.query(
      `INSERT INTO audit_log (actor_id, action, entity_name, outcome, error_code, ip_address) VALUES
         ($1, 'LOGIN', 'users', 'SUCCESS', NULL, '10.0.0.1'),
         ($1, 'LOGIN', 'users', 'FAILURE', '=HYPERLINK("http://evil")', '10.0.0.2')`,
      [alumni.id]
    );
  });

  it('downloads the audit log as CSV for admins', async () => {
    const res = await api().get('/api/admin/audit-logs/export').set(auth(admin.token));

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="gradlink-audit-log-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = res.text.split('\r\n');
    expect(lines[0]).toBe('"Time (UTC)","Actor email","Actor ID","Action","Entity","Entity ID","Outcome","Error code","IP address"');
    expect(res.text).toContain(`"${alumni.email}"`);
    expect(res.text).toContain('"10.0.0.1"');
  });

  it('applies the same filters as the on-screen list', async () => {
    const res = await api().get('/api/admin/audit-logs/export?outcome=FAILURE').set(auth(admin.token));
    const rows = res.text.split('\r\n').slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('"FAILURE"');
  });

  it('neutralises spreadsheet formulas (CSV injection)', async () => {
    const res = await api().get('/api/admin/audit-logs/export').set(auth(admin.token));
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(res.text).not.toMatch(/(^|,)"=HYPERLINK/m);
  });

  it('records the export itself in the audit log', async () => {
    await api().get('/api/admin/audit-logs/export').set(auth(admin.token));
    const { rows } = await pool.query("SELECT actor_id FROM audit_log WHERE action = 'AUDIT_EXPORT'");
    expect(rows).toEqual([{ actor_id: admin.id }]);
  });

  it('is admin only', async () => {
    expect((await api().get('/api/admin/audit-logs/export')).status).toBe(401);
    expect((await api().get('/api/admin/audit-logs/export').set(auth(alumni.token))).status).toBe(403);
  });
});
