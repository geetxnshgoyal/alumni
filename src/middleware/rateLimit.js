const rateLimit = require('express-rate-limit');
const env = require('../config/env');

// Limits are per client IP (app.js trusts Render's proxy so this is the real IP) and are off in tests.
// shortcut: counts live in memory, so they reset on restart and aren't shared between server
// instances; switch to a shared store (e.g. Redis) if the app ever runs on more than one instance.
const makeLimiter = ({ windowMinutes, limit, message, skipInTest = true }) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => skipInTest && env.NODE_ENV === 'test',
    handler: (req, res) => res.status(429).json({ error: { message } }),
  });

// Whole API: generous for normal use, stops scripted flooding and scraping.
const apiLimiter = makeLimiter({
  windowMinutes: 15,
  limit: 900,
  message: 'Too many requests. Please slow down and try again in a few minutes.',
});

// Password guessing and mass sign-ups on login/register.
const authLimiter = makeLimiter({
  windowMinutes: 15,
  limit: 20,
  message: 'Too many attempts, please try again in 15 minutes',
});

// Other sign-in endpoints: token refresh, password change, Google sign-in, logout.
const sessionLimiter = makeLimiter({
  windowMinutes: 15,
  limit: 60,
  message: 'Too many sign-in requests, please try again in 15 minutes',
});

module.exports = { makeLimiter, apiLimiter, authLimiter, sessionLimiter };
