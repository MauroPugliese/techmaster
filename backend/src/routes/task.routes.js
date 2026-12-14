// =============================================================================
// routes/task.routes.js — Enhanced Task Manager API
// =============================================================================
const router = require('express').Router();
const { Op } = require('sequelize');
const { Task, Simulator, User, Role, TaskComment, Notification, sequelize } = require('../models');
const { authorize } = require('../middleware/auth.middleware');
const { parseDateFilter } = require('../middleware/error.middleware');
const { validateIdParam } = require('../middleware/validation.middleware');
const {
  sanitizeTaskPayload,
  sanitizeBulkAction,
  extractMentionUsernames,
  isAdminUser,
  matchesPrivateTeam,
  canAccessTask,
  buildTaskVisibilityWhere,
  computeNextTaskDueDate
} = require('../services/task-payload.service');
const { emitDomainUpdate } = require('../config/socket');

async function emitTaskDomainUpdate(req, payload, { isPrivate = false, tasks = [] } = {}) {
  if (!isPrivate) {
    emitDomainUpdate(payload);
    return;
  }
  const io = req.app?.get?.('io');
  if (!io) return;
  try {
    const activeUsers = await User.findAll({
      where: { is_active: true },
      include: [{ model: Role, as: 'role', attributes: ['name'] }],
      attributes: ['id', 'department']
    });
    const targets = new Set();
    if (req.user?.id) targets.add(Number(req.user.id));
    for (const u of activeUsers) {
      const uid = Number(u.id);
      if (isAdminUser(u) || tasks.some(t => canAccessTask(t, u) || Number(t?.created_by) === uid || Number(t?.assigned_to) === uid)) {
        targets.add(uid);
      }
    }
    const enriched = { ...payload, timestamp: new Date().toISOString() };
    for (const uid of targets) {
      io.to(`user_${uid}`).emit('domain:updated', enriched);
    }
  } catch {
    if (req.user?.id) {
      io.to(`user_${req.user.id}`).emit('domain:updated', { ...payload, timestamp: new Date().toISOString() });
    }
  }
}

async function spawnNextRecurringTask(completedTask, transaction = null) {
  if (!completedTask || completedTask.parent_id !== null) return null;
  const interval = String(completedTask.interval_type || 'ONCE').toUpperCase();
  if (interval === 'ONCE') return null;

  const nextDue = computeNextTaskDueDate(
    completedTask.due_date,
    interval,
    completedTask.repeat_every || 1,
    completedTask.recurrence_end_date || null
  );
  if (!nextDue) return null;

  const opts = transaction ? { transaction } : {};
  const priv = Boolean(completedTask.is_private);
  const nextTask = await Task.create({
    parent_id: null,
    category_id: completedTask.category_id || null,
    simulator_id: completedTask.simulator_id || null,
    created_by: completedTask.created_by,
    assigned_to: completedTask.assigned_to || null,
    title: completedTask.title,
    description: completedTask.description || null,
    interval_type: interval,
    repeat_every: Number(completedTask.repeat_every) || 1,
    recurrence_end_date: completedTask.recurrence_end_date || null,
    status: 'TODO',
    priority: completedTask.priority || 'MEDIUM',
    is_private: priv,
    private_team: priv ? (completedTask.private_team || null) : null,
    due_date: nextDue,
    completed_at: null,
    is_archived: false,
    archived_at: null,
    estimated_hours: completedTask.estimated_hours ?? null,
    actual_hours: null,
    tags: Array.isArray(completedTask.tags) ? [...completedTask.tags] : []
  }, opts);

  const childSubtasks = await Task.findAll({
    where: { parent_id: completedTask.id },
    order: [['id', 'ASC']],
    ...opts
  });
  if (childSubtasks.length > 0) {
    await Task.bulkCreate(
      childSubtasks.map((sub) => ({
        parent_id: nextTask.id,
        category_id: sub.category_id || null,
        simulator_id: sub.simulator_id || null,
        created_by: completedTask.created_by,
        assigned_to: sub.assigned_to || null,
        title: sub.title,
        description: sub.description || null,
        interval_type: 'ONCE',
        repeat_every: 1,
        status: 'TODO',
        priority: sub.priority || 'MEDIUM',
        is_private: priv,
        private_team: priv ? (completedTask.private_team || null) : null,
        is_archived: false,
        archived_at: null,
        estimated_hours: sub.estimated_hours ?? null,
        tags: Array.isArray(sub.tags) ? [...sub.tags] : []
      })),
      opts
    );
  }

  return nextTask;
}

