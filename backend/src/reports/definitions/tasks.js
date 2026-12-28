// Tasks of the team: what is late, who has what to do, and what was finished.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtDate, fmtHours, plural, round1, share, ymd } = require('../format');
const { addDays, parseDay } = require('../period');
const { CLOSED, byUrgency, loadTasks, periodWhere } = require('../shared/task-data');
const { timeBuckets } = require('../shared/time-buckets');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const totalsOf = (rows, period) => {
  const within = (value) => { const d = ymd(value); return Boolean(d) && (!period.fromYmd || d >= period.fromYmd) && (!period.toYmd || d <= period.toYmd); };
  const done = rows.filter((r) => r.statusCode === 'DONE' && within(r.completed || r.due));
  const timed = done.filter((r) => r.on_time !== null);
  return {
    due: rows.filter((r) => within(r.due)).length, done: done.length, onTime: share(timed.filter((r) => r.on_time).length, timed.length),
    estimated: round1(done.reduce((t, r) => t + r.estimated, 0)), actual: round1(done.reduce((t, r) => t + r.actual, 0)), doneRows: done
  };
};

const REGISTER = [
  { key: 'due', label: 'Due', type: 'date' }, { key: 'title', label: 'Task' }, { key: 'assigned', label: 'Assigned to' }, { key: 'device', label: 'Device' },
  { key: 'priority', label: 'Priority' }, { key: 'status', label: 'Status' }
];

