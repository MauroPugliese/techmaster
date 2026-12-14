// =============================================================================
// services/task-payload.service.js — Pure Validation & Normalization for Tasks
// =============================================================================

const { Op } = require('sequelize');

const VALID_STATUSES   = ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE', 'CANCELLED', 'OVERDUE'];
const VALID_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const VALID_INTERVALS  = ['ONCE', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const BULK_ACTIONS     = ['status', 'priority', 'assign', 'archive', 'unarchive', 'delete'];

const ALLOWLISTED_FIELDS = [
  'title',
  'description',
  'parent_id',
  'category_id',
  'simulator_id',
  'assigned_to',
  'interval_type',
  'repeat_every',
  'status',
  'priority',
  'is_private',
  'private_team',
  'is_archived',
  'due_date',
  'recurrence_end_date',
  'estimated_hours',
  'actual_hours',
  'tags'
];

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function parseBooleanFlag(raw, fieldLabel) {
  if (raw === undefined || raw === null || raw === false || raw === 'false' || raw === 0 || raw === '0') {
    return { value: false, error: null };
  }
  if (raw === true || raw === 'true' || raw === 1 || raw === '1') {
    return { value: true, error: null };
  }
  return { value: false, error: `${fieldLabel} must be a boolean` };
}

function parseNullablePositiveInt(raw, fieldLabel) {
  if (raw === null || raw === undefined || raw === '') return { value: null, error: null };
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    return { value: null, error: `${fieldLabel} must be a positive integer` };
  }
  return { value: n, error: null };
}

function parseNullableHours(raw, fieldLabel) {
  if (raw === null || raw === undefined || raw === '') return { value: null, error: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 10000) {
    return { value: null, error: `${fieldLabel} must be a valid non-negative number` };
  }
  return { value: Math.round(n * 100) / 100, error: null };
}

function normalizeTags(raw) {
  if (raw === null || raw === undefined || raw === '') return [];
  const source = Array.isArray(raw) ? raw : String(raw).split(',');
  const seen = new Set();
  const out = [];
  for (const item of source) {
    const clean = String(item ?? '').trim().slice(0, 40);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= 20) break;
    }
  }
  return out;
}

/**
 * Validate and normalize incoming task creation or partial update payloads.
 * Returns { error, data } without mutating the source object.
 */
