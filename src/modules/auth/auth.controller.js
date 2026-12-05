const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const { withTransaction } = require('../../db/pool');
const ApiError = require('../../utils/ApiError');
const users = require('../users/users.model');
const departments = require('../departments/departments.model');
const notifications = require('../notifications/notifications.model');
const audit = require('../audit/audit.model');
const {
  hashPassword,
  verifyPassword,
  signToken,
  signAccessToken,
  issueAuthTokens,
  setRefreshCookie,
  clearRefreshCookie,
} = require('./auth.service');
const tokenModel = require('./token.model');
const oauthService = require('./oauth.service');
const adminAccess = require('../admin/adminAccess.model');

// POST /api/auth/register
async function register(req, res) {
  const body = req.valid.body;

  if (!(await departments.findById(body.deptId))) {
    throw ApiError.badRequest('Validation failed', [{ location: 'body', field: 'deptId', message: 'Department does not exist' }]);
  }
  if (await users.findByEmail(body.email)) {
    throw ApiError.conflict('An account with this email already exists');
  }

  const passwordHash = await hashPassword(body.password);

  // User + profile + tags are written together: either all succeed or nothing is saved.
  const userId = await withTransaction(async (client) => {
    const newId = await users.createUser(client, { ...body, passwordHash });
    if (body.role === 'ALUMNI') await users.createAlumniProfile(client, newId, body);
    else await users.createStudentProfile(client, newId, body);
    if (body.skills) await users.setTags(client, 'skills', newId, body.skills);
    if (body.interests) await users.setTags(client, 'interests', newId, body.interests);
    await adminAccess.claimInvite(client, newId, body.email);
    if (body.role === 'ALUMNI') {
      await notifications.notifyRole(
        'ADMIN',
        { type: 'ALUMNI_PENDING', title: `${body.fullName} registered and is awaiting verification`, linkUrl: '#/admin' },
        client
      );
    }
    return newId;
  }).catch((err) => {
    if (err.code === '23505' && err.constraint?.includes('enrollment_no')) throw ApiError.conflict('This enrollment number is already registered');
    throw err;
  });

  await audit.log({ actorId: userId, action: 'REGISTER', entityName: 'users', entityId: userId, ip: req.ip });

  const user = await users.findById(userId);
  const tokenBundle = await issueAuthTokens(user, { res });

  res.status(201).json({
    data: {
      token: tokenBundle.token,
      accessToken: tokenBundle.accessToken,
      user: await users.getFullProfile(userId),
    },
  });
}

// POST /api/auth/login
async function login(req, res) {
  const { email, password } = req.valid.body;
  const user = await users.findByEmail(email);
  const passwordOk = await verifyPassword(password, user?.password_hash);

  if (!user || !passwordOk) {
    let locked = false;
    if (user && user.account_status === 'ACTIVE') {
      const result = await users.recordLoginFailure(user.user_id);
      locked = result.account_status === 'SUSPENDED';
    }
    await audit.log({
      actorId: user?.user_id,
      action: locked ? 'ACCOUNT_LOCKED' : 'LOGIN',
      entityName: 'users',
      entityId: user?.user_id,
      outcome: 'FAILURE',
      errorCode: user ? 'BAD_PASSWORD' : 'UNKNOWN_EMAIL',
      ip: req.ip,
    });
    if (locked) {
      throw ApiError.forbidden(`Account locked after ${users.MAX_FAILED_LOGINS} failed attempts. Contact an administrator.`);
    }
    throw ApiError.unauthorized('Invalid email or password');
  }

  if (user.account_status !== 'ACTIVE') {
    await audit.log({
      actorId: user.user_id,
      action: 'LOGIN',
      entityName: 'users',
      entityId: user.user_id,
      outcome: 'FAILURE',
      errorCode: `ACCOUNT_${user.account_status}`,
      ip: req.ip,
    });
    throw ApiError.forbidden(`Account is ${user.account_status.toLowerCase()}. Contact an administrator.`);
  }

  await users.recordLoginSuccess(user.user_id);
  await audit.log({ actorId: user.user_id, action: 'LOGIN', entityName: 'users', entityId: user.user_id, ip: req.ip });

  const tokenBundle = await issueAuthTokens(user, { res });

  res.json({
    data: {
      token: tokenBundle.token,
      accessToken: tokenBundle.accessToken,
      user: await users.getFullProfile(user.user_id),
    },
  });
}

