// =============================================================================
// routes/__tests__/task-payload.test.js — Task Payload, Bulk & Mentions Tests
// =============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  sanitizeTaskPayload,
  sanitizeBulkAction,
  extractMentionUsernames,
  isAdminUser,
  matchesPrivateTeam,
  canAccessTask,
  buildTaskVisibilityWhere,
  buildTaskVisibilitySql,
  computeNextTaskDueDate
} = require('../../services/task-payload.service');

test('sanitizeTaskPayload validates & normalizes create payloads with defaults', () => {
  const input = {
    title: '   Replace HVAC Filter Bank   ',
    description: '  Scheduled quarterly swap  ',
    assigned_to: '7',
    estimated_hours: '2.555',
    tags: 'hvac, safety , hvac, ',
    unknown_field: 'ignored'
  };

  const { error, data } = sanitizeTaskPayload(input, { isCreate: true });
  assert.equal(error, null);
  assert.equal(data.title, 'Replace HVAC Filter Bank');
  assert.equal(data.description, 'Scheduled quarterly swap');
  assert.equal(data.interval_type, 'ONCE');
  assert.equal(data.repeat_every, 1);
  assert.equal(data.is_private, false);
  assert.equal(data.is_archived, false);
  assert.equal(data.archived_at, null);
  assert.equal(data.status, 'TODO');
  assert.equal(data.priority, 'MEDIUM');
  assert.equal(data.assigned_to, 7);
  assert.equal(data.estimated_hours, 2.56);
  assert.deepEqual(data.tags, ['hvac', 'safety']);
  assert.equal('unknown_field' in data, false);
  assert.equal(input.title, '   Replace HVAC Filter Bank   '); // immutable input
});

test('sanitizeTaskPayload validates is_private, repeat_every, and recurrence_end_date', () => {
  const ok = sanitizeTaskPayload({
    title: 'Personal Admin Review',
    interval_type: 'WEEKLY',
    repeat_every: '2',
    is_private: true,
    recurrence_end_date: '2027-06-30T00:00:00.000Z'
  }, { isCreate: true });
  assert.equal(ok.error, null);
  assert.equal(ok.data.is_private, true);
  assert.equal(ok.data.repeat_every, 2);
  assert.ok(ok.data.recurrence_end_date instanceof Date);

  // ONCE resets repeat_every to 1 and recurrence_end_date to null
  const onceReset = sanitizeTaskPayload({
    title: 'One-off',
    interval_type: 'ONCE',
    repeat_every: 4,
    recurrence_end_date: '2027-06-30'
  }, { isCreate: true });
  assert.equal(onceReset.error, null);
  assert.equal(onceReset.data.repeat_every, 1);
  assert.equal(onceReset.data.recurrence_end_date, null);

  assert.ok(sanitizeTaskPayload({ title: 'Bad step', interval_type: 'DAILY', repeat_every: 0 }, { isCreate: true }).error);
  assert.ok(sanitizeTaskPayload({ title: 'Bad step', interval_type: 'DAILY', repeat_every: 500 }, { isCreate: true }).error);
  assert.ok(sanitizeTaskPayload({ title: 'Bad flag', is_private: 'yes' }, { isCreate: true }).error);
  assert.ok(sanitizeTaskPayload({ title: 'Bad end', recurrence_end_date: 'nope' }, { isCreate: true }).error);

  // private_team cleared when is_private is false; normalized for role: prefix
  const clearTeam = sanitizeTaskPayload({
    title: 'Public Team Reset',
    is_private: false,
    private_team: 'Avionics'
  }, { isCreate: true });
  assert.equal(clearTeam.error, null);
  assert.equal(clearTeam.data.private_team, null);

  const roleTeam = sanitizeTaskPayload({
    title: 'Tech Private Task',
    is_private: true,
    private_team: 'ROLE: Tech'
  }, { isCreate: true });
  assert.equal(roleTeam.error, null);
  assert.equal(roleTeam.data.private_team, 'role:tech');

  // is_archived sets / clears archived_at
  const archOn = sanitizeTaskPayload({ is_archived: true }, { isCreate: false });
  assert.equal(archOn.error, null);
  assert.equal(archOn.data.is_archived, true);
  assert.ok(archOn.data.archived_at instanceof Date);

  const archOff = sanitizeTaskPayload({ is_archived: false }, { isCreate: false });
  assert.equal(archOff.error, null);
  assert.equal(archOff.data.is_archived, false);
  assert.equal(archOff.data.archived_at, null);
});

