const bcrypt = require('bcryptjs');
const jwt    = require('jsonwebtoken');
const { User, Role, sequelize } = require('../models');
const { Op } = require('sequelize');
const { recordFailedAttempt, checkBruteForce, clearLoginAttempts } = require('../middleware/auth.middleware');
const { disconnectUserSockets, disconnectSessionSockets } = require('../config/socket');
const sessions = require('../services/session.service');
const { broadcastOperationalAlert } = require('../services/proactive-alerts.service');

const isSelfRegistrationEnabled = () =>
  String(process.env.ALLOW_SELF_REGISTRATION || '').toLowerCase() === 'true';

const userFields = ['id','username','email','first_name','last_name','avatar_url','department','job_title','is_active','must_change_password','last_login'];

// GET /api/auth/config — what the sign-in pages need to know before login
exports.config = (req, res) => {
  res.json({ success: true, data: { registration_enabled: isSelfRegistrationEnabled() } });
};

// POST /api/auth/register — creates an inactive account that an administrator has to activate
exports.register = async (req, res, next) => {
  try {
    if (!isSelfRegistrationEnabled()) {
      return res.status(403).json({
        success: false,
        message: 'Self-registration is disabled. Please contact your platform administrator to provision an account.'
      });
    }

    const { username, email, password, first_name, last_name, department, job_title, phone } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const normalizedUsername = String(username || '').trim();

    const existing = await User.findOne({ where: { [Op.or]: [{ email: normalizedEmail }, { username: normalizedUsername }] } });
    if (existing) {
      return res.status(409).json({ success: false, message: 'Email or username already in use' });
    }

    let viewerRole = await Role.findOne({ where: { name: 'viewer' } });
    if (!viewerRole) {
      viewerRole = await Role.create({
        name: 'viewer',
        description: 'Read-only viewer role',
        permissions: []
      });
    }

    const hash = await bcrypt.hash(password, 12);

    const user = await User.create({
      role_id: viewerRole.id,
      username: normalizedUsername,
      email: normalizedEmail,
      password_hash: hash,
      first_name, last_name, department, job_title, phone,
      is_active: false
    });

    const created = await User.findByPk(user.id, {
      attributes: { exclude: ['password_hash'] },
      include: [{ model: Role, as: 'role' }]
    });

    await broadcastOperationalAlert({
      req,
      type: 'USER_REGISTRATION',
      title: `New account to activate: ${created.first_name} ${created.last_name}`,
      body: `${created.email} registered and is waiting for activation.`,
      link: '/admin?tab=users&status=inactive',
      roles: ['admin']
    });

    res.status(201).json({
      success: true,
      message: 'Account created and pending administrator activation.',
      data: { user: created, pending_activation: true }
    });
  } catch (err) { next(err); }
};

// POST /api/auth/login
exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const clientIp = req.ip || req.socket?.remoteAddress || '';

    // Check brute-force protection keyed by (ip, email)
    const bruteForceStatus = checkBruteForce(normalizedEmail, clientIp);
    if (bruteForceStatus && bruteForceStatus.locked) {
      return res.status(429).json({ success: false, message: bruteForceStatus.message });
    }

    const user = await User.findOne({
      where: { email: normalizedEmail },
      include: [{ model: Role, as: 'role' }],
      attributes: [...userFields, 'password_hash', 'role_id']
    });

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      recordFailedAttempt(normalizedEmail, clientIp);
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        message: user.last_login
          ? 'Account is disabled'
          : 'Your account is waiting for an administrator to activate it.'
      });
    }

    clearLoginAttempts(normalizedEmail, clientIp);

    await user.update({ last_login: new Date() });
    const tokens = await sessions.issueTokens(user.id);

    const { password_hash: _, ...safeUser } = user.toJSON();

    res.json({
      success: true,
      data: { user: safeUser, access_token: tokens.access, refresh_token: tokens.refresh }
    });
  } catch (err) { next(err); }
};

