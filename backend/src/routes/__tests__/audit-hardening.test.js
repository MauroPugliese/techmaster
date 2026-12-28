// =============================================================================
// routes/__tests__/audit-hardening.test.js
// Regression tests covering Phase 1–3 audit fixes:
//   - RBAC authorize() enforcement
//   - parseDateFilter inclusive UTC date-only boundaries
//   - validation middleware sensitive field redaction (express-validator v7 path)
// =============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { authorize } = require('../../middleware/auth.middleware');
const { errorHandler, parseDateFilter } = require('../../middleware/error.middleware');
const { validateLogin } = require('../../middleware/validation.middleware');
const { computeTestingDurationMinutes } = require('../../services/simulator-helpers.service');
const { sanitizeTaskPayload } = require('../../services/task-payload.service');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

test('authorize enforces allowed roles and permits admin override', () => {
  const mw = authorize('manager', 'tech');

  let called = false;
  const resDenied = createMockRes();
  mw({ user: { role: { name: 'viewer' } } }, resDenied, () => { called = true; });
  assert.equal(called, false);
  assert.equal(resDenied.statusCode, 403);

  called = false;
  const resTech = createMockRes();
  mw({ user: { role: { name: 'tech' } } }, resTech, () => { called = true; });
  assert.equal(called, true);

  called = false;
  const resAdmin = createMockRes();
  mw({ user: { role: { name: 'admin' } } }, resAdmin, () => { called = true; });
  assert.equal(called, true);
});

