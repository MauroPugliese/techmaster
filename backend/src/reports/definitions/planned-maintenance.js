// Planned maintenance: what was done, what is late and what comes next.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtDate, fmtHours, fmtPercent, plural, round1, ymd } = require('../format');
const { PlannedMaintenanceTask, sequelize } = require('../../models');
const { addDays, parseDay } = require('../period');
const { loadPlanned, loadSeries, plannedTotals } = require('../shared/planned-data');
const { timeBuckets } = require('../shared/time-buckets');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const COLUMNS = [
  { key: 'date', label: 'Date', type: 'date' }, { key: 'system', label: 'System' }, { key: 'subsystem', label: 'Part' }, { key: 'task', label: 'Activity' }, { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'status', label: 'Status' }
];

module.exports = {
  id: 'planned-maintenance',
  title: 'Planned Maintenance Report',
  description: 'Recurring maintenance done, late and coming up, by system.',
  group: 'Maintenance',
  sections: ['maintenance'],
  period: 'month',
  filters: async () => {
    const systems = await PlannedMaintenanceTask.findAll({ attributes: [[sequelize.fn('DISTINCT', sequelize.col('system')), 'system']], order: [['system', 'ASC']], raw: true });
    return [
      filters.select('system', 'System', systems.map((r) => ({ value: r.system, label: r.system }))),
      filters.select('status', 'Status', [{ value: 'DONE', label: 'Done' }, { value: 'LATE', label: 'Late' }, { value: 'TODO', label: 'Not done' }]),
      filters.select('repeat_task_type', 'Repeats', [{ value: 'DAY', label: 'By days' }, { value: 'WEEK', label: 'By weeks' }, { value: 'MONTH', label: 'By months' }]),
      await filters.devices({ withOther: true }),
      filters.search()
    ];
  },

  async build(ctx) {
    const { filters: f, period, todayYmd } = ctx;
    const where = {};
    if (f.system) where.system = f.system;
    if (f.repeat_task_type) where.repeat_task_type = f.repeat_task_type;
    if (f.simulator_id) where.simulator_id = Number(f.simulator_id);
    if (f.search) where[Op.or] = ['system', 'subsystem', 'task', 'reference'].map((key) => ({ [key]: filters.like(f.search) }));
    const keep = (rows) => rows.filter((r) => !f.status || (f.status === 'DONE' ? r.done : f.status === 'LATE' ? r.late : !r.done));
    const series = await loadSeries(where);
    const firstSeries = series.map((r) => r.first).filter(Boolean).sort()[0];
    // "All time" goes from the first activity to one month from now, because a series can have no end.
    const from = period.fromYmd || firstSeries || todayYmd;
    const to = period.toYmd || ymd(addDays(parseDay(todayYmd), 30));
    const nextWeek = ymd(addDays(parseDay(todayYmd), 7));
    const [current, previous, coming] = await Promise.all([
      loadPlanned(from, to, todayYmd, where),
      period.previous ? loadPlanned(period.previous.fromYmd, period.previous.toYmd, todayYmd, where) : [],
      loadPlanned(todayYmd, nextWeek, todayYmd, where)
    ]);
    const rows = keep(current);
    const before = keep(previous);
    const totals = plannedTotals(rows, todayYmd);
    const then = before.length ? plannedTotals(before, todayYmd) : null;
    const late = rows.filter((r) => r.late);
    const next = coming.filter((r) => !r.done);
    const systems = [...new Set(rows.map((r) => r.system))].sort().map((name) => {
      const t = plannedTotals(rows.filter((r) => r.system === name), todayYmd);
      return { name, ...t };
    });
    const worst = [...systems].filter((r) => r.late > 0).sort((a, b) => b.late - a.late)[0];
    // The same activity missed on several days is one line.
    const lateSeries = [...new Set(late.map((r) => r.series))].map((id) => {
      const list = late.filter((r) => r.series === id);
      return { task: list[0].task, system: list[0].system, subsystem: list[0].subsystem, repeats: list[0].repeats, count: list.length, first: list[0].date, last: list[list.length - 1].date };
    }).sort((a, b) => b.count - a.count || a.first.localeCompare(b.first));
    // Daily activities would fill pages with the same line, so each one is listed once with its days.
    const nextSeries = [...new Set(next.map((r) => r.series))].map((id) => {
      const list = next.filter((r) => r.series === id);
      const days = list.map((r) => fmtDate(r.date).replace(/ \d{4}$/, ''));
      return { system: list[0].system, task: list[0].task, days: days.length > 4 ? `${days[0]} to ${days[days.length - 1]} (${days.length} times)` : days.join(', '), hours: round1(list.reduce((t, r) => t + r.minutes, 0) / 60) };
    });
    const buckets = timeBuckets(from, to);

    return {
      sections: [
        s.summary([
          rows.length
            ? [doc.bold(`${totals.done} of ${plural(totals.total, 'activity', 'activities')}`), ` in the period ${totals.done === 1 ? 'is' : 'are'} done. ${totals.rate === null ? '' : `Of those due by today, ${fmtPercent(totals.rate)} were done. `}${totals.late ? `${plural(totals.late, 'is', 'are')} late.` : 'None is late.'}`]
            : 'No planned maintenance matches the chosen period and filters.',
          worst ? `Most late activities concern ${worst.name} (${worst.late}).` : null
        ], [
          totals.late && { text: `${plural(totals.late, 'activity is', 'activities are')} late`, level: totals.late > 5 ? 'High' : 'Medium', section: 'late' },
          next.length && { text: `${plural(next.length, 'activity', 'activities')} to do in the next 7 days, about ${fmtHours(next.reduce((t, r) => t + r.minutes, 0) / 60)} of work`, level: 'Low', section: 'next' }
        ]),
        s.scope(ctx, {
          covers: `This report covers ${plural(series.length, 'recurring activity', 'recurring activities')}, which gave ${plural(rows.length, 'planned job')} in the period.`,
          rules: ['An activity is late when its day has passed and nobody marked it as done. Optional activities are never late.', 'The share done counts only the activities due by today.'],
          compared: Boolean(then)
        }),
        s.keyFigures(ctx, [
          s.figure('Planned activities', 'number', totals.total, then?.total), s.figure('Done', 'number', totals.done, then?.done), s.figure('Late', 'number', totals.late, then?.late), s.figure('Still to come', 'number', totals.todo),
          totals.rate !== null && s.figure('Done of those due', 'percent', totals.rate, then?.rate ?? undefined), s.figure('Hours planned', 'hours', totals.hours, then?.hours)
        ], rows.length && buckets.buckets.length > 1 ? [doc.chart(`Activities per ${buckets.unit}`, buckets.labels, [
          { name: 'Done', values: buckets.sum(rows.filter((r) => r.done), (r) => r.date) },
          { name: 'Late', values: buckets.sum(late, (r) => r.date) },
          { name: 'To do', values: buckets.sum(rows.filter((r) => !r.done && !r.late), (r) => r.date) }
        ], { stacked: true })] : []),
        s.section('systems', 'Activities by system', [
          doc.table([
            { key: 'name', label: 'System' }, { key: 'total', label: 'Planned', type: 'number' }, { key: 'done', label: 'Done', type: 'number' }, { key: 'late', label: 'Late', type: 'number' }, { key: 'todo', label: 'To come', type: 'number' },
            { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'rate', label: 'Done of those due', type: 'percent' }
          ], systems, { compact: false, empty: 'No activities.', totals: { name: 'Total', total: totals.total, done: totals.done, late: totals.late, todo: totals.todo, hours: totals.hours, rate: totals.rate ?? undefined } })
        ]),
        s.section('late', 'Late activities', [
          doc.table([
            { key: 'system', label: 'System' }, { key: 'task', label: 'Activity' }, { key: 'repeats', label: 'Repeats' }, { key: 'count', label: 'Times', type: 'number' }, { key: 'first', label: 'Late since', type: 'date' }
          ], lateSeries, { limit: 40, empty: 'No activity is late.' })
        ]),
        s.section('next', 'Next 7 days', [
          doc.table([{ key: 'system', label: 'System' }, { key: 'task', label: 'Activity' }, { key: 'days', label: 'Days' }, { key: 'hours', label: 'Hours in total', type: 'hours' }], nextSeries, { limit: 50, empty: 'Nothing is planned for the next 7 days.' })
        ]),
        s.appendix('Recurring activities', [
          { key: 'system', label: 'System' }, { key: 'subsystem', label: 'Part' }, { key: 'task', label: 'Activity' }, { key: 'repeats', label: 'Repeats' }, { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'until', label: 'Until', type: 'date' }, { key: 'reference', label: 'Reference' }
        ], series, { empty: 'No recurring activities.' })
      ],
      sheets: [
        { name: 'Planned activities', columns: [
          ...COLUMNS, { key: 'time', label: 'Start' }, { key: 'repeats', label: 'Repeats' }, { key: 'optional', label: 'Optional', type: 'boolean' }, { key: 'reference', label: 'Reference' }, { key: 'report', label: 'Report' }
        ], rows },
        { name: 'Recurring activities', columns: [
          { key: 'system', label: 'System' }, { key: 'subsystem', label: 'Part' }, { key: 'task', label: 'Activity' }, { key: 'device', label: 'Device' }, { key: 'repeats', label: 'Repeats' }, { key: 'hours', label: 'Hours', type: 'hours' },
          { key: 'first', label: 'First day', type: 'date' }, { key: 'until', label: 'Until', type: 'date' }, { key: 'optional', label: 'Optional', type: 'boolean' }, { key: 'reference', label: 'Reference' }
        ], rows: series }
      ]
    };
  }
};