const TASK_INCLUDES = [
  { model: Task, as: 'subtasks' },
  {
    model: Simulator,
    as: 'simulator',
    attributes: ['id', 'code', 'name', 'bay_code', 'aircraft_type', 'status'],
    required: false
  },
  {
    model: User,
    as: 'assignee',
    attributes: ['id', 'first_name', 'last_name', 'username', 'avatar_url', 'department']
  },
  {
    model: User,
    as: 'creator',
    attributes: ['id', 'first_name', 'last_name', 'username']
  },
  {
    model: TaskComment,
    as: 'comments',
    attributes: ['id']
  }
];

function serializeTask(taskInstance) {
  const plain = taskInstance.toJSON();
  const subtasks = Array.isArray(plain.subtasks)
    ? [...plain.subtasks].sort((a, b) => a.id - b.id)
    : [];
  const commentsCount = Array.isArray(plain.comments) ? plain.comments.length : 0;
  const { comments: _comments, ...rest } = plain;
  return {
    ...rest,
    subtasks,
    comments_count: commentsCount
  };
}

// ── Static routes MUST stay before /:id ──────────────────────────────────────

// GET /api/tasks/assignees — Lightweight active user list for assignment/mentions
router.get('/assignees', async (req, res, next) => {
  try {
    const users = await User.findAll({
      where: { is_active: true },
      attributes: ['id', 'username', 'first_name', 'last_name', 'department', 'job_title', 'avatar_url'],
      order: [['first_name', 'ASC'], ['last_name', 'ASC']]
    });
    res.json({ success: true, data: users });
  } catch (err) { next(err); }
});

// POST /api/tasks/archive-done — Archive all visible DONE top-level tasks
router.post('/archive-done', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const scope = String(req.body?.scope || req.query?.scope || 'all').toLowerCase();
    const visibilityWhere = buildTaskVisibilityWhere(req.user, { scope });
    const candidates = await Task.findAll({
      where: {
        parent_id: null,
        status: 'DONE',
        is_archived: false,
        [Op.and]: [visibilityWhere]
      },
      transaction
    });

    const uid = Number(req.user?.id);
    const roleName = req.user?.role?.name;
    const allowed = roleName === 'tech'
      ? candidates.filter(t => Number(t.created_by) === uid || Number(t.assigned_to) === uid || matchesPrivateTeam(t, req.user))
      : candidates;

    if (!allowed.length) {
      await transaction.commit();
      return res.json({ success: true, data: { archived: 0, ids: [] } });
    }

    const ids = allowed.map(t => t.id);
    const now = new Date();
    await Task.update({ is_archived: true, archived_at: now }, { where: { id: { [Op.in]: ids } }, transaction });
    await Task.update({ is_archived: true, archived_at: now }, { where: { parent_id: { [Op.in]: ids } }, transaction });
    await transaction.commit();

    const hasPrivate = allowed.some(t => Boolean(t.is_private));
    const allPrivate = allowed.every(t => Boolean(t.is_private));
    if (hasPrivate) {
      await emitTaskDomainUpdate(req, { domain: 'tasks', action: 'archive-done', ids, actorId: uid || null }, { isPrivate: true, tasks: allowed });
    }
    if (!allPrivate) {
      emitDomainUpdate({ domain: 'tasks', action: 'archive-done', ids, actorId: uid || null });
    }

    res.json({ success: true, data: { archived: ids.length, ids } });
  } catch (err) {
    await transaction.rollback().catch(() => {});
    next(err);
  }
});