test('parseDateFilter expands YYYY-MM-DD boundaries to inclusive UTC start/end of day', () => {
  const req = { headers: {}, query: { from: '2026-11-20', to: '2026-11-20' } };
  const res = createMockRes();
  let nextCalled = false;

  parseDateFilter(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(req.dateRange.from.toISOString(), '2026-11-20T00:00:00.000Z');
  assert.equal(req.dateRange.to.toISOString(), '2026-11-20T23:59:59.999Z');

  // Invalid date yields 400
  const badReq = { headers: {}, query: { from: 'not-a-date' } };
  const badRes = createMockRes();
  let badNext = false;
  parseDateFilter(badReq, badRes, () => { badNext = true; });
  assert.equal(badNext, false);
  assert.equal(badRes.statusCode, 400);
});

test('validation middleware redacts password values and reports express-validator v7 field path', async () => {
  const req = {
    body: { email: 'not-an-email', password: '' },
    query: {},
    params: {},
    headers: {}
  };
  const res = createMockRes();

  for (const fn of validateLogin) {
    let proceeded = false;
    await new Promise((resolve) => {
      const result = fn(req, res, () => { proceeded = true; resolve(); });
      if (result && typeof result.then === 'function') {
        result.then(resolve);
      } else if (!proceeded) {
        resolve();
      }
    });
    if (res.body) break;
  }

  assert.equal(res.statusCode, 422);
  assert.ok(Array.isArray(res.body?.errors));
  const pwErr = res.body.errors.find((e) => e.field === 'password');
  assert.ok(pwErr, 'password validation error must expose field="password"');
  assert.equal(pwErr.value, '[REDACTED]');
});

test('errorHandler maps SequelizeForeignKeyConstraintError to 409 and honors err.statusCode', () => {
  const fkRes = createMockRes();
  const fkErr = Object.assign(new Error('FK constraint violation'), {
    name: 'SequelizeForeignKeyConstraintError',
    parent: { errno: 1451 }
  });
  errorHandler(fkErr, { method: 'DELETE', path: '/api/simulators/99' }, fkRes, () => {});
  assert.equal(fkRes.statusCode, 409);
  assert.equal(fkRes.body?.success, false);

  const statusCodeRes = createMockRes();
  const notFoundErr = Object.assign(new Error('Template missing'), { statusCode: 404 });
  errorHandler(notFoundErr, { method: 'GET', path: '/api/reports/missing' }, statusCodeRes, () => {});
  assert.equal(statusCodeRes.statusCode, 404);
  assert.equal(statusCodeRes.body?.message, 'Template missing');
});

test('computeTestingDurationMinutes handles midnight boundaries when IN_USE or allowMidnight is set', () => {
  assert.equal(computeTestingDurationMinutes('00:00', '02:00', { usageStatus: 'IN_USE' }), 120);
  assert.equal(computeTestingDurationMinutes('22:00', '00:00', { allowMidnight: true }), 120);
  assert.equal(computeTestingDurationMinutes('00:00', '02:00'), 0);
  assert.equal(computeTestingDurationMinutes('00:00', '00:00', { allowMidnight: true }), 0);
});

test('sanitizeTaskPayload preserves existing completed_at when editing an already DONE task', () => {
  const existingDone = sanitizeTaskPayload(
    { status: 'DONE', title: 'Keep original timestamp' },
    { existingStatus: 'DONE', existingCompletedAt: '2026-11-01T10:00:00.000Z' }
  );
  assert.equal(existingDone.error, null);
  assert.equal(Object.prototype.hasOwnProperty.call(existingDone.data, 'completed_at'), false);

  const newlyDone = sanitizeTaskPayload(
    { status: 'DONE', title: 'Transition to DONE' },
    { existingStatus: 'IN_PROGRESS', existingCompletedAt: null }
  );
  assert.equal(newlyDone.error, null);
  assert.ok(newlyDone.data.completed_at instanceof Date);
});

test('frontend container startup config: nginx quotes brace regexes, prod tmpfs uses mode=1777, and angular disables inlineCritical', () => {
  const repoRoot = path.resolve(__dirname, '../../../..');

  // 1. Every Nginx regex location containing { or } must quote the pattern
  const nginxConf = fs.readFileSync(path.join(repoRoot, 'frontend/nginx.conf'), 'utf8');
  const locationLines = nginxConf.split(/\r?\n/).filter((line) => /^\s*location\s+~\*?\s+/.test(line));
  assert.ok(locationLines.length > 0, 'Expected regex location blocks in frontend/nginx.conf');
  for (const line of locationLines) {
    const match = line.match(/^\s*location\s+~\*?\s+(.+?)\s*\{\s*$/);
    assert.ok(match, `Unexpected regex location syntax: ${line.trim()}`);
    const pattern = match[1].trim();
    if (pattern.includes('{') || pattern.includes('}')) {
      const isQuoted =
        (pattern.startsWith('"') && pattern.endsWith('"')) ||
        (pattern.startsWith("'") && pattern.endsWith("'"));
      assert.equal(isQuoted, true, `Nginx regex containing braces must be quoted: ${line.trim()}`);
    }
  }

  // 2. Every tmpfs entry in docker-compose.prod.yml must allow non-root writes (mode=1777)
  const prodCompose = fs.readFileSync(path.join(repoRoot, 'docker-compose.prod.yml'), 'utf8');
  const lines = prodCompose.split(/\r?\n/);
  const tmpfsEntries = [];
  let inTmpfs = false;
  let tmpfsIndent = 0;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = line.match(/^(\s*)/)[1].length;
    if (/^\s*tmpfs:\s*$/.test(line)) {
      inTmpfs = true;
      tmpfsIndent = indent;
      continue;
    }
    if (inTmpfs) {
      if (indent <= tmpfsIndent) {
        inTmpfs = false;
      } else if (/^\s*-\s+/.test(line)) {
        tmpfsEntries.push(line.trim());
      }
    }
  }
  assert.ok(tmpfsEntries.length >= 4, 'Expected backend and frontend tmpfs entries in docker-compose.prod.yml');
  for (const entry of tmpfsEntries) {
    assert.match(entry, /mode=1777/, `tmpfs entry must set mode=1777 for non-root containers: ${entry}`);
  }

  // 3. Angular production build must disable inlineCritical so CSP script-src 'self' is respected
  const angularJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'frontend/angular.json'), 'utf8'));
  const prodOpt = angularJson?.projects?.smart?.architect?.build?.configurations?.production?.optimization;
  assert.equal(typeof prodOpt, 'object', 'Expected object optimization config in angular.json');
  assert.equal(prodOpt?.styles?.inlineCritical, false, 'Expected styles.inlineCritical === false');
});