// POST /api/auth/refresh (Lecture 16 Slide 13, 14, 15)
// Rotates the refresh token, detects replay attacks, and issues new Access Token
async function refresh(req, res) {
  const rawToken = req.cookies?.refreshToken; // HttpOnly cookie only: scripts never see this token

  if (!rawToken) {
    throw ApiError.unauthorized('Refresh token is required');
  }

  const result = await tokenModel.rotateRefreshToken(rawToken);

  if (result.status === 'REUSE_DETECTED') {
    // Lecture 16 Slide 15: "An old token appears again? Revoke its token family and require login."
    await audit.log({
      actorId: result.userId,
      action: 'TOKEN_REUSE_DETECTED',
      entityName: 'refresh_token',
      outcome: 'FAILURE',
      errorCode: 'REPLAY_ATTACK',
      ip: req.ip,
    });
    clearRefreshCookie(res);
    throw ApiError.forbidden('Security alert: Refresh token reuse detected. All sessions revoked. Please log in again.');
  }

  if (result.status === 'EXPIRED' || result.status === 'INVALID_TOKEN' || result.status === 'REVOKED') {
    clearRefreshCookie(res);
    throw ApiError.unauthorized('Invalid or expired refresh token. Please sign in again.');
  }

  if (result.status === 'USER_INACTIVE') {
    clearRefreshCookie(res);
    throw ApiError.forbidden(`Account is ${result.accountStatus?.toLowerCase() || 'inactive'}.`);
  }

  // Success: issue new access token and set rotated refresh token cookie
  const newAccessToken = signAccessToken(result.user);
  setRefreshCookie(res, result.newRawToken);

  res.json({
    data: {
      token: newAccessToken,
      accessToken: newAccessToken,
      user: result.user,
    },
  });
}

// POST /api/auth/logout (Lecture 16 Slide 16)
// Safe logout: revokes server-side refresh token and clears client cookie
async function logout(req, res) {
  const rawToken = req.cookies?.refreshToken; // HttpOnly cookie only: scripts never see this token

  if (rawToken) {
    await tokenModel.revokeRefreshToken(rawToken);
  }

  if (req.user?.id) {
    await audit.log({
      actorId: req.user.id,
      action: 'LOGOUT',
      entityName: 'users',
      entityId: req.user.id,
      ip: req.ip,
    });
  }

  clearRefreshCookie(res);

  res.json({
    data: {
      message: 'Logged out successfully',
    },
  });
}

// POST /api/auth/oauth/google (Lecture 16 Slide 17-21)
// Direct OAuth 2.0 / OIDC identity verification and sign-in
const NEW_GOOGLE_USER_MESSAGE = 'Choose your role and department to finish creating your account';

