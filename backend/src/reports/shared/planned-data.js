// =============================================================================
// reports/shared/planned-data.js — Planned maintenance: each activity on each of its days
// =============================================================================

const { PlannedMaintenanceTask, Simulator } = require('../../models');
const { expandOccurrencesInRange } = require('../../services/planned-recurrence.service');
const { plural, round1, share, ymd } = require('../format');

/** Longest range that is expanded day by day. */
const MAX_DAYS = 400;

const minutesOf = (o) => Math.max(0, Math.round((new Date(o.operationDateEnd) - new Date(o.operationDateStart)) / 60000)) || 0;
const timeOf = (iso) => { const t = String(iso || '').slice(11, 16); return t === '00:00' ? '' : t; };

const everyText = (type, number) => {
  const unit = { DAY: 'day', WEEK: 'week', MONTH: 'month' }[type] || 'week';
  const n = Math.max(1, Number(number) || 1);
  return n === 1 ? `Every ${unit}` : `Every ${plural(n, unit)}`;
};

const loadPlanned = async (fromYmd, toYmd, todayYmd, where = {}) => {
  const occurrences = await expandOccurrencesInRange(fromYmd, toYmd, MAX_DAYS, where);
  return occurrences.map((o) => {
    const done = o.status === 'DONE';
    const date = o.occurrenceDate;
    return {
      series: Number(o.masterId), date, system: o.system || '', subsystem: o.subsystem || '', task: o.task || '', reference: o.reference || '', time: timeOf(o.operationDateStart),
      hours: round1(minutesOf(o) / 60), minutes: minutesOf(o), done, optional: o.optional, late: !done && !o.optional && date < todayYmd,
      status: done ? 'Done' : date < todayYmd ? (o.optional ? 'Not done' : 'Late') : 'To do', repeats: everyText(o.repeatTaskType, o.repeatTaskNumber), report: o.reportTemplate || ''
    };
  });
};

const plannedTotals = (rows, todayYmd) => {
  const due = rows.filter((r) => r.date <= todayYmd && !r.optional);
  const done = rows.filter((r) => r.done).length;
  return {
    total: rows.length, done, late: rows.filter((r) => r.late).length, todo: rows.filter((r) => r.status === 'To do').length,
    hours: round1(rows.reduce((t, r) => t + r.minutes, 0) / 60), rate: share(due.filter((r) => r.done).length, due.length)
  };
};

/** The recurring activities themselves. */
const loadSeries = async (where = {}) => {
  const series = await PlannedMaintenanceTask.findAll({
    where, include: [{ model: Simulator, as: 'simulator', attributes: ['id', 'bay_code'], required: false }], order: [['system', 'ASC'], ['subsystem', 'ASC'], ['id', 'ASC']]
  });
  return series.map((t) => ({
    id: Number(t.id), system: t.system, subsystem: t.subsystem || '', task: t.task, reference: t.reference || '', device: t.simulator?.bay_code || '',
    repeats: everyText(t.repeat_task_type, t.repeat_task_number), first: ymd(t.operation_date_start), until: ymd(t.recurrence_end_date), optional: Boolean(t.optional),
    hours: round1(minutesOf({ operationDateStart: t.operation_date_start, operationDateEnd: t.operation_date_end }) / 60)
  }));
};

module.exports = { loadPlanned, plannedTotals, loadSeries };
