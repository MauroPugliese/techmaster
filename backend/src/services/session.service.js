// =============================================================================
// services/session.service.js — Login sessions built on rotating refresh tokens
// -----------------------------------------------------------------------------
// One login = one session, identified by `session_id` (claim `sid`). Every
// rotation issues a new refresh token inside the same session, so a single
// device can be signed out without touching the others.
// =============================================================================
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { RefreshToken } = require('../models');

const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Browser tabs share the same stored refresh token and can present it at the
// same moment. A token that was rotated within this window is still accepted,
// as long as its session has not been signed out.
const ROTATION_GRACE_MS = 30 * 1000;

const refreshSecret = () => process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET;

const hashRefreshToken = (token) =>
  crypto.createHash('sha256').update(String(token || '')).digest('hex');

const newSessionId = () => crypto.randomUUID();

const tokenMatch = (rawToken) => ({ [Op.in]: [hashRefreshToken(rawToken), String(rawToken)] });

async function issueTokens(userId, { sessionId = newSessionId(), transaction = null } = {}) {
  const access = jwt.sign(
    { id: userId, type: 'access', sid: sessionId },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '15m' }
  );
  const refresh = jwt.sign(
    { id: userId, type: 'refresh', sid: sessionId, jti: crypto.randomBytes(16).toString('hex') },
    refreshSecret(),
    { expiresIn: '7d' }
  );

  // Only the SHA-256 hash is stored, never the token itself
  await RefreshToken.create({
    user_id: userId,
    session_id: sessionId,
    token: hashRefreshToken(refresh),
    expires_at: new Date(Date.now() + REFRESH_TTL_MS),
    is_revoked: false
  }, transaction ? { transaction } : undefined);

  return { access, refresh, sessionId };
}

function isWithinRotationGrace(storedToken, now = Date.now()) {
  if (!storedToken?.is_revoked || !storedToken.rotated_at) return false;
  const age = now - new Date(storedToken.rotated_at).getTime();
  return age >= 0 && age <= ROTATION_GRACE_MS;
}

/**
 * Finds the stored refresh token and tells whether it may still be used.
 * Locks the row so that concurrent refreshes are serialized.
 */
async function findUsableRefreshToken(rawToken, userId, transaction) {
  const stored = await RefreshToken.findOne({
    where: { token: tokenMatch(rawToken), user_id: userId, expires_at: { [Op.gte]: new Date() } },
    transaction,
    lock: transaction.LOCK.UPDATE
  });
  if (!stored) return null;
  if (!stored.is_revoked) return stored;
  if (!stored.session_id || !isWithinRotationGrace(stored)) return null;

  const liveTokens = await RefreshToken.count({
    where: { user_id: userId, session_id: stored.session_id, is_revoked: false },
    transaction
  });
  return liveTokens > 0 ? stored : null;
}

/** Consumes a refresh token and issues its replacement within the same session. */
async function rotateRefreshToken(stored, transaction) {
  if (!stored.is_revoked) {
    await stored.update({ is_revoked: true, rotated_at: new Date() }, { transaction });
  }
  return issueTokens(stored.user_id, {
    sessionId: stored.session_id || newSessionId(),
    transaction
  });
}

/** Resolves which session a logout request belongs to. Never trusts unverified input. */
async function resolveSession({ rawRefreshToken, accessToken }) {
  if (rawRefreshToken) {
    const stored = await RefreshToken.findOne({ where: { token: tokenMatch(rawRefreshToken) } });
    if (stored) return { userId: stored.user_id, sessionId: stored.session_id || null, tokenId: stored.id };
  }
  if (accessToken) {
    try {
      const decoded = jwt.verify(accessToken, process.env.JWT_SECRET, { ignoreExpiration: true });
      if (decoded?.type === 'access') return { userId: decoded.id, sessionId: decoded.sid || null, tokenId: null };
    } catch { /* an invalid access token identifies no session */ }
  }
  return null;
}

/** Signs out one session only; other devices of the same user stay signed in. */
async function revokeSession({ userId, sessionId, tokenId }) {
  const scope = sessionId ? { session_id: sessionId } : (tokenId ? { id: tokenId } : null);
  if (!userId || !scope) return 0;
  const [count] = await RefreshToken.update(
    { is_revoked: true, rotated_at: null },
    { where: { user_id: userId, ...scope } }
  );
  return count;
}

/** Revokes every session of a user, optionally keeping the one in use. */
async function revokeUserSessions(userId, { exceptSessionId = null } = {}) {
  const where = { user_id: userId, is_revoked: false };
  if (exceptSessionId) {
    where[Op.or] = [{ session_id: null }, { session_id: { [Op.ne]: exceptSessionId } }];
  }
  const [count] = await RefreshToken.update({ is_revoked: true, rotated_at: null }, { where });
  return count;
}

/** Groups live tokens by session: one row per signed-in device. */
function summarizeSessions(tokens = [], currentSessionId = null) {
  const bySession = new Map();
  for (const t of tokens) {
    const key = t.session_id || `token:${t.id}`;
    const known = bySession.get(key);
    if (!known || new Date(t.created_at) > new Date(known.created_at)) bySession.set(key, t);
  }
  return [...bySession.values()]
    .map((t) => ({
      id: t.id,
      created_at: t.created_at,
      expires_at: t.expires_at,
      is_current: Boolean(currentSessionId) && t.session_id === currentSessionId
    }))
    .sort((a, b) => Number(b.is_current) - Number(a.is_current) || new Date(b.created_at) - new Date(a.created_at));
}

async function listSessions(userId, currentSessionId = null) {
  const tokens = await RefreshToken.findAll({
    where: { user_id: userId, is_revoked: false, expires_at: { [Op.gte]: new Date() } },
    attributes: ['id', 'session_id', 'created_at', 'expires_at']
  });
  return summarizeSessions(tokens, currentSessionId);
}

function pruneExpiredRefreshTokens() {
  const cutoff = new Date(Date.now() - REFRESH_TTL_MS);
  RefreshToken.destroy({
    where: {
      [Op.or]: [
        { expires_at: { [Op.lt]: new Date() } },
        { is_revoked: true, updated_at: { [Op.lt]: cutoff } }
      ]
    }
  }).catch(() => {});
}

module.exports = {
  ROTATION_GRACE_MS,
  hashRefreshToken,
  issueTokens,
  isWithinRotationGrace,
  findUsableRefreshToken,
  rotateRefreshToken,
  resolveSession,
  revokeSession,
  revokeUserSessions,
  summarizeSessions,
  listSessions,
  pruneExpiredRefreshTokens,
  refreshSecret
};