// PATCH /api/tasks/bulk — Batch status / priority / assignment / archive / delete
router.patch('/bulk', authorize('admin', 'manager'), async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const { error, data } = sanitizeBulkAction(req.body);
    if (error) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: error });
    }

    const { ids, action, value } = data;
    const targetTasks = await Task.findAll({
      where: { id: { [Op.in]: ids } },
      transaction
    });
    if (targetTasks.length !== ids.length || targetTasks.some(t => !canAccessTask(t, req.user))) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'One or more tasks could not be found' });
    }
    const allPrivate = targetTasks.every(t => Boolean(t.is_private));
    const hasPrivate = targetTasks.some(t => Boolean(t.is_private));

    if (action === 'assign' && hasPrivate && !isAdminUser(req.user)) {
      await transaction.rollback();
      return res.status(403).json({ success: false, message: 'Only administrators can reassign private tasks' });
    }

    if (action === 'status') {
      await Task.update(
        { status: value, completed_at: value === 'DONE' ? new Date() : null },
        { where: { id: { [Op.in]: ids } }, transaction }
      );
      if (value === 'DONE') {
        for (const t of targetTasks) {
          if (t.status !== 'DONE' && t.parent_id === null && t.interval_type !== 'ONCE') {
            await spawnNextRecurringTask(t, transaction);
          }
        }
      }
    } else if (action === 'priority') {
      await Task.update({ priority: value }, { where: { id: { [Op.in]: ids } }, transaction });
    } else if (action === 'assign') {
      await Task.update({ assigned_to: value }, { where: { id: { [Op.in]: ids } }, transaction });
    } else if (action === 'archive') {
      const now = new Date();
      await Task.update({ is_archived: true, archived_at: now }, { where: { id: { [Op.in]: ids } }, transaction });
      await Task.update({ is_archived: true, archived_at: now }, { where: { parent_id: { [Op.in]: ids } }, transaction });
    } else if (action === 'unarchive') {
      await Task.update({ is_archived: false, archived_at: null }, { where: { id: { [Op.in]: ids } }, transaction });
      await Task.update({ is_archived: false, archived_at: null }, { where: { parent_id: { [Op.in]: ids } }, transaction });
    } else if (action === 'delete') {
      const childSubtasks = await Task.findAll({
        where: { parent_id: { [Op.in]: ids } },
        attributes: ['id'],
        transaction
      });
      const childIds = childSubtasks.map(s => s.id);
      const commentTaskIds = [...ids, ...childIds];
      await TaskComment.destroy({ where: { task_id: { [Op.in]: commentTaskIds } }, transaction });
      await Task.destroy({ where: { parent_id: { [Op.in]: ids } }, transaction });
      await Task.destroy({ where: { id: { [Op.in]: ids } }, transaction });
    }

    await transaction.commit();
    if (hasPrivate) {
      await emitTaskDomainUpdate(req, { domain: 'tasks', action: `bulk-${action}`, ids, actorId: req.user?.id || null }, { isPrivate: true, tasks: targetTasks });
    }
    if (!allPrivate) {
      emitDomainUpdate({ domain: 'tasks', action: `bulk-${action}`, ids, actorId: req.user?.id || null });
    }
    res.json({ success: true, data: { affected: ids.length, ids, action } });
  } catch (err) {
    await transaction.rollback().catch(() => {});
    next(err);
  }
});

// ── Collection & item CRUD ───────────────────────────────────────────────────

