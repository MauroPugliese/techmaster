// =============================================================================
// middleware/rate-limit.middleware.js — Request limits
// -----------------------------------------------------------------------------
// Signed-in requests are counted per user: everyone behind the same office
// network (or Docker gateway) shares one IP address, so a per-IP limit would
// let one busy user block all the others. Only anonymous requests use the IP.
// =============================================================================
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const { refreshSecret } = require('../services/session.service');

const WINDOW_MS = 15 * 60 * 1000;

const positiveInt = (raw, fallback) => {
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

// Verified, never just decoded: an unsigned token must not pick its own counter
function verifiedUserId(token, secret, type) {
  try {
    const decoded = jwt.verify(String(token || ''), secret);
    return decoded?.type === type && decoded.id ? decoded.id : null;
  } catch {
    return null;
  }
}

const ipKey = (req) => `ip:${req.ip}`;

function apiKey(req) {
  const header = String(req.headers.authorization || '');
  const userId = header.startsWith('Bearer ')
    ? verifiedUserId(header.slice(7), process.env.JWT_SECRET, 'access')
    : null;
  return userId ? `user:${userId}` : ipKey(req);
}

function refreshKey(req) {
  const userId = verifiedUserId(req.body?.refresh_token, refreshSecret(), 'refresh');
  return userId ? `user:${userId}` : ipKey(req);
}

const limiter = ({ max, message, ...options }) => rateLimit({
  windowMs: WINDOW_MS,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message },
  ...options
});

const apiLimiter = limiter({
  max: positiveInt(process.env.API_RATE_LIMIT, 1500),
  keyGenerator: apiKey,
  skip: (req) => req.path === '/health',
  message: 'Too many requests. Please wait a few minutes and try again.'
});

// Repeated failures on one account are already locked by checkBruteForce();
// this stops one address from trying many accounts. Successful logins are free.
const loginLimiter = limiter({
  max: positiveInt(process.env.LOGIN_RATE_LIMIT, 50),
  keyGenerator: ipKey,
  skipSuccessfulRequests: true,
  message: 'Too many failed login attempts. Please try again after 15 minutes.'
});

const registerLimiter = limiter({
  max: 20,
  keyGenerator: ipKey,
  message: 'Too many registration requests. Please try again after 15 minutes.'
});

const refreshLimiter = limiter({
  max: 120,
  keyGenerator: refreshKey,
  message: 'Too many session refresh requests. Please try again shortly.'
});

module.exports = { apiLimiter, loginLimiter, registerLimiter, refreshLimiter, apiKey, refreshKey };