// Signs a verified Google identity in: links or logs in an existing account, or creates a new
// ALUMNI/STUDENT account with the chosen department. Shared by the JSON route and the redirect callback.
async function signInWithGoogle(identity, { role = 'ALUMNI', deptId, profile = {} }, req) {
  // Accounts are matched by email below, so an unverified Google email could take over someone's account.
  if (!identity.emailVerified) {
    throw ApiError.unauthorized('Your Google account email is not verified');
  }

  const user = (await users.findByGoogleId(identity.googleId)) || (await users.findByEmail(identity.email));

  if (user) {
    if (!user.google_id) {
      await users.linkGoogleId(user.user_id, identity.googleId, identity.avatarUrl);
    }

    if (user.account_status !== 'ACTIVE') {
      await audit.log({
        actorId: user.user_id,
        action: 'LOGIN_GOOGLE',
        entityName: 'users',
        entityId: user.user_id,
        outcome: 'FAILURE',
        errorCode: `ACCOUNT_${user.account_status}`,
        ip: req.ip,
      });
      throw ApiError.forbidden(`Account is ${user.account_status.toLowerCase()}. Contact an administrator.`);
    }

    await users.recordLoginSuccess(user.user_id);
    await audit.log({ actorId: user.user_id, action: 'LOGIN_GOOGLE', entityName: 'users', entityId: user.user_id, ip: req.ip });
    return { user, created: false };
  }

  // New user. "Google proves identity; your app decides access and assigns roles."
  const assignedRole = role === 'STUDENT' ? 'STUDENT' : 'ALUMNI'; // never ADMIN via Google
  if (!deptId || !(await departments.findById(deptId))) {
    throw ApiError.badRequest(NEW_GOOGLE_USER_MESSAGE, [{ location: 'body', field: 'deptId', message: 'Department is required for new accounts' }]);
  }

  const userId = await withTransaction(async (client) => {
    const newId = await users.createUserWithOAuth(client, {
      email: identity.email,
      fullName: identity.fullName,
      googleId: identity.googleId,
      role: assignedRole,
      avatarUrl: identity.avatarUrl,
    });

    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const enrollmentNo = profile.enrollmentNo || `G-${Date.now().toString().slice(-6)}-${randomSuffix}`;

    if (assignedRole === 'ALUMNI') {
      await users.createAlumniProfile(client, newId, {
        deptId,
        enrollmentNo,
        degree: profile.degree || 'B.Tech',
        graduationYear: profile.graduationYear || new Date().getFullYear(),
        photoUrl: identity.avatarUrl,
      });

      await notifications.notifyRole(
        'ADMIN',
        {
          type: 'ALUMNI_PENDING',
          title: `${identity.fullName} signed up via Google and is awaiting verification`,
          linkUrl: '#/admin',
        },
        client
      );
    } else {
      await users.createStudentProfile(client, newId, {
        deptId,
        enrollmentNo,
        currentSemester: profile.currentSemester || 1,
        expectedGradYear: profile.expectedGradYear || new Date().getFullYear() + 4,
      });
    }

    await adminAccess.claimInvite(client, newId, identity.email);

    return newId;
  });

  await audit.log({ actorId: userId, action: 'REGISTER_GOOGLE', entityName: 'users', entityId: userId, ip: req.ip });
  return { user: await users.findById(userId), created: true };
}

// POST /api/auth/oauth/google: sign in with a Google ID token (or code) sent as JSON
async function googleAuth(req, res) {
  const { idToken, code, role, deptId, ...profile } = req.valid.body;
  const identity = await oauthService.verifyGoogleIdentity({ idToken, code });
  const { user, created } = await signInWithGoogle(identity, { role, deptId, profile }, req);

  const tokenBundle = await issueAuthTokens(user, { res });
  res.status(created ? 201 : 200).json({
    data: {
      token: tokenBundle.token,
      accessToken: tokenBundle.accessToken,
      user: await users.getFullProfile(user.user_id),
    },
  });
}

// CSRF protection for the OAuth redirect: the state we send to Google must come back unchanged,
// in the same browser. It lives in a short-lived HttpOnly cookie between the two requests.
const OAUTH_STATE_COOKIE = 'oauthState';
const oauthStateCookieOptions = () => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax', // Google's redirect back is a top-level navigation, so Lax still sends it
  path: '/api/auth/oauth/google',
  maxAge: 10 * 60 * 1000,
});

// Local demo only: with MOCK_OAUTH=true (never in production) the button skips Google and
// completes a simulated Google sign-in through the same callback.
const simulateGoogle = () => env.NODE_ENV === 'development' && process.env.MOCK_OAUTH === 'true';

// GET /api/auth/oauth/google: starts the redirect to Google (same for new and returning users).
function googleRedirect(req, res) {
  const state = crypto.randomBytes(16).toString('hex');
  res.cookie(OAUTH_STATE_COOKIE, JSON.stringify({ state }), oauthStateCookieOptions());

  const url = simulateGoogle()
    ? `/api/auth/oauth/google/callback?state=${state}&code=${encodeURIComponent(
        'test_code_email=demo.google@gmail.com&name=Google Demo User&sub=g_demo_user'
      )}`
    : oauthService.getGoogleAuthUrl({ state });
  if (req.query.format === 'json') {
    return res.json({ data: { url } });
  }
  res.redirect(url);
}