router.get('/', parseDateFilter, async (req, res, next) => {
  try {
    const { from, to } = req.dateRange;
    const { interval_type, status, priority, assigned_to, simulator_id, scope = 'all', archived = 'false', page = 1, limit = 100 } = req.query;

    const visibilityWhere = buildTaskVisibilityWhere(req.user, { scope });
    const allVisibilityWhere = buildTaskVisibilityWhere(req.user, { scope: 'all' });
    const andClauses = [visibilityWhere];
    const where = { parent_id: null }; // top-level only
    const normArch = String(archived ?? 'false').toLowerCase();
    if (normArch === 'true' || normArch === '1') {
      where.is_archived = true;
    } else if (normArch !== 'all') {
      where.is_archived = false;
    }
    if (simulator_id && Number.isInteger(Number(simulator_id)) && Number(simulator_id) > 0) {
      where.simulator_id = Number(simulator_id);
    }
    if (from || to) {
      const dateCond = {};
      if (from) dateCond[Op.gte] = from;
      if (to)   dateCond[Op.lte] = to;
      andClauses.push({
        [Op.or]: [
          { due_date: dateCond },
          { due_date: null, created_at: dateCond }
        ]
      });
    }
    where[Op.and] = andClauses;
    if (interval_type) where.interval_type = interval_type;
    if (status)        where.status        = status;
    if (priority)      where.priority      = priority;
    if (assigned_to === 'unassigned') {
      where.assigned_to = null;
    } else if (assigned_to !== undefined && assigned_to !== '') {
      const parsedAssignee = Number(assigned_to);
      if (!Number.isInteger(parsedAssignee) || parsedAssignee <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid assigned_to filter' });
      }
      where.assigned_to = parsedAssignee;
    }

    const parsedLimit = Math.min(250, Math.max(1, +limit || 100));
    const parsedPage  = Math.max(1, +page || 1);
    const order = (normArch === 'true' || normArch === '1')
      ? [['archived_at', 'DESC'], ['updated_at', 'DESC']]
      : [['due_date', 'ASC'], ['created_at', 'DESC']];

    const [{ count, rows }, archivedCount] = await Promise.all([
      Task.findAndCountAll({
        where,
        include: TASK_INCLUDES,
        distinct: true,
        limit: parsedLimit,
        offset: (parsedPage - 1) * parsedLimit,
        order
      }),
      Task.count({
        where: {
          parent_id: null,
          is_archived: true,
          [Op.and]: [allVisibilityWhere]
        }
      })
    ]);

    res.json({
      success: true,
      data: {
        items: rows.map(serializeTask),
        total: count,
        archived_count: archivedCount
      }
    });
  } catch (err) { next(err); }
});

router.get('/:id', validateIdParam, async (req, res, next) => {
  try {
    const task = await Task.findByPk(req.params.id, { include: TASK_INCLUDES });
    if (!task || !canAccessTask(task, req.user)) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    res.json({ success: true, data: serializeTask(task) });
  } catch (err) { next(err); }
});

