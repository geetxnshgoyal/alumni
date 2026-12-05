const express = require('express');
const request = require('supertest');
const { makeLimiter } = require('../src/middleware/rateLimit');

describe('rate limiting', () => {
  it('returns 429 with a JSON message once the limit is used up, with standard RateLimit headers', async () => {
    const app = express();
    app.get('/x', makeLimiter({ windowMinutes: 1, limit: 2, message: 'Slow down', skipInTest: false }), (req, res) => res.json({ ok: true }));

    expect((await request(app).get('/x')).status).toBe(200);
    const second = await request(app).get('/x');
    expect(second.status).toBe(200);
    expect(second.headers.ratelimit).toBeDefined(); // draft-8 header: clients can see what's left

    const third = await request(app).get('/x');
    expect(third.status).toBe(429);
    expect(third.body).toEqual({ error: { message: 'Slow down' } });
  });

  it('is applied to the whole API and to every sign-in endpoint', () => {
    const fs = require('fs');
    const app = fs.readFileSync(require.resolve('../src/app.js'), 'utf8');
    expect(app).toMatch(/app\.use\('\/api', apiLimiter, apiRoutes\)/);

    const routes = fs.readFileSync(require.resolve('../src/modules/auth/auth.routes.js'), 'utf8');
    for (const line of routes.split('\n').filter((l) => l.startsWith('router.'))) {
      expect(line).toMatch(/authLimiter|sessionLimiter/);
    }
  });
});