function sanitizeTaskPayload(body, { isCreate = false, taskId = null, existingStatus = null, existingCompletedAt = null } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Invalid request payload', data: null };
  }

  const data = {};

  if (isCreate || hasOwn(body, 'title')) {
    const title = String(body.title ?? '').trim();
    if (!title) return { error: 'Task title is required', data: null };
    if (title.length > 300) return { error: 'Task title must be 300 characters or fewer', data: null };
    data.title = title;
  }

  if (hasOwn(body, 'description')) {
    data.description = body.description === null || body.description === undefined
      ? null
      : String(body.description).trim() || null;
  }

  if (isCreate || hasOwn(body, 'interval_type')) {
    const interval = String(body.interval_type ?? 'ONCE').toUpperCase();
    if (!VALID_INTERVALS.includes(interval)) {
      return { error: `Invalid interval_type: ${interval}`, data: null };
    }
    data.interval_type = interval;
  }

  if (isCreate || hasOwn(body, 'repeat_every')) {
    const rawEvery = body.repeat_every ?? 1;
    const every = Number(rawEvery);
    if (!Number.isInteger(every) || every < 1 || every > 365) {
      return { error: 'repeat_every must be an integer between 1 and 365', data: null };
    }
    data.repeat_every = every;
  }

  if (isCreate || hasOwn(body, 'is_private')) {
    const parsedFlag = parseBooleanFlag(body.is_private, 'is_private');
    if (parsedFlag.error) return { error: parsedFlag.error, data: null };
    data.is_private = parsedFlag.value;
  }

  if (hasOwn(body, 'private_team')) {
    if (body.private_team === null || body.private_team === undefined || String(body.private_team).trim() === '') {
      data.private_team = null;
    } else {
      const cleanTeam = String(body.private_team).trim();
      if (cleanTeam.length > 100) {
        return { error: 'private_team must be 100 characters or fewer', data: null };
      }
      data.private_team = cleanTeam.toLowerCase().startsWith('role:')
        ? `role:${cleanTeam.slice(5).trim().toLowerCase()}`
        : cleanTeam;
    }
  }

  if (data.is_private === false) {
    data.private_team = null;
  }

  if (isCreate || hasOwn(body, 'is_archived')) {
    const parsedArch = parseBooleanFlag(body.is_archived, 'is_archived');
    if (parsedArch.error) return { error: parsedArch.error, data: null };
    data.is_archived = parsedArch.value;
    data.archived_at = parsedArch.value ? new Date() : null;
  }

  if (isCreate || hasOwn(body, 'status')) {
    const status = String(body.status ?? 'TODO').toUpperCase();
    if (!VALID_STATUSES.includes(status)) {
      return { error: `Invalid status: ${status}`, data: null };
    }
    data.status = status;
    if (status === 'DONE') {
      if (existingStatus !== 'DONE' || !existingCompletedAt) {
        data.completed_at = new Date();
      }
    } else {
      data.completed_at = null;
    }
  }

  if (isCreate || hasOwn(body, 'priority')) {
    const priority = String(body.priority ?? 'MEDIUM').toUpperCase();
    if (!VALID_PRIORITIES.includes(priority)) {
      return { error: `Invalid priority: ${priority}`, data: null };
    }
    data.priority = priority;
  }

  for (const idField of ['assigned_to', 'parent_id', 'category_id', 'simulator_id']) {
    if (hasOwn(body, idField)) {
      const parsed = parseNullablePositiveInt(body[idField], idField);
      if (parsed.error) return { error: parsed.error, data: null };
      if (idField === 'parent_id' && taskId && parsed.value === Number(taskId)) {
        return { error: 'Task cannot be its own parent', data: null };
      }
      data[idField] = parsed.value;
    }
  }

  for (const hrField of ['estimated_hours', 'actual_hours']) {
    if (hasOwn(body, hrField)) {
      const parsed = parseNullableHours(body[hrField], hrField);
      if (parsed.error) return { error: parsed.error, data: null };
      data[hrField] = parsed.value;
    }
  }

  if (hasOwn(body, 'due_date')) {
    if (body.due_date === null || body.due_date === undefined || body.due_date === '') {
      data.due_date = null;
    } else {
      const parsedDate = new Date(body.due_date);
      if (Number.isNaN(parsedDate.getTime())) {
        return { error: 'Invalid due_date format', data: null };
      }
      data.due_date = parsedDate;
    }
  }

  if (hasOwn(body, 'recurrence_end_date')) {
    if (body.recurrence_end_date === null || body.recurrence_end_date === undefined || body.recurrence_end_date === '') {
      data.recurrence_end_date = null;
    } else {
      const parsedEnd = new Date(body.recurrence_end_date);
      if (Number.isNaN(parsedEnd.getTime())) {
        return { error: 'Invalid recurrence_end_date format', data: null };
      }
      data.recurrence_end_date = parsedEnd;
    }
  }

  if (data.interval_type === 'ONCE') {
    data.repeat_every = 1;
    data.recurrence_end_date = null;
  }

  if (isCreate || hasOwn(body, 'tags')) {
    data.tags = normalizeTags(body.tags);
  }

  if (!isCreate && !Object.keys(data).length) {
    return { error: 'No valid updatable fields provided', data: null };
  }

  return { error: null, data };
}

/**
 * Validate bulk task operations (`status`, `priority`, `assign`, `delete`).
 */