module.exports = {
  id: 'tasks',
  title: 'Team Tasks Report',
  description: 'Late and open tasks, work of each person and tasks completed on time.',
  group: 'Resources',
  sections: ['tasks'],
  period: 'month',
  filters: async () => [
    filters.select('status', 'Status', [{ value: 'OPEN', label: 'Open' }, { value: 'OVERDUE', label: 'Overdue' }, ...filters.codes('', '', 'taskStatus').options.filter((o) => o.value !== 'OVERDUE')]),
    filters.codes('priority', 'Priority', 'priority'),
    filters.codes('interval_type', 'Repeats', 'taskInterval'),
    await filters.people('assigned_to', 'Assigned to', [{ value: 'unassigned', label: 'Nobody' }]),
    await filters.devices({ withOther: true }),
    filters.select('scope', 'Visibility', [{ value: 'team', label: 'Team tasks' }, { value: 'private', label: 'Private tasks' }]),
    { ...filters.select('archived', 'Archived tasks', [{ value: 'all', label: 'Included' }, { value: 'true', label: 'Only these' }]), none: 'Left out' },
    filters.search()
  ],

  async build(ctx) {
    const { filters: f, now, period } = ctx;
    const and = [];
    const overdue = { [Op.or]: [{ status: 'OVERDUE' }, { status: { [Op.notIn]: CLOSED }, due_date: { [Op.lt]: now } }] };
    if (f.status === 'OPEN') and.push({ status: { [Op.notIn]: CLOSED } });
    else if (f.status === 'OVERDUE') and.push(overdue);
    else if (f.status) and.push({ status: f.status });
    if (f.priority) and.push({ priority: f.priority });
    if (f.interval_type) and.push({ interval_type: f.interval_type });
    if (f.assigned_to) and.push({ assigned_to: f.assigned_to === 'unassigned' ? null : Number(f.assigned_to) });
    if (f.simulator_id) and.push({ simulator_id: Number(f.simulator_id) });
    if (f.search) and.push({ [Op.or]: ['title', 'description'].map((key) => ({ [key]: filters.like(f.search) })) });
    const options = { scope: f.scope || 'all', archived: f.archived, now };
    const [rows, before] = await Promise.all([
      loadTasks(ctx.user, { [Op.and]: [...and, periodWhere(period)] }, options),
      period.previous ? loadTasks(ctx.user, { [Op.and]: [...and, periodWhere(period.previous)] }, options) : []
    ]);
    const totals = totalsOf(rows, period);
    const then = before.length ? totalsOf(before, period.previous) : null;
    const open = rows.filter((r) => r.open).sort(byUrgency);
    const late = open.filter((r) => r.overdue);
    const nobody = open.filter((r) => !r.assigned_to);
    const urgent = open.filter((r) => r.overdue || r.priorityCode === 'CRITICAL');
    const soonEnd = ymd(addDays(parseDay(ctx.todayYmd), 14));
    const soon = open.filter((r) => !r.overdue && r.due && ymd(r.due) <= soonEnd).sort((a, b) => ymd(a.due).localeCompare(ymd(b.due)));

    const people = [...new Set(rows.map((r) => r.assigned))].map((name) => {
      const list = rows.filter((r) => r.assigned === name);
      const mine = list.filter((r) => r.open);
      return {
        name, open: mine.length, late: mine.filter((r) => r.overdue).length, urgent: mine.filter((r) => ['HIGH', 'CRITICAL'].includes(r.priorityCode)).length,
        done: totals.doneRows.filter((r) => r.assigned === name).length, remaining: round1(mine.reduce((t, r) => t + Math.max(0, r.estimated - r.actual), 0))
      };
    }).sort((a, b) => b.late - a.late || b.open - a.open || a.name.localeCompare(b.name));
    const busiest = [...people].filter((p) => p.name !== 'Nobody').sort((a, b) => b.remaining - a.remaining)[0];

    const first = [...rows].map((r) => ymd(r.due)).filter(Boolean).sort()[0];
    const lastDue = [...rows].map((r) => ymd(r.due)).filter(Boolean).sort().pop();
    const buckets = timeBuckets(period.fromYmd || first || ctx.todayYmd, period.toYmd || lastDue || ctx.todayYmd);

    return {
      sections: [
        s.summary([
          rows.length
            ? [doc.bold(plural(open.length, 'open task')), `, ${late.length} of them late. In the period ${plural(totals.done, 'task was', 'tasks were')} completed.`]
            : 'There are no tasks for the chosen period and filters.',
          busiest?.remaining > 0 ? `${busiest.name} has the most work left, about ${fmtHours(busiest.remaining)}.` : null
        ], [
          late.length && { text: `${plural(late.length, 'task is', 'tasks are')} late`, level: 'High', section: 'findings' },
          open.some((r) => r.priorityCode === 'CRITICAL') && { text: `${plural(open.filter((r) => r.priorityCode === 'CRITICAL').length, 'critical task')} still open`, level: 'High', section: 'findings' },
          nobody.length && { text: `${plural(nobody.length, 'open task is', 'open tasks are')} assigned to nobody`, level: 'Medium', section: 'people' }
        ]),
        s.scope(ctx, {
          covers: `This report covers ${plural(rows.length, 'task')}: those due or completed in the period, and all those still open.`,
          rules: [
            'A task is late when it is open after its due date. It is on time when it was completed by the day it was due.',
            'The report includes only the tasks that the person who prepared it can see.'
          ],
          compared: Boolean(then)
        }),
        s.keyFigures(ctx, [
          s.figure('Tasks due in the period', 'number', totals.due, then?.due),
          s.figure('Tasks completed', 'number', totals.done, then?.done),
          totals.onTime !== null && s.figure('Completed on time', 'percent', totals.onTime, then?.onTime ?? undefined),
          s.figure('Open tasks', 'number', open.length),
          s.figure('Late tasks', 'number', late.length),
          s.figure('Hours estimated for completed tasks', 'hours', totals.estimated, then?.estimated),
          s.figure('Hours spent on completed tasks', 'hours', totals.actual, then?.actual)
        ], rows.length && buckets.buckets.length > 1 ? [doc.chart(`Tasks due per ${buckets.unit}`, buckets.labels, [
          { name: 'Completed', values: buckets.sum(rows.filter((r) => r.statusCode === 'DONE'), (r) => ymd(r.due)) },
          { name: 'Open', values: buckets.sum(open, (r) => ymd(r.due)) }
        ], { stacked: true })] : []),
        s.section('people', 'Work by person', [
          doc.table([
            { key: 'name', label: 'Assigned to' }, { key: 'open', label: 'Open', type: 'number' }, { key: 'late', label: 'Late', type: 'number' }, { key: 'urgent', label: 'High or critical', type: 'number' },
            { key: 'remaining', label: 'Work left (h)', type: 'hours' }, { key: 'done', label: 'Completed', type: 'number' }
          ], people, { compact: false, empty: 'No tasks.', totals: { name: 'Total', open: open.length, late: late.length, urgent: people.reduce((t, p) => t + p.urgent, 0), remaining: round1(people.reduce((t, p) => t + p.remaining, 0)), done: totals.done } })
        ]),
        s.section('soon', 'Due in the next 14 days', [
          doc.table([
            { key: 'due', label: 'Due', type: 'date' }, { key: 'title', label: 'Task' }, { key: 'assigned', label: 'Assigned to' }, { key: 'priority', label: 'Priority' }, { key: 'status', label: 'Status' }
          ], soon, { limit: 40, empty: 'No task is due in the next 14 days.' })
        ]),
        s.findings('Detailed findings', urgent.length ? 'Tasks that are late or critical.' : null, urgent.slice(0, 20).map((r) => ({
          title: r.title,
          tag: `Priority: ${r.priority}`,
          rows: [
            [{ label: 'Description', value: r.description || 'No description.' }],
            [{ parts: [{ label: 'Assigned to', value: r.assigned }, { label: 'Device', value: r.device || 'None' }] },
              { parts: [{ label: 'Due', value: fmtDate(r.due) }, { label: 'Status', value: r.overdue && r.raw_status !== 'Overdue' ? `${r.raw_status}, late` : r.overdue ? 'Late' : r.raw_status }] }]
          ]
        })), 'No task is late or critical.'),
        s.appendix('Tasks', REGISTER, rows, { empty: 'No tasks.' })
      ],
      sheets: [{ name: 'Tasks', columns: [
        { key: 'title', label: 'Task' }, { key: 'raw_status', label: 'Status' }, { key: 'overdue', label: 'Late', type: 'boolean' }, { key: 'priority', label: 'Priority' }, { key: 'assigned', label: 'Assigned to' }, { key: 'created_by', label: 'Created by' },
        { key: 'device', label: 'Device' }, { key: 'due', label: 'Due', type: 'datetime' }, { key: 'completed', label: 'Completed', type: 'datetime' }, { key: 'repeats', label: 'Repeats' },
        { key: 'estimated', label: 'Estimated (h)', type: 'hours' }, { key: 'actual', label: 'Spent (h)', type: 'hours' }, { key: 'private', label: 'Private', type: 'boolean' }, { key: 'tags', label: 'Tags' }, { key: 'description', label: 'Description' }
      ], rows }]
    };
  }
};
