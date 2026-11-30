// =============================================================================
// routes/task.routes.js — Enhanced Task Manager API
// =============================================================================
const router = require('express').Router();
const { Op } = require('sequelize');
const { Task, Simulator, User, TaskComment, Notification, sequelize } = require('../models');
const { authorize } = require('../middleware/auth.middleware');
const { parseDateFilter } = require('../middleware/error.middleware');
const { validateIdParam } = require('../middleware/validation.middleware');
const {
  sanitizeTaskPayload,
  sanitizeBulkAction,
  extractMentionUsernames
} = require('../services/task-payload.service');
const { emitDomainUpdate } = require('../config/socket');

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

// PATCH /api/tasks/bulk — Batch status / priority / assignment / delete
router.patch('/bulk', authorize('admin', 'manager'), async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const { error, data } = sanitizeBulkAction(req.body);
    if (error) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: error });
    }

    const { ids, action, value } = data;

    if (action === 'status') {
      await Task.update(
        { status: value, completed_at: value === 'DONE' ? new Date() : null },
        { where: { id: { [Op.in]: ids } }, transaction }
      );
    } else if (action === 'priority') {
      await Task.update({ priority: value }, { where: { id: { [Op.in]: ids } }, transaction });
    } else if (action === 'assign') {
      await Task.update({ assigned_to: value }, { where: { id: { [Op.in]: ids } }, transaction });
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
    emitDomainUpdate({ domain: 'tasks', action: `bulk-${action}`, ids, actorId: req.user?.id || null });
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
    const { interval_type, status, priority, assigned_to, simulator_id, page = 1, limit = 100 } = req.query;

    const where = { parent_id: null }; // top-level only
    if (simulator_id && Number.isInteger(Number(simulator_id)) && Number(simulator_id) > 0) {
      where.simulator_id = Number(simulator_id);
    }
    if (from || to) {
      const dateCond = {};
      if (from) dateCond[Op.gte] = from;
      if (to)   dateCond[Op.lte] = to;
      where[Op.and] = [
        {
          [Op.or]: [
            { due_date: dateCond },
            { due_date: null, created_at: dateCond }
          ]
        }
      ];
    }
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

    const { count, rows } = await Task.findAndCountAll({
      where,
      include: TASK_INCLUDES,
      distinct: true,
      limit: parsedLimit,
      offset: (parsedPage - 1) * parsedLimit,
      order: [['due_date', 'ASC'], ['created_at', 'DESC']]
    });

    res.json({
      success: true,
      data: {
        items: rows.map(serializeTask),
        total: count
      }
    });
  } catch (err) { next(err); }
});

router.get('/:id', validateIdParam, async (req, res, next) => {
  try {
    const task = await Task.findByPk(req.params.id, { include: TASK_INCLUDES });
    if (!task) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, data: serializeTask(task) });
  } catch (err) { next(err); }
});

router.post('/', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  try {
    const { error, data } = sanitizeTaskPayload(req.body, { isCreate: true });
    if (error) return res.status(400).json({ success: false, message: error });

    const created = await Task.create({ ...data, created_by: req.user.id });
    if (created.assigned_to && Number(created.assigned_to) !== Number(req.user.id)) {
      const notif = await Notification.create({
        user_id: created.assigned_to,
        type: 'TASK_ASSIGNED',
        title: `Task Assigned: ${created.title}`,
        body: `${req.user.first_name} ${req.user.last_name} assigned you task #${created.id}: "${created.title}".`,
        link: `/tasks?id=${created.id}`
      }).catch(() => null);
      const io = req.app.get('io');
      if (io && notif) io.to(`user_${created.assigned_to}`).emit('notification', notif.get({ plain: true }));
    }

    emitDomainUpdate({ domain: 'tasks', action: 'created', id: created.id, actorId: req.user?.id || null });
    const hydrated = await Task.findByPk(created.id, { include: TASK_INCLUDES });
    res.status(201).json({ success: true, data: serializeTask(hydrated || created) });
  } catch (err) { next(err); }
});

router.put('/:id', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const task = await Task.findByPk(req.params.id);
    if (!task) return res.status(404).json({ success: false, message: 'Not found' });

    const roleName = req.user?.role?.name;
    if (roleName === 'tech' && Number(task.created_by) !== Number(req.user.id) && Number(task.assigned_to) !== Number(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Technicians can only update tasks they created or are assigned to' });
    }

    const { error, data } = sanitizeTaskPayload(req.body, {
      isCreate: false,
      taskId: task.id,
      existingStatus: task.status,
      existingCompletedAt: task.completed_at
    });
    if (error) return res.status(400).json({ success: false, message: error });

    const previousAssignee = task.assigned_to;
    await task.update(data);
    if (data.assigned_to && Number(data.assigned_to) !== Number(previousAssignee) && Number(data.assigned_to) !== Number(req.user.id)) {
      const notif = await Notification.create({
        user_id: data.assigned_to,
        type: 'TASK_ASSIGNED',
        title: `Task Assigned: ${task.title}`,
        body: `${req.user.first_name} ${req.user.last_name} assigned you task #${task.id}: "${task.title}".`,
        link: `/tasks?id=${task.id}`
      }).catch(() => null);
      const io = req.app.get('io');
      if (io && notif) io.to(`user_${data.assigned_to}`).emit('notification', notif.get({ plain: true }));
    }

    emitDomainUpdate({ domain: 'tasks', action: 'updated', id: task.id, actorId: req.user?.id || null });
    const hydrated = await Task.findByPk(task.id, { include: TASK_INCLUDES });
    res.json({ success: true, data: serializeTask(hydrated || task) });
  } catch (err) { next(err); }
});

router.delete('/:id', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const task = await Task.findByPk(req.params.id, { transaction });
    if (!task) {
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

    emitDomainUpdate({ domain: 'tasks', action: 'deleted', id: task.id, actorId: req.user?.id || null });
    res.json({ success: true });
  } catch (err) {
    await transaction.rollback().catch(() => {});
    next(err);
  }
});

// ── Comments & @mentions ─────────────────────────────────────────────────────

router.get('/:id/comments', validateIdParam, async (req, res, next) => {
  try {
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
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });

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
        where: { username: { [Op.in]: usernames } }
      });

      const targets = mentionedUsers.filter(u => Number(u.id) !== Number(req.user.id));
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

    emitDomainUpdate({ domain: 'tasks', action: 'comment-added', id: task.id, actorId: req.user?.id || null });
    res.status(201).json({ success: true, data: commentWithAuthor });
  } catch (err) { next(err); }
});

router.delete('/:id/comments/:commentId', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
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
    emitDomainUpdate({ domain: 'tasks', action: 'comment-deleted', id: Number(req.params.id), actorId: req.user?.id || null });
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