function sanitizeBulkAction(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Invalid bulk payload', data: null };
  }

  if (!Array.isArray(body.ids) || !body.ids.length) {
    return { error: 'Select at least one task id', data: null };
  }

  const uniqueIds = [];
  const seen = new Set();
  for (const rawId of body.ids) {
    const parsed = parseNullablePositiveInt(rawId, 'task id');
    if (parsed.error || !parsed.value) {
      return { error: 'All ids must be positive integers', data: null };
    }
    if (!seen.has(parsed.value)) {
      seen.add(parsed.value);
      uniqueIds.push(parsed.value);
    }
  }

  if (uniqueIds.length > 100) {
    return { error: 'Bulk actions support up to 100 tasks at once', data: null };
  }

  const action = String(body.action ?? '').toLowerCase();
  if (!BULK_ACTIONS.includes(action)) {
    return { error: `Unsupported bulk action: ${action}`, data: null };
  }

  let value = null;
  if (action === 'status') {
    const s = String(body.value ?? '').toUpperCase();
    if (!VALID_STATUSES.includes(s)) return { error: `Invalid bulk status: ${s}`, data: null };
    value = s;
  } else if (action === 'priority') {
    const p = String(body.value ?? '').toUpperCase();
    if (!VALID_PRIORITIES.includes(p)) return { error: `Invalid bulk priority: ${p}`, data: null };
    value = p;
  } else if (action === 'assign') {
    const parsed = parseNullablePositiveInt(body.value, 'assigned_to');
    if (parsed.error) return { error: parsed.error, data: null };
    value = parsed.value;
  }

  return { error: null, data: { ids: uniqueIds, action, value } };
}

/**
 * Extract unique @username mentions from comment text while ignoring emails.
 */
