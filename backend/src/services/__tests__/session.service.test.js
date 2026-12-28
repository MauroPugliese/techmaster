const test = require('node:test');
const assert = require('node:assert/strict');
const { isWithinRotationGrace, summarizeSessions, ROTATION_GRACE_MS } = require('../session.service');

const NOW = Date.parse('2026-12-28T10:00:00Z');

test('rotation grace accepts only tokens rotated moments ago', () => {
  const rotated = (msAgo) => ({ is_revoked: true, rotated_at: new Date(NOW - msAgo) });
  assert.equal(isWithinRotationGrace(rotated(1000), NOW), true);
  assert.equal(isWithinRotationGrace(rotated(ROTATION_GRACE_MS + 1), NOW), false);
  assert.equal(isWithinRotationGrace({ is_revoked: true, rotated_at: null }, NOW), false, 'explicitly revoked');
  assert.equal(isWithinRotationGrace({ is_revoked: false, rotated_at: null }, NOW), false);
});

test('summarizeSessions shows one row per device, current device first', () => {
  const rows = summarizeSessions([
    { id: 1, session_id: 'a', created_at: '2026-12-28T08:00:00Z', expires_at: 'x' },
    { id: 2, session_id: 'b', created_at: '2026-12-28T09:30:00Z', expires_at: 'y' },
    { id: 3, session_id: 'a', created_at: '2026-12-28T09:00:00Z', expires_at: 'z' },
    { id: 4, session_id: null, created_at: '2026-12-20T09:00:00Z', expires_at: 'w' }
  ], 'a');
  assert.deepEqual(rows.map((r) => [r.id, r.is_current]), [[3, true], [2, false], [4, false]]);
});