router.post('/', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  try {
    const { error, data } = sanitizeTaskPayload(req.body, { isCreate: true });
    if (error) return res.status(400).json({ success: false, message: error });

    let parent = null;
    if (data.parent_id) {
      parent = await Task.findByPk(data.parent_id);
      if (!parent || !canAccessTask(parent, req.user)) {
        return res.status(404).json({ success: false, message: 'Parent task not found' });
      }
    }

    const isAdmin = isAdminUser(req.user);
    if (!isAdmin && (!parent || !parent.is_private)) {
      if (data.is_private || data.private_team) {
        return res.status(403).json({ success: false, message: 'Only administrators can create private tasks' });
      }
    }

    if (parent) {
      if (parent.is_private) {
        data.is_private = true;
        data.private_team = parent.private_team || null;
        if (!data.assigned_to && parent.assigned_to) {
          data.assigned_to = parent.assigned_to;
        }
      } else if (data.is_private) {
        return res.status(400).json({ success: false, message: 'Private tasks cannot be nested under a shared team task' });
      }
    }

    if (data.is_private) {
      if (!data.assigned_to && !data.private_team) {
        data.assigned_to = req.user.id;
      }
    } else {
      data.private_team = null;
    }

    const created = await Task.create({ ...data, created_by: req.user.id });
    if (created.assigned_to && Number(created.assigned_to) !== Number(req.user.id)) {
      const notif = await Notification.create({
        user_id: created.assigned_to,
        type: 'TASK_ASSIGNED',
        title: created.is_private ? `Private Task Assigned: ${created.title}` : `Task Assigned: ${created.title}`,
        body: `${req.user.first_name} ${req.user.last_name} assigned you ${created.is_private ? 'private ' : ''}task #${created.id}: "${created.title}".`,
        link: `/tasks?id=${created.id}`
      }).catch(() => null);
      const io = req.app.get('io');
      if (io && notif) io.to(`user_${created.assigned_to}`).emit('notification', notif.get({ plain: true }));
    }

    await emitTaskDomainUpdate(
      req,
      { domain: 'tasks', action: 'created', id: created.id, actorId: req.user?.id || null },
      { isPrivate: Boolean(created.is_private), tasks: [created] }
    );
    const hydrated = await Task.findByPk(created.id, { include: TASK_INCLUDES });
    res.status(201).json({ success: true, data: serializeTask(hydrated || created) });
  } catch (err) { next(err); }
});

router.put('/:id', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const task = await Task.findByPk(req.params.id);
    if (!task || !canAccessTask(task, req.user)) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }

    const roleName = req.user?.role?.name;
    if (
      roleName === 'tech' &&
      Number(task.created_by) !== Number(req.user.id) &&
      Number(task.assigned_to) !== Number(req.user.id) &&
      !matchesPrivateTeam(task, req.user)
    ) {
      return res.status(403).json({ success: false, message: 'Technicians can only update tasks assigned to them or their team' });
    }

    const { error, data } = sanitizeTaskPayload(req.body, {
      isCreate: false,
      taskId: task.id,
      existingStatus: task.status,
      existingCompletedAt: task.completed_at
    });
    if (error) return res.status(400).json({ success: false, message: error });

    if (!isAdminUser(req.user)) {
      if (
        (data.is_private !== undefined && Boolean(data.is_private) !== Boolean(task.is_private)) ||
        (data.private_team !== undefined && (data.private_team || null) !== (task.private_team || null))
      ) {
        return res.status(403).json({ success: false, message: 'Only administrators can modify task privacy settings' });
      }
    }

    const effectivePrivate = data.is_private !== undefined ? Boolean(data.is_private) : Boolean(task.is_private);
    if (data.parent_id) {
      const parent = await Task.findByPk(data.parent_id);
      if (!parent || !canAccessTask(parent, req.user)) {
        return res.status(404).json({ success: false, message: 'Parent task not found' });
      }
      if (parent.is_private && !effectivePrivate) {
        data.is_private = true;
        data.private_team = parent.private_team || null;
      } else if (!parent.is_private && effectivePrivate) {
        return res.status(400).json({ success: false, message: 'Private tasks cannot be nested under a shared team task' });
      }
    }

    const finalPrivate = data.is_private !== undefined ? Boolean(data.is_private) : Boolean(task.is_private);
    const finalTeam = finalPrivate
      ? (data.private_team !== undefined ? data.private_team : task.private_team)
      : null;
    if (!finalPrivate) {
      data.private_team = null;
    } else {
      const nextAssigned = data.assigned_to !== undefined ? data.assigned_to : task.assigned_to;
      if (!nextAssigned && !finalTeam) {
        data.assigned_to = task.created_by;
      }
    }

    const previousSnapshot = {
      is_private: Boolean(task.is_private),
      created_by: task.created_by,
      assigned_to: task.assigned_to,
      private_team: task.private_team
    };
    const previousStatus = task.status;
    const previousAssignee = task.assigned_to;
    const wasPrivate = Boolean(task.is_private);
    const previousTeam = task.private_team || null;
    await task.update(data);

    if (Boolean(task.is_private) !== wasPrivate || (task.private_team || null) !== previousTeam) {
      await Task.update(
        {
          is_private: Boolean(task.is_private),
          private_team: task.is_private ? (task.private_team || null) : null
        },
        { where: { parent_id: task.id } }
      );
    }

    if (data.is_archived !== undefined) {
      await Task.update(
        { is_archived: data.is_archived, archived_at: data.archived_at },
        { where: { parent_id: task.id } }
      );
    }

    let nextOccurrence = null;
    if (previousStatus !== 'DONE' && data.status === 'DONE' && task.parent_id === null && task.interval_type !== 'ONCE') {
      const nextCreated = await spawnNextRecurringTask(task);
      if (nextCreated) {
        const nextHydrated = await Task.findByPk(nextCreated.id, { include: TASK_INCLUDES });
        nextOccurrence = serializeTask(nextHydrated || nextCreated);
      }
    }

    if (data.assigned_to && Number(data.assigned_to) !== Number(previousAssignee) && Number(data.assigned_to) !== Number(req.user.id)) {
      const notif = await Notification.create({
        user_id: data.assigned_to,
        type: 'TASK_ASSIGNED',
        title: task.is_private ? `Private Task Assigned: ${task.title}` : `Task Assigned: ${task.title}`,
        body: `${req.user.first_name} ${req.user.last_name} assigned you ${task.is_private ? 'private ' : ''}task #${task.id}: "${task.title}".`,
        link: `/tasks?id=${task.id}`
      }).catch(() => null);
      const io = req.app.get('io');
      if (io && notif) io.to(`user_${data.assigned_to}`).emit('notification', notif.get({ plain: true }));
    }

    await emitTaskDomainUpdate(
      req,
      { domain: 'tasks', action: 'updated', id: task.id, actorId: req.user?.id || null },
      { isPrivate: Boolean(task.is_private) && wasPrivate, tasks: [previousSnapshot, task] }
    );
    const hydrated = await Task.findByPk(task.id, { include: TASK_INCLUDES });
    res.json({
      success: true,
      data: serializeTask(hydrated || task),
      ...(nextOccurrence ? { next_occurrence: nextOccurrence } : {})
    });
  } catch (err) { next(err); }
});