// POST /api/auth/refresh — atomic token rotation + active user verification
exports.refresh = async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const { refresh_token } = req.body;
    if (!refresh_token) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'No refresh token' });
    }

    const decoded = jwt.verify(refresh_token, sessions.refreshSecret());
    if (decoded?.type !== 'refresh') {
      await transaction.rollback();
      return res.status(401).json({ success: false, message: 'Invalid refresh token type' });
    }

    const storedToken = await sessions.findUsableRefreshToken(refresh_token, decoded.id, transaction);
    if (!storedToken) {
      await transaction.rollback();
      return res.status(401).json({ success: false, message: 'Invalid or revoked refresh token' });
    }

    const user = await User.findByPk(decoded.id, { attributes: ['id', 'is_active'], transaction });
    if (!user || !user.is_active) {
      await storedToken.update({ is_revoked: true }, { transaction });
      await transaction.commit();
      return res.status(403).json({ success: false, message: 'Account is disabled' });
    }

    const tokens = await sessions.rotateRefreshToken(storedToken, transaction);
    await transaction.commit();
    sessions.pruneExpiredRefreshTokens();

    return res.json({ success: true, data: { access_token: tokens.access, refresh_token: tokens.refresh } });
  } catch (err) {
    await transaction.rollback().catch(() => {});
    // Only a bad token ends the session: a database hiccup must not sign the user out
    if (err instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ success: false, message: 'Invalid refresh token' });
    }
    return next(err);
  }
};

// POST /api/auth/logout — signs out the calling session only.
// Works even if the access token has expired. "Sign Out All Devices" is /revoke-sessions.
exports.logout = async (req, res, next) => {
  try {
    const authHeader = String(req.headers.authorization || '');
    const session = await sessions.resolveSession({
      rawRefreshToken: req.body?.refresh_token ? String(req.body.refresh_token) : '',
      accessToken: authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
    });

    if (session) {
      await sessions.revokeSession(session);
      disconnectSessionSockets(session.sessionId);
    }

    res.json({ success: true, message: 'Logged out' });
  } catch (err) { next(err); }
};

// GET /api/auth/me
exports.me = async (req, res) => {
  const { password_hash: _, ...user } = req.user.toJSON();
  res.json({ success: true, data: user });
};

// PUT /api/auth/profile
exports.updateProfile = async (req, res, next) => {
  try {
    const allowed = ['first_name','last_name','department','job_title','phone','avatar_url'];
    const updates = {};
    allowed.forEach(f => { if (req.body[f] !== undefined) updates[f] = req.body[f]; });

    let passwordChanged = false;
    if (req.body.current_password && req.body.new_password) {
      const user = await User.findByPk(req.user.id, { attributes: ['password_hash'] });
      const valid = await bcrypt.compare(req.body.current_password, user.password_hash);
      if (!valid) return res.status(400).json({ success: false, message: 'Current password is incorrect' });
      if (req.body.new_password === req.body.current_password) {
        return res.status(400).json({ success: false, message: 'The new password must be different from the current one' });
      }
      updates.password_hash = await bcrypt.hash(req.body.new_password, 12);
      updates.must_change_password = false;
      passwordChanged = true;
    }

    await req.user.update(updates);
    if (passwordChanged) {
      // Every other device must sign in again; the one in use stays signed in
      await sessions.revokeUserSessions(req.user.id, { exceptSessionId: req.sessionId });
      disconnectUserSockets(req.user.id, { exceptSessionId: req.sessionId });
    }

    const updatedUser = await User.findByPk(req.user.id, {
      attributes: { exclude: ['password_hash'] },
      include: [{ model: Role, as: 'role' }]
    });
    res.json({ success: true, message: 'Profile updated', data: updatedUser });
  } catch (err) { next(err); }
};

// GET /api/auth/sessions
exports.getSessions = async (req, res, next) => {
  try {
    const active = await sessions.listSessions(req.user.id, req.sessionId);
    res.json({ success: true, data: { active_count: active.length, sessions: active } });
  } catch (err) { next(err); }
};

// POST /api/auth/revoke-sessions
exports.revokeSessions = async (req, res, next) => {
  try {
    const revokedCount = await sessions.revokeUserSessions(req.user.id);
    disconnectUserSockets(req.user.id);
    res.json({
      success: true,
      message: 'All active sessions revoked',
      data: { revoked_count: revokedCount }
    });
  } catch (err) { next(err); }
};
