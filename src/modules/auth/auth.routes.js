const { Router } = require('express');
const validate = require('../../middleware/validate');
const { authenticate, optionalAuth } = require('../../middleware/auth');
const { authLimiter, sessionLimiter } = require('../../middleware/rateLimit');
const schemas = require('./auth.schemas');
const controller = require('./auth.controller');

const router = Router();

// Standard credentials auth
router.post('/register', authLimiter, validate({ body: schemas.register }), controller.register);
router.post('/login', authLimiter, validate({ body: schemas.login }), controller.login);
router.patch('/password', sessionLimiter, authenticate, validate({ body: schemas.changePassword }), controller.changePassword);

// Modern Token Architecture (Lecture 16 Slide 13-16)
router.post('/refresh', sessionLimiter, controller.refresh);
router.post('/logout', sessionLimiter, optionalAuth, controller.logout);

// OAuth 2.0 & OpenID Connect (Google Login) (Lecture 16 Slide 17-21)
router.post('/oauth/google', sessionLimiter, validate({ body: schemas.googleAuth }), controller.googleAuth);
router.get('/oauth/google', sessionLimiter, controller.googleRedirect);
router.get('/oauth/google/callback', sessionLimiter, controller.googleCallback);
// First-time Google users finish their account here (role + department)
router.get('/oauth/google/pending', sessionLimiter, controller.googlePending);
router.post('/oauth/google/complete', sessionLimiter, validate({ body: schemas.googleComplete }), controller.googleComplete);

module.exports = router;