router.delete('/:id', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const task = await Task.findByPk(req.params.id, { transaction });
    if (!task || !canAccessTask(task, req.user)) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    const roleName = req.user?.role?.name;
    if (roleName === 'tech' && Number(task.created_by) !== Number(req.user.id)) {
      await transaction.rollback();
      return res.status(403).json({ success: false, message: 'Only managers, admins, or the task creator can delete this task' });
    }

    const subtasks = await Task.findAll({
      where: { parent_id: task.id },
      attributes: ['id'],
      transaction
    });
    const subtaskIds = subtasks.map(s => s.id);
    await TaskComment.destroy({ where: { task_id: { [Op.in]: [task.id, ...subtaskIds] } }, transaction });
    if (subtaskIds.length) {
      await Task.destroy({ where: { parent_id: task.id }, transaction });
    }
    await Task.destroy({ where: { id: task.id }, transaction });
    await transaction.commit();

    await emitTaskDomainUpdate(
      req,
      { domain: 'tasks', action: 'deleted', id: task.id, actorId: req.user?.id || null },
      { isPrivate: Boolean(task.is_private), tasks: [task] }
    );
    res.json({ success: true });
  } catch (err) {
    await transaction.rollback().catch(() => {});
    next(err);
  }
});

// ── Comments & @mentions ─────────────────────────────────────────────────────