// A first-time Google user still has to pick a role and department. Until they do, their
// Google-verified identity waits in a signed 15-minute HttpOnly cookie, so the finishing step
// can't be forged or replayed for another email. Its own secret keeps it from ever passing as a login token.
const GOOGLE_PENDING_COOKIE = 'googlePending';
const pendingSecret = () => `${env.JWT_SECRET}:google-pending`;
const pendingCookieOptions = () => ({ ...oauthStateCookieOptions(), maxAge: 15 * 60 * 1000 });

function readPendingIdentity(req) {
  try {
    return jwt.verify(req.cookies?.[GOOGLE_PENDING_COOKIE] || '', pendingSecret()).identity;
  } catch {
    throw ApiError.unauthorized('Your Google sign-in expired. Please click Continue with Google again.');
  }
}

// GET /api/auth/oauth/google/callback: Google sends the browser back here with ?code&state.
// Returning users: the HttpOnly refresh cookie is set and the app trades it for an access token
// (no token ever appears in the URL). New users: sent to the finish-account step. Errors: login page.
async function googleCallback(req, res) {
  const { code, state } = req.query;
  let saved = {};
  try {
    saved = JSON.parse(req.cookies?.[OAUTH_STATE_COOKIE] || '{}');
  } catch {
    saved = {};
  }
  res.clearCookie(OAUTH_STATE_COOKIE, { ...oauthStateCookieOptions(), maxAge: undefined }); // one use only

  let identity;
  try {
    const stateOk =
      typeof state === 'string' &&
      typeof saved.state === 'string' &&
      state.length === saved.state.length &&
      crypto.timingSafeEqual(Buffer.from(state), Buffer.from(saved.state));
    if (!stateOk) {
      throw ApiError.badRequest('Invalid or missing OAuth state. Please start Google sign-in again.');
    }
    if (!code) {
      throw ApiError.badRequest('Authorization code missing from Google redirect callback');
    }

    identity = await oauthService.verifyGoogleIdentity({ code });
    const { user } = await signInWithGoogle(identity, {}, req);
    await issueAuthTokens(user, { res });
    res.redirect('/#/auth?google=done');
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (identity && err.details?.some((d) => d.field === 'deptId')) {
      const pending = jwt.sign({ identity }, pendingSecret(), { expiresIn: '15m' });
      res.cookie(GOOGLE_PENDING_COOKIE, pending, pendingCookieOptions());
      return res.redirect('/#/auth?google=complete');
    }
    res.redirect(`/#/auth?google_error=${encodeURIComponent(err.message)}`);
  }
}

// GET /api/auth/oauth/google/pending: name and email for the finish-account screen.
function googlePending(req, res) {
  const { fullName, email, avatarUrl } = readPendingIdentity(req);
  res.json({ data: { fullName, email, avatarUrl } });
}

// POST /api/auth/oauth/google/complete { role, deptId }: creates the account and signs in.
async function googleComplete(req, res) {
  const identity = readPendingIdentity(req);
  const { role, deptId } = req.valid.body;
  const { user } = await signInWithGoogle(identity, { role, deptId }, req);
  res.clearCookie(GOOGLE_PENDING_COOKIE, { ...pendingCookieOptions(), maxAge: undefined });

  const tokenBundle = await issueAuthTokens(user, { res });
  res.status(201).json({ data: { token: tokenBundle.token, accessToken: tokenBundle.accessToken, user: await users.getFullProfile(user.user_id) } });
}

// PATCH /api/auth/password
async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.valid.body;
  const user = await users.findById(req.user.id);

  if (!(await verifyPassword(currentPassword, user.password_hash))) {
    throw ApiError.badRequest('Validation failed', [{ location: 'body', field: 'currentPassword', message: 'Current password is incorrect' }]);
  }

  await users.updatePassword(user.user_id, await hashPassword(newPassword));
  // Safe logout / invalidate all refresh tokens on password change (Lecture 16 Slide 16)
  await tokenModel.revokeAllUserTokens(user.user_id);
  await audit.log({ actorId: user.user_id, action: 'PASSWORD_CHANGE', entityName: 'users', entityId: user.user_id, ip: req.ip });
  res.json({ data: { message: 'Password updated. All other active sessions have been signed out.' } });
}

module.exports = {
  register,
  login,
  refresh,
  logout,
  googleAuth,
  googleRedirect,
  googleCallback,
  googlePending,
  googleComplete,
  changePassword,
};