function extractMentionUsernames(content = '') {
  const regex = /(?:^|[\s([{"'])@([a-zA-Z0-9_.-]+)/g;
  const usernames = new Set();
  let match;
  while ((match = regex.exec(String(content))) !== null) {
    const clean = match[1].replace(/[.,;:!?)]+$/, '');
    if (clean) usernames.add(clean);
  }
  return Array.from(usernames);
}

/**
 * Return true if user holds the administrator role.
 */
function isAdminUser(user) {
  const roleName = user?.role?.name || user?.role || '';
  return String(roleName).toLowerCase() === 'admin';
}

/**
 * Return true if user belongs to the team/department specified on a private task.
 */
function matchesPrivateTeam(task, user) {
  const team = String(task?.private_team || '').trim();
  if (!team || !user) return false;
  if (team.toLowerCase().startsWith('role:')) {
    const targetRole = team.slice(5).trim().toLowerCase();
    const userRole = String(user?.role?.name || user?.role || '').trim().toLowerCase();
    return Boolean(targetRole && userRole && targetRole === userRole);
  }
  const userDept = String(user?.department || '').trim().toLowerCase();
  return Boolean(userDept && team.toLowerCase() === userDept);
}

/**
 * Enforce access control on a single task:
 * - Non-private tasks are visible to all.
 * - Admins see ALL private tasks (personal, person-assigned, and team-scoped).
 * - Non-admins see private tasks only when assigned to them or scoped to their team.
 */
function canAccessTask(task, user) {
  if (!task) return false;
  if (!task.is_private) return true;
  if (isAdminUser(user)) return true;
  const uid = Number(user?.id);
  if (Number.isInteger(uid) && uid > 0 && Number(task.assigned_to) === uid) {
    return true;
  }
  return matchesPrivateTeam(task, user);
}

/**
 * Build Sequelize WHERE clause restricting private tasks cleanly.
 * Admins see all tasks; non-admins see public tasks plus private tasks assigned to them or their team.
 */
function buildTaskVisibilityWhere(user, { scope = 'all' } = {}) {
  const normScope = String(scope || 'all').toLowerCase();
  if (isAdminUser(user)) {
    if (normScope === 'private') return { is_private: true };
    if (normScope === 'team')    return { is_private: false };
    return {};
  }

  if (normScope === 'team') {
    return { is_private: false };
  }

  const uid = Number(user?.id);
  const privateMatchers = [];
  if (Number.isInteger(uid) && uid > 0) {
    privateMatchers.push({ is_private: true, assigned_to: uid });
  }
  const userDept = String(user?.department || '').trim();
  if (userDept) {
    privateMatchers.push({ is_private: true, private_team: userDept });
  }
  const userRole = String(user?.role?.name || user?.role || '').trim().toLowerCase();
  if (userRole) {
    privateMatchers.push({ is_private: true, private_team: `role:${userRole}` });
  }

  if (normScope === 'private') {
    return privateMatchers.length ? { [Op.or]: privateMatchers } : { id: -1 };
  }

  if (!privateMatchers.length) {
    return { is_private: false };
  }

  return {
    [Op.or]: [
      { is_private: false },
      ...privateMatchers
    ]
  };
}

/**
 * Build parameterized SQL snippet & replacements for raw SQL queries against `tasks`.
 */
function buildTaskVisibilitySql(user, { alias = '', includeArchived = false } = {}) {
  const p = alias ? `${alias}.` : '';
  const clauses = [];
  const replacements = {};

  if (!includeArchived) {
    clauses.push(`${p}is_archived = 0`);
  }

  if (!isAdminUser(user)) {
    const uid = Number(user?.id) || 0;
    const dept = String(user?.department || '').trim();
    const role = String(user?.role?.name || user?.role || '').trim().toLowerCase();
    replacements.visUid = uid;
    replacements.visDept = dept;
    replacements.visRoleTag = role ? `role:${role}` : '';

    const privParts = [];
    if (uid > 0) privParts.push(`${p}assigned_to = :visUid`);
    if (dept) privParts.push(`(${p}private_team IS NOT NULL AND :visDept <> '' AND LOWER(TRIM(${p}private_team)) = LOWER(TRIM(:visDept)))`);
    if (role) privParts.push(`(${p}private_team IS NOT NULL AND LOWER(TRIM(${p}private_team)) = :visRoleTag)`);

    clauses.push(
      privParts.length
        ? `(${p}is_private = 0 OR ${privParts.join(' OR ')})`
        : `${p}is_private = 0`
    );
  }

  return {
    sql: clauses.length ? `AND ${clauses.join(' AND ')}` : '',
    replacements
  };
}

/**
 * Compute the next occurrence due_date for a recurring task with month/leap-day clamping.
 * Returns null if interval_type is ONCE, invalid, or past recurrence_end_date.
 */
function computeNextTaskDueDate(currentDueDate, intervalType, repeatEvery = 1, recurrenceEndDate = null) {
  const interval = String(intervalType || 'ONCE').toUpperCase();
  if (interval === 'ONCE' || !VALID_INTERVALS.includes(interval)) return null;

  const step = Number.isInteger(Number(repeatEvery)) && Number(repeatEvery) >= 1
    ? Math.min(365, Number(repeatEvery))
    : 1;

  const base = currentDueDate ? new Date(currentDueDate) : new Date();
  if (Number.isNaN(base.getTime())) return null;

  const next = new Date(base.getTime());
  if (interval === 'DAILY') {
    next.setUTCDate(next.getUTCDate() + step);
  } else if (interval === 'WEEKLY') {
    next.setUTCDate(next.getUTCDate() + 7 * step);
  } else if (interval === 'MONTHLY') {
    const origDay = base.getUTCDate();
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + step);
    const lastDayOfTargetMonth = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    next.setUTCDate(Math.min(origDay, lastDayOfTargetMonth));
  } else if (interval === 'YEARLY') {
    const origMonth = base.getUTCMonth();
    const origDay = base.getUTCDate();
    next.setUTCDate(1);
    next.setUTCFullYear(next.getUTCFullYear() + step);
    next.setUTCMonth(origMonth);
    const lastDayOfTargetMonth = new Date(Date.UTC(next.getUTCFullYear(), origMonth + 1, 0)).getUTCDate();
    next.setUTCDate(Math.min(origDay, lastDayOfTargetMonth));
  }

  if (recurrenceEndDate) {
    const endLimit = new Date(recurrenceEndDate);
    if (!Number.isNaN(endLimit.getTime())) {
      const endEod = new Date(Date.UTC(
        endLimit.getUTCFullYear(),
        endLimit.getUTCMonth(),
        endLimit.getUTCDate(),
        23, 59, 59, 999
      ));
      if (next.getTime() > endEod.getTime()) {
        return null;
      }
    }
  }

  return next;
}

module.exports = {
  VALID_STATUSES,
  VALID_PRIORITIES,
  VALID_INTERVALS,
  BULK_ACTIONS,
  ALLOWLISTED_FIELDS,
  sanitizeTaskPayload,
  sanitizeBulkAction,
  extractMentionUsernames,
  isAdminUser,
  matchesPrivateTeam,
  canAccessTask,
  buildTaskVisibilityWhere,
  buildTaskVisibilitySql,
  computeNextTaskDueDate
};
