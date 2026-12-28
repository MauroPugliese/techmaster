// =============================================================================
// reports/shared/task-data.js — Tasks the reader is allowed to see
// =============================================================================

const { Op } = require('sequelize');
const { Simulator, Task, User } = require('../../models');
const { buildTaskVisibilityWhere } = require('../../services/task-payload.service');
const { instants } = require('../period');
const { label, num, personName, ymd } = require('../format');

const CLOSED = ['DONE', 'CANCELLED'];

/** Due in the period, completed in it, or still open, whenever it is due. */
const periodWhere = (period) => {
  const { from, to } = instants(period);
  if (!from && !to) return {};
  const inPeriod = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  return { [Op.or]: [{ due_date: inPeriod }, { completed_at: inPeriod }, { status: { [Op.notIn]: CLOSED } }] };
};

const taskRow = (task, now) => {
  const open = !CLOSED.includes(task.status);
  const overdue = task.status === 'OVERDUE' || (open && Boolean(task.due_date) && new Date(task.due_date) < now);
  return {
    id: Number(task.id), title: task.title, description: task.description || '', status: overdue ? 'Overdue' : label('taskStatus', task.status), raw_status: label('taskStatus', task.status), statusCode: task.status,
    open, overdue, priority: label('priority', task.priority), priorityCode: task.priority, repeats: label('taskInterval', task.interval_type), assigned: personName(task.assignee, 'Nobody'), assigned_to: task.assigned_to,
    created_by: personName(task.creator), device: task.simulator?.bay_code || '', due: task.due_date, completed: task.completed_at,
    on_time: task.status === 'DONE' && task.due_date && task.completed_at ? ymd(task.completed_at) <= ymd(task.due_date) : null,
    estimated: num(task.estimated_hours) || 0, actual: num(task.actual_hours) || 0, private: Boolean(task.is_private), tags: Array.isArray(task.tags) ? task.tags.join(', ') : ''
  };
};

const loadTasks = async (user, where = {}, { scope = 'all', archived = '', now = new Date() } = {}) => {
  const tasks = await Task.findAll({
    where: { [Op.and]: [buildTaskVisibilityWhere(user, { scope }), where, archived === 'all' ? {} : { is_archived: archived === 'true' }] },
    include: [
      { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code'], required: false },
      { model: User, as: 'assignee', attributes: ['id', 'first_name', 'last_name'], required: false },
      { model: User, as: 'creator', attributes: ['id', 'first_name', 'last_name'], required: false }
    ],
    order: [['due_date', 'ASC'], ['id', 'ASC']],
    limit: 5000
  });
  return tasks.map((t) => taskRow(t, now));
};

const ORDER = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const byUrgency = (a, b) => Number(b.overdue) - Number(a.overdue) || ORDER[a.priorityCode] - ORDER[b.priorityCode] || String(ymd(a.due) || '9').localeCompare(String(ymd(b.due) || '9'));

module.exports = { CLOSED, periodWhere, loadTasks, byUrgency };