test('canAccessTask & buildTaskVisibilityWhere allow admins to see all and isolate person/team private tasks', () => {
  const admin1   = { id: 1, role: { name: 'admin' }, department: 'Ops' };
  const admin2   = { id: 2, role: { name: 'admin' }, department: 'IT' };
  const manager  = { id: 3, role: { name: 'manager' }, department: 'Training' };
  const techA    = { id: 4, role: { name: 'tech' }, department: 'Avionics' };
  const techB    = { id: 5, role: { name: 'tech' }, department: 'SimOps' };

  const teamTask       = { id: 10, is_private: false, created_by: 1, assigned_to: null };
  const adminPersonal  = { id: 11, is_private: true,  created_by: 1, assigned_to: 1, private_team: null };
  const personPrivate  = { id: 12, is_private: true,  created_by: 1, assigned_to: 4, private_team: null };
  const deptPrivate    = { id: 13, is_private: true,  created_by: 1, assigned_to: null, private_team: 'Avionics' };
  const rolePrivate    = { id: 14, is_private: true,  created_by: 1, assigned_to: null, private_team: 'role:tech' };

  assert.equal(isAdminUser(admin1), true);
  assert.equal(isAdminUser(manager), false);
  assert.equal(canAccessTask(teamTask, manager), true);

  // Admins see everything (personal, person-private, team-private)
  assert.equal(canAccessTask(adminPersonal, admin1), true);
  assert.equal(canAccessTask(adminPersonal, admin2), true);
  assert.equal(canAccessTask(personPrivate, admin2), true);
  assert.equal(canAccessTask(deptPrivate, admin2), true);

  // Admin personal hidden from non-admins
  assert.equal(canAccessTask(adminPersonal, manager), false);
  assert.equal(canAccessTask(adminPersonal, techA), false);

  // Person-private visible ONLY to assigned person (+ admins)
  assert.equal(canAccessTask(personPrivate, techA), true);
  assert.equal(canAccessTask(personPrivate, techB), false);
  assert.equal(canAccessTask(personPrivate, manager), false);

  // Department-private visible ONLY to that department (+ admins)
  assert.equal(matchesPrivateTeam(deptPrivate, techA), true);
  assert.equal(canAccessTask(deptPrivate, techA), true);
  assert.equal(canAccessTask(deptPrivate, techB), false);
  assert.equal(canAccessTask(deptPrivate, manager), false);

  // Role-private visible ONLY to matching role (+ admins)
  assert.equal(canAccessTask(rolePrivate, techA), true);
  assert.equal(canAccessTask(rolePrivate, techB), true);
  assert.equal(canAccessTask(rolePrivate, manager), false);

  assert.deepEqual(buildTaskVisibilityWhere(admin1, { scope: 'private' }), { is_private: true });
  assert.deepEqual(buildTaskVisibilityWhere(admin1, { scope: 'team' }), { is_private: false });
  assert.deepEqual(buildTaskVisibilityWhere(admin1, { scope: 'all' }), {});

  const mgrTeam = buildTaskVisibilityWhere(manager, { scope: 'team' });
  assert.deepEqual(mgrTeam, { is_private: false });

  const techPrivSql = buildTaskVisibilitySql(techA, { alias: 't', includeArchived: false });
  assert.match(techPrivSql.sql, /t\.is_archived = 0/);
  assert.match(techPrivSql.sql, /t\.assigned_to = :visUid/);
  assert.equal(techPrivSql.replacements.visUid, 4);
  assert.equal(techPrivSql.replacements.visDept, 'Avionics');
  assert.equal(techPrivSql.replacements.visRoleTag, 'role:tech');

  const adminSql = buildTaskVisibilitySql(admin1, { includeArchived: false });
  assert.equal(adminSql.sql, 'AND is_archived = 0');
});

