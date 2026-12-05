const { execFileSync } = require('child_process');
const path = require('path');
const { setupDb, resetDb, closeDb, createDepartment, createUser, pool } = require('./helpers');

beforeAll(setupDb);
afterAll(closeDb);
beforeEach(resetDb);

// Runs the real CLI against the test database (NODE_ENV=test points it there).
const makeAdmin = (...args) =>
  execFileSync('node', [path.join(__dirname, '../src/db/make-admin.js'), ...args], {
    env: { ...process.env, NODE_ENV: 'test' },
    encoding: 'utf8',
  });

describe('npm run make-admin', () => {
  it('promotes an existing account, then removes the demo admin and hands its content over', async () => {
    const deptId = await createDepartment();
    const demo = await createUser({ role: 'ADMIN' });
    await pool.query("UPDATE users SET email = 'admin@alumni.test' WHERE user_id = $1", [demo.id]);
    await pool.query(
      `INSERT INTO campaign (created_by, title, description, goal_amount, start_date, end_date)
       VALUES ($1, 'Lab Fund', 'Buying lab equipment for students.', 1000, '2026-01-01', '2026-12-31')`,
      [demo.id]
    );
    const real = await createUser({ role: 'ALUMNI', deptId });

    const out = makeAdmin(real.email);

    expect(out).toContain(`${real.email} is now an admin`);
    expect(out).toContain('Removed the demo admin admin@alumni.test');
    const { rows } = await pool.query("SELECT email, role FROM users WHERE role = 'ADMIN'");
    expect(rows).toEqual([{ email: real.email, role: 'ADMIN' }]);
    const owner = await pool.query("SELECT created_by FROM campaign WHERE title = 'Lab Fund'");
    expect(owner.rows[0].created_by).toBe(real.id);
  });

  it('invites an email that has no account yet and keeps the demo admin until a real admin exists', async () => {
    const demo = await createUser({ role: 'ADMIN' });
    await pool.query("UPDATE users SET email = 'admin@alumni.test' WHERE user_id = $1", [demo.id]);

    const out = makeAdmin('Future.Admin@Gmail.com');

    expect(out).toContain('Invited');
    expect((await pool.query("SELECT email FROM admin_invite")).rows).toEqual([{ email: 'future.admin@gmail.com' }]);
    expect((await pool.query("SELECT 1 FROM users WHERE email = 'admin@alumni.test'")).rows).toHaveLength(1);
  });

  it('rejects a missing or invalid email', () => {
    expect(() => makeAdmin('not-an-email')).toThrow(/Usage: npm run make-admin/);
  });
});
