// The centre today, on one report: devices, urgent work, team, parts and tasks.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtHours, joinWords, label, plural, ymd } = require('../format');
const { addDays, parseDay, resolveDay } = require('../period');
const { kindOf, loadDevices, loadEntries, summarizeTesting } = require('../shared/testing-data');
const work = require('../shared/maintenance-data');
const { loadPlanned } = require('../shared/planned-data');
const { loadRoster } = require('../shared/roster-data');
const { loadStock } = require('../shared/stock-data');
const tasksData = require('../shared/task-data');
const filters = require('../shared/filters');
const s = require('../shared/sections');
const { isAvailable, stateOf } = require('./test-devices');

const LATE_DAYS = 30;

module.exports = {
  id: 'centre-status',
  title: 'Centre Status Report',
  description: 'The situation today: devices, urgent work, team on shift, missing parts and late tasks.',
  group: 'Overview',
  sections: ['dashboard'],
  filters: () => [filters.deviceKind()],

  async build(ctx) {
    const { todayYmd: today, now } = ctx;
    const kind = kindOf(ctx.filters.station_kind);
    const see = { devices: ctx.can('simulators') || ctx.can('operations'), work: ctx.can('maintenance'), team: ctx.can('shifts'), stock: ctx.can('warehouse'), tasks: ctx.can('tasks') };
    const since = ymd(addDays(parseDay(today), -LATE_DAYS));
    const nextWeek = ymd(addDays(parseDay(today), 7));
    const devices = await loadDevices(kind);
    const ids = devices.map((d) => Number(d.id));

    const [entries, records, planned, roster, stock, tasks] = await Promise.all([
      see.devices ? loadEntries({ fromYmd: today, toYmd: today, kind }) : [],
      see.work ? work.loadRecords({ status: { [Op.in]: work.OPEN }, ...(kind ? { simulator_id: { [Op.in]: ids } } : {}) }) : [],
      see.work ? loadPlanned(since, nextWeek, today) : [],
      see.team ? loadRoster(resolveDay({ date: today }, now)) : [],
      see.stock ? loadStock() : [],
      see.tasks ? tasksData.loadTasks(ctx.user, { status: { [Op.notIn]: tasksData.CLOSED } }, { now }) : []
    ]);

    const testing = summarizeTesting(entries, today).total;
    const deviceRows = !see.devices ? [] : devices.map((d) => {
      const mine = entries.filter((e) => Number(e.simulator_id) === Number(d.id));
      const state = stateOf(d, mine);
      const jobs = records.filter((r) => Number(r.simulator_id) === Number(d.id)).sort(work.byUrgency);
      const using = mine.filter((e) => e.usage_status === 'IN_USE');
      return {
        device: d.bay_code, kind: label('station', d.station_kind), kindCode: d.station_kind, state, available: isAvailable(state),
        hours: mine.reduce((t, e) => t + e.minutes, 0) / 60, programme: [...new Set(using.map((e) => e.test_program || e.mission_name).filter(Boolean))].join(', '),
        reason: jobs[0]?.title || mine.find((e) => e.usage_status === 'NA' && e.notes)?.notes || d.limitations_mel || ''
      };
    });
    const out = deviceRows.filter((r) => !r.available);
    const open = [...records].sort(work.byUrgency);
    const lateWork = open.filter((r) => work.recordRow(r, now).overdue);
    const urgent = open.filter((r) => ['HIGH', 'CRITICAL'].includes(r.priority) || r.severity === 'AOG');
    const onShift = roster.filter((r) => r.kind === 'work');
    const away = roster.filter((r) => ['leave', 'absent'].includes(r.kind));
    const missing = stock.filter((i) => ['out', 'low'].includes(i.level)).sort((a, b) => Number(b.critical) - Number(a.critical) || a.quantity - b.quantity);
    const critical = missing.filter((i) => i.critical);
    const lateTasks = tasks.filter((t) => t.overdue || t.priorityCode === 'CRITICAL').sort(tasksData.byUrgency);
    const overdueTasks = tasks.filter((t) => t.overdue);
    const plannedToday = planned.filter((p) => p.date === today);
    const plannedLate = planned.filter((p) => p.late);
    const coming = planned.filter((p) => p.date > today && !p.done);

    const deviceColumns = [
      { key: 'device', label: 'Device' }, { key: 'kind', label: 'Type' }, { key: 'state', label: 'State' }, { key: 'hours', label: 'Testing (h)', type: 'hours' }, { key: 'programme', label: 'Programme or mission' }
    ];
    const taskColumns = [
      { key: 'title', label: 'Task' }, { key: 'assigned', label: 'Assigned to' }, { key: 'priority', label: 'Priority' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'status', label: 'Status' }
    ];
    const teamColumns = [{ key: 'person', label: 'Person' }, { key: 'department', label: 'Department' }, { key: 'shift', label: 'Shift' }, { key: 'time', label: 'Hours' }, { key: 'status', label: 'Status' }];
    const partColumns = [
      { key: 'sku', label: 'Code' }, { key: 'name', label: 'Part' }, { key: 'critical', label: 'Critical', type: 'boolean' }, { key: 'quantity', label: 'In stock', type: 'number' }, { key: 'threshold', label: 'Order at', type: 'number' }, { key: 'on_order', label: 'On order', type: 'number' }, { key: 'expected', label: 'Expected', type: 'date' }
    ];

    return {
      sections: [
        s.summary([
          see.devices && deviceRows.length ? [doc.bold(`${deviceRows.length - out.length} of ${plural(deviceRows.length, 'test device')}`), ` can be used today, with ${fmtHours(testing.hours)} of testing on the sheets. ${out.length ? `Not usable: ${joinWords(out.map((r) => r.device))}.` : ''}`] : null,
          see.work ? `${plural(open.length, 'work order is', 'work orders are')} open, ${lateWork.length} of them overdue. ${plannedToday.length ? `${plural(plannedToday.length, 'planned activity is', 'planned activities are')} on the programme today, ${plannedToday.filter((p) => p.done).length} already done.` : 'No planned maintenance is on the programme today.'}` : null,
          see.team ? `${plural(new Set(onShift.map((r) => r.person_id)).size, 'person is', 'people are')} on shift${away.length ? ` and ${away.length} away` : ''}.` : null
        ], [
          ...out.map((r) => ({ text: `${r.device} cannot be used: ${r.state.toLowerCase()}`, level: 'High', section: 'devices' })),
          urgent.length && { text: `${plural(urgent.length, 'urgent work order')} open`, level: 'High', section: 'findings' },
          critical.length && { text: `${plural(critical.length, 'critical part is', 'critical parts are')} at or below the order level`, level: 'High', section: 'parts' },
          overdueTasks.length && { text: `${plural(overdueTasks.length, 'task is', 'tasks are')} late`, level: 'Medium', section: 'tasks' },
          plannedLate.length && { text: `${plural(plannedLate.length, 'planned activity', 'planned activities')} of the last ${LATE_DAYS} days not done`, level: 'Medium', section: 'planned' }
        ]),
        s.keyFigures(ctx, [
          see.devices && s.figure('Test devices usable', 'number', deviceRows.length - out.length),
          see.devices && s.figure('Testing hours today', 'hours', testing.hours),
          see.work && s.figure('Open work orders', 'number', open.length),
          see.work && s.figure('Overdue work orders', 'number', lateWork.length),
          see.work && s.figure('Planned maintenance in the next 7 days', 'number', coming.length),
          see.team && s.figure('People on shift today', 'number', new Set(onShift.map((r) => r.person_id)).size),
          see.stock && s.figure('Parts at or below the order level', 'number', missing.length),
          see.tasks && s.figure('Open tasks', 'number', tasks.length)
        ]),
        see.devices ? s.section('devices', 'Test devices today', [
          doc.table(deviceColumns, deviceRows.map((r) => ({ ...r, state: r.available ? r.state : doc.bold(r.state) })), { compact: false, empty: 'There are no test devices.' }),
          out.length ? doc.heading('Devices not available') : null,
          out.length ? doc.table([{ key: 'device', label: 'Device' }, { key: 'state', label: 'State' }, { key: 'reason', label: 'Reason' }], out) : null
        ]) : null,
        see.team ? s.section('team', 'Team today', [
          doc.table(teamColumns, onShift, { compact: false, empty: 'Nobody is on the roster today.' }),
          away.length ? doc.text(`Away: ${joinWords(away.map((r) => `${r.person} (${r.shift.toLowerCase()})`))}.`) : null
        ]) : null,
        see.work ? s.section('planned', 'Planned maintenance', [
          doc.table([{ key: 'system', label: 'System' }, { key: 'task', label: 'Activity today' }, { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'status', label: 'Status' }], plannedToday, { compact: false, empty: 'No planned maintenance is on the programme today.' }),
          plannedLate.length ? doc.text(`In the last ${LATE_DAYS} days ${plural(plannedLate.length, 'activity was', 'activities were')} not done. The Planned Maintenance report lists them.`) : null
        ]) : null,
        see.stock ? s.section('parts', 'Parts to order', [doc.table(partColumns, missing, { limit: 20, moreIn: 'The Warehouse report has the full list.', empty: 'Every part is above its order level.' })]) : null,
        see.tasks ? s.section('tasks', 'Tasks late or critical', [doc.table(taskColumns, lateTasks, { limit: 20, moreIn: 'The Team Tasks report has the full list.', empty: 'No task is late or critical.' })]) : null,
        see.work ? s.findings('Urgent work orders', null, urgent.slice(0, 12).map((r) => work.recordCard(r, now)), 'No urgent work order is open.') : null
      ].filter(Boolean),
      sheets: [
        see.devices && { name: 'Test devices', columns: [...deviceColumns, { key: 'reason', label: 'Notes' }], rows: deviceRows },
        see.work && { name: 'Open work orders', columns: work.SHEET_COLUMNS, rows: open.map((r) => work.recordRow(r, now)) },
        see.team && { name: 'Team today', columns: [...teamColumns, { key: 'notes', label: 'Notes' }], rows: roster },
        see.stock && { name: 'Parts to order', columns: partColumns, rows: missing },
        see.tasks && { name: 'Open tasks', columns: taskColumns, rows: tasks }
      ].filter(Boolean)
    };
  }
};