test('computeNextTaskDueDate advances daily/weekly/monthly/yearly with end-date boundary & clamping', () => {
  assert.equal(computeNextTaskDueDate('2026-05-01T09:00:00Z', 'ONCE', 1), null);

  const dNext = computeNextTaskDueDate('2026-05-01T09:00:00Z', 'DAILY', 3);
  assert.equal(dNext.toISOString(), '2026-05-04T09:00:00.000Z');

  const wNext = computeNextTaskDueDate('2026-05-01T09:00:00Z', 'WEEKLY', 2);
  assert.equal(wNext.toISOString(), '2026-05-15T09:00:00.000Z');

  // Jan 31 + 1 month clamps to Feb 28 (non-leap 2026)
  const mClamp = computeNextTaskDueDate('2026-01-31T10:30:00Z', 'MONTHLY', 1);
  assert.equal(mClamp.toISOString(), '2026-02-28T10:30:00.000Z');

  // Leap-day Feb 29, 2024 + 1 year clamps to Feb 28, 2025
  const yClamp = computeNextTaskDueDate('2024-02-29T08:00:00Z', 'YEARLY', 1);
  assert.equal(yClamp.toISOString(), '2025-02-28T08:00:00.000Z');

  // Respects recurrence_end_date limit
  const blocked = computeNextTaskDueDate('2026-05-10T09:00:00Z', 'WEEKLY', 1, '2026-05-15');
  assert.equal(blocked, null);
});

test('sanitizeTaskPayload rejects invalid fields on create and handles partial updates', () => {
  assert.ok(sanitizeTaskPayload({ title: '   ' }, { isCreate: true }).error);
  assert.ok(sanitizeTaskPayload({ title: 'Test', estimated_hours: -1 }, { isCreate: true }).error);
  assert.ok(sanitizeTaskPayload({ title: 'Test', status: 'BOGUS' }, { isCreate: true }).error);
  assert.ok(sanitizeTaskPayload({ title: 'Test', due_date: 'not-a-date' }, { isCreate: true }).error);

  const doneUpdate = sanitizeTaskPayload({ status: 'DONE' }, { isCreate: false, taskId: 12 });
  assert.equal(doneUpdate.error, null);
  assert.equal(doneUpdate.data.status, 'DONE');
  assert.ok(doneUpdate.data.completed_at instanceof Date);
  assert.equal('title' in doneUpdate.data, false);

  const reopenUpdate = sanitizeTaskPayload({ status: 'TODO', assigned_to: '' }, { isCreate: false, taskId: 12 });
  assert.equal(reopenUpdate.error, null);
  assert.equal(reopenUpdate.data.completed_at, null);
  assert.equal(reopenUpdate.data.assigned_to, null);

  const selfParent = sanitizeTaskPayload({ parent_id: 12 }, { isCreate: false, taskId: 12 });
  assert.match(selfParent.error, /own parent/i);
});

test('sanitizeBulkAction deduplicates IDs and validates each action value', () => {
  const okStatus = sanitizeBulkAction({ ids: [1, '2', 1], action: 'status', value: 'review' });
  assert.equal(okStatus.error, null);
  assert.deepEqual(okStatus.data, { ids: [1, 2], action: 'status', value: 'REVIEW' });

  const okUnassign = sanitizeBulkAction({ ids: [5], action: 'assign', value: '' });
  assert.equal(okUnassign.error, null);
  assert.equal(okUnassign.data.value, null);

  const okArchive = sanitizeBulkAction({ ids: [2, 3], action: 'archive' });
  assert.equal(okArchive.error, null);
  assert.deepEqual(okArchive.data, { ids: [2, 3], action: 'archive', value: null });

  const okUnarchive = sanitizeBulkAction({ ids: [4], action: 'unarchive' });
  assert.equal(okUnarchive.error, null);
  assert.deepEqual(okUnarchive.data, { ids: [4], action: 'unarchive', value: null });

  assert.ok(sanitizeBulkAction({ ids: [], action: 'delete' }).error);
  assert.ok(sanitizeBulkAction({ ids: Array.from({ length: 101 }, (_, i) => i + 1), action: 'delete' }).error);
  assert.ok(sanitizeBulkAction({ ids: [1], action: 'status', value: 'INVALID' }).error);
  assert.ok(sanitizeBulkAction({ ids: [1], action: 'unknown' }).error);
});

test('extractMentionUsernames deduplicates mentions and ignores emails', () => {
  const text = 'Hey @m.rossi and @elena_b, please review with @m.rossi. Mail support@cae.com if blocked.';
  const mentions = extractMentionUsernames(text);
  assert.deepEqual(mentions, ['m.rossi', 'elena_b']);
});