router.get('/:id/comments', validateIdParam, async (req, res, next) => {
  try {
    const task = await Task.findByPk(req.params.id, {
      attributes: ['id', 'is_private', 'created_by', 'assigned_to', 'private_team']
    });
    if (!task || !canAccessTask(task, req.user)) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }
    const comments = await TaskComment.findAll({
      where: { task_id: req.params.id },
      include: [{
        model: User,
        as: 'author',
        attributes: ['id', 'first_name', 'last_name', 'username', 'avatar_url']
      }],
      order: [['created_at', 'ASC']]
    });
    res.json({ success: true, data: comments });
  } catch (err) { next(err); }
});

router.post('/:id/comments', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const task = await Task.findByPk(req.params.id);
    if (!task || !canAccessTask(task, req.user)) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }

    const content = String(req.body?.content ?? '').trim();
    if (!content) return res.status(400).json({ success: false, message: 'Content is required' });
    if (content.length > 2000) {
      return res.status(400).json({ success: false, message: 'Comment must be 2000 characters or fewer' });
    }

    const comment = await TaskComment.create({
      task_id: task.id,
      user_id: req.user.id,
      content
    });

    const usernames = extractMentionUsernames(content);
    if (usernames.length > 0) {
      const mentionedUsers = await User.findAll({
        where: { username: { [Op.in]: usernames }, is_active: true },
        include: [{ model: Role, as: 'role', attributes: ['name'] }]
      });

      const targets = mentionedUsers.filter(
        u => Number(u.id) !== Number(req.user.id) && (!task.is_private || canAccessTask(task, u))
      );
      if (targets.length > 0) {
        const preview = `${content.slice(0, 60)}${content.length > 60 ? '...' : ''}`;
        const notifs = await Notification.bulkCreate(
          targets.map(user => ({
            user_id: user.id,
            type: 'MENTION',
            title: `Mentioned in Task: ${task.title}`,
            body: `${req.user.first_name} ${req.user.last_name} (@${req.user.username}) mentioned you in a comment on task "${task.title}": "${preview}"`,
            link: `/tasks?id=${task.id}`
          })),
          { returning: true }
        );

        const io = req.app.get('io');
        if (io) {
          for (const notif of notifs) {
            const plain = typeof notif.get === 'function' ? notif.get({ plain: true }) : notif;
            io.to(`user_${plain.user_id}`).emit('notification', plain);
          }
        }
      }
    }

    const commentWithAuthor = await TaskComment.findByPk(comment.id, {
      include: [{
        model: User,
        as: 'author',
        attributes: ['id', 'first_name', 'last_name', 'username', 'avatar_url']
      }]
    });

    await emitTaskDomainUpdate(
      req,
      { domain: 'tasks', action: 'comment-added', id: task.id, actorId: req.user?.id || null },
      { isPrivate: Boolean(task.is_private), tasks: [task] }
    );
    res.status(201).json({ success: true, data: commentWithAuthor });
  } catch (err) { next(err); }
});

router.delete('/:id/comments/:commentId', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const task = await Task.findByPk(req.params.id, {
      attributes: ['id', 'is_private', 'created_by', 'assigned_to', 'private_team']
    });
    if (!task || !canAccessTask(task, req.user)) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }
    const commentId = Number(req.params.commentId);
    if (!Number.isInteger(commentId) || commentId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid comment ID' });
    }
    const comment = await TaskComment.findOne({
      where: { id: commentId, task_id: req.params.id }
    });
    if (!comment) return res.status(404).json({ success: false, message: 'Comment not found' });

    const roleName = req.user.role?.name || req.user.role;
    const isPrivileged = roleName === 'admin' || roleName === 'manager';
    if (comment.user_id !== req.user.id && !isPrivileged) {
      return res.status(403).json({ success: false, message: 'Insufficient permissions to delete this comment' });
    }

    await comment.destroy();
    await emitTaskDomainUpdate(
      req,
      { domain: 'tasks', action: 'comment-deleted', id: Number(req.params.id), actorId: req.user?.id || null },
      { isPrivate: Boolean(task.is_private), tasks: [task] }
    );
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
