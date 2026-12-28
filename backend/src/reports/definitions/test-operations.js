// Test operations of a period: how much each device was used, for what, and why it was not.

const doc = require('../document');
const { fmtHours, fmtPercent, joinWords, label, plural, round1 } = require('../format');
const { TestPlaceDailyPlan, SimulatorDailyShift, SimulatorDailyLog } = require('../../models');
const { Op } = require('sequelize');
const { KINDS, RULES, kindOf, loadDevices, loadTesting } = require('../shared/testing-data');
const { timeBuckets } = require('../shared/time-buckets');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const UNNAMED = 'Not specified';

const time = (row) => (row.usage_status === 'IN_USE' ? `${row.sim_testing_start} – ${row.sim_testing_end}` : '');
const crew = (row) => [row.instructor_name, row.pilot_name, row.copilot_name].filter(Boolean).join(', ');

const SESSION_COLUMNS = [
  { key: 'log_date', label: 'Date', type: 'date' },
  { key: 'shift', label: 'Shift' },
  { key: 'bay_code', label: 'Device' },
  { key: 'time', label: 'Time' },
  { key: 'hours', label: 'Hours', type: 'hours' },
  { key: 'program', label: 'Programme or mission' },
  { key: 'test_leader_name', label: 'Test leader' }
];

const ENTRY_COLUMNS = [
  { key: 'log_date', label: 'Date', type: 'date' },
  { key: 'kind', label: 'Device type' },
  { key: 'bay_code', label: 'Device' },
  { key: 'shift', label: 'Shift' },
  { key: 'usage', label: 'Status' },
  { key: 'start', label: 'Start' },
  { key: 'end', label: 'End' },
  { key: 'hours', label: 'Testing hours', type: 'hours' },
  { key: 'test_program', label: 'Test programme' },
  { key: 'mission_name', label: 'Mission' },
  { key: 'test_leader_name', label: 'Test leader' },
  { key: 'instructor_name', label: 'Instructor' },
  { key: 'pilot_name', label: 'Pilot' },
  { key: 'copilot_name', label: 'Co-pilot' },
  { key: 'notes', label: 'Notes' }
];

const entryRow = (row) => {
  const used = row.usage_status === 'IN_USE';
  return {
    ...row,
    kind: label('station', row.station_kind),
    shift: row.shift_name || `Shift ${row.shift_number}`,
    usage: label('usage', row.usage_status),
    start: used ? row.sim_testing_start : '',
    end: used ? row.sim_testing_end : '',
    time: time(row),
    hours: used ? round1(row.minutes / 60) : 0,
    program: row.test_program || row.mission_name || '',
    crew: crew(row)
  };
};

/** Programmes by hours. Entries often have the mission instead of the programme. */
const byProgramme = (entries) => {
  const groups = new Map();
  for (const row of entries.filter((e) => e.usage_status === 'IN_USE')) {
    const name = row.test_program || row.mission_name || UNNAMED;
    const group = groups.get(name) || { name, sessions: 0, minutes: 0, devices: new Set() };
    group.sessions += 1;
    group.minutes += row.minutes;
    group.devices.add(row.bay_code);
    groups.set(name, group);
  }
  return [...groups.values()].sort((a, b) => (a.name === UNNAMED) - (b.name === UNNAMED) || b.minutes - a.minutes)
    .map((g) => ({ name: g.name, sessions: g.sessions, hours: round1(g.minutes / 60), devices: [...g.devices].sort().join(', ') }));
};

/** Consecutive days of a device that was not available, in one line. */
const downtimeRows = (days, entries, devices) => {
  const code = new Map(devices.map((d) => [Number(d.id), d.bay_code]));
  const notes = new Map();
  for (const e of entries) {
    if (e.usage_status === 'NA' && e.notes) notes.set(`${e.simulator_id}|${e.log_date}`, e.notes);
  }
  const rows = [];
  for (const day of days.filter((d) => d.status === 'NA').sort((a, b) => a.simulatorId - b.simulatorId || a.date.localeCompare(b.date))) {
    const last = rows[rows.length - 1];
    const note = notes.get(`${day.simulatorId}|${day.date}`) || '';
    if (last && last.simulatorId === day.simulatorId && Date.parse(day.date) - Date.parse(last.to) === 86400000) {
      last.to = day.date;
      last.days += 1;
      if (note && !last.reason) last.reason = note;
    } else rows.push({ simulatorId: day.simulatorId, device: code.get(day.simulatorId) || '', from: day.date, to: day.date, days: 1, reason: note });
  }
  return rows.sort((a, b) => b.days - a.days);
};

const PLAN_TYPES = [
  ['full_test_subjects', 'Full test'], ['jtac_subjects', 'JTAC'], ['ffd_subjects', 'FFD'], ['rpa_subjects', 'RPA'], ['wsop_subjects', 'WSOP']
];

module.exports = {
  id: 'test-operations',
  title: 'Test Operations Report',
  description: 'Testing hours, use of each device, programmes tested and days not available.',
  group: 'Testing',
  sections: ['operations', 'simulators', 'analytics'],
  period: 'month',
  filters: async () => [filters.deviceKind(), await filters.devices()],

  async build(ctx) {
    const { period } = ctx;
    const kind = kindOf(ctx.filters.station_kind);
    const simulatorId = ctx.filters.simulator_id ? Number(ctx.filters.simulator_id) : null;
    const dates = { ...(period.fromYmd ? { [Op.gte]: period.fromYmd } : {}), ...(period.toYmd ? { [Op.lte]: period.toYmd } : {}) };
    const hasDates = Boolean(period.fromYmd || period.toYmd);
    const [allDevices, testing, plans, shifts] = await Promise.all([
      loadDevices(kind),
      loadTesting(period, { kind, simulatorId }),
      // The plan of the test subjects is only for the Test Places.
      kind && kind !== 'TEST_PLACE' ? [] : TestPlaceDailyPlan.findAll({ where: hasDates ? { plan_date: dates } : {}, order: [['plan_date', 'ASC']] }),
      SimulatorDailyShift.findAll({
        include: [{ model: SimulatorDailyLog, as: 'dailyLog', attributes: ['log_date', 'station_kind'], required: true,
          where: { station_kind: kind || { [Op.in]: KINDS }, ...(hasDates ? { log_date: dates } : {}) } }]
      })
    ]);
    const devices = simulatorId ? allDevices.filter((d) => Number(d.id) === simulatorId) : allDevices;
    const { entries, total, previous, byKind, byDevice, days } = testing;
    const rows = entries.map(entryRow);
    const sessions = rows.filter((r) => r.usage_status === 'IN_USE');
    const programmes = byProgramme(entries);
    const down = downtimeRows(days, entries, devices);
    const pastShifts = shifts.filter((sh) => sh.dailyLog.log_date < ctx.todayYmd);
    const unsigned = pastShifts.filter((sh) => !sh.signed_off_at);

    const deviceRows = devices.map((d) => {
      const t = byDevice.get(Number(d.id));
      return {
        device: d.bay_code, name: d.name, kind: label('station', d.station_kind),
        days: t?.daysUsed || 0, sessions: t?.sessions || 0, hours: t?.hours || 0, scheduled: t?.scheduled || 0,
        utilisation: t?.utilisation ?? null, down: t?.daysDown || 0
      };
    });
    const used = deviceRows.filter((r) => r.hours > 0);
    const top = [...used].sort((a, b) => b.hours - a.hours)[0];
    const idle = deviceRows.filter((r) => r.hours === 0);

    const buckets = timeBuckets(period.fromYmd || testing.firstDay || ctx.todayYmd, period.lastDayYmd);
    const kindsShown = KINDS.filter((k) => (kind ? k === kind : devices.some((d) => d.station_kind === k)));
    const series = kindsShown.map((k) => ({
      name: label('stations', k),
      values: buckets.sum(entries.filter((e) => e.station_kind === k), (e) => e.log_date, (e) => e.minutes / 60)
    }));

    const points = [
      down.length && {
        text: `${plural(new Set(down.map((r) => r.device)).size, 'device was', 'devices were')} not available for at least one day`,
        level: down.some((r) => r.days >= 3) ? 'High' : 'Medium', section: 'availability'
      },
      idle.length && { text: `${plural(idle.length, 'device has', 'devices have')} no testing hours in the period`, level: 'Medium', section: 'devices' },
      unsigned.length && { text: `${plural(unsigned.length, 'past shift is', 'past shifts are')} not signed off`, level: 'Low', section: 'signoff' }
    ];

    const planRows = plans.map((p) => ({
      date: p.plan_date, status: label('dayStatus', p.day_status), notes: p.notes || '',
      ...Object.fromEntries(PLAN_TYPES.map(([key]) => [key, p[key] || 0])),
      total: PLAN_TYPES.reduce((sum, [key]) => sum + (p[key] || 0), 0)
    }));
    const withSubjects = planRows.filter((p) => p.total > 0);

    return {
      sections: [
        s.summary([
          total.sessions
            ? ['In this period the test devices worked for ', doc.bold(fmtHours(total.hours)), ` in ${plural(total.sessions, 'session')}, `,
              `with a utilisation of ${fmtPercent(total.utilisation)}. ${top ? `${top.device} was the most used device, with ${fmtHours(top.hours)}.` : ''}`]
            : 'No testing hours were recorded in this period.',
          programmes.length && programmes[0].name !== UNNAMED
            ? `Most hours went to ${joinWords(programmes.filter((p) => p.name !== UNNAMED).slice(0, 3).map((p) => p.name))}.` : null
        ], points),
        s.scope(ctx, {
          covers: `This report covers ${plural(devices.length, 'test device')}: ${joinWords(kindsShown.map((k) => plural(devices.filter((d) => d.station_kind === k).length, label('station', k))))}. The figures come from the daily test sheets.`,
          rules: RULES,
          compared: Boolean(previous)
        }),
        s.keyFigures(ctx, [
          s.figure('Testing hours', 'hours', total.hours, previous?.hours),
          s.figure('Test sessions', 'number', total.sessions, previous?.sessions),
          s.figure('Planned hours', 'hours', total.scheduled, previous?.scheduled),
          s.figure('Utilisation', 'percent', total.utilisation, previous?.utilisation),
          s.figure('Device days not available', 'number', total.daysDown, previous?.daysDown)
        ], [total.sessions ? doc.chart(`Testing hours per ${buckets.unit}`, buckets.labels, series, { stacked: series.length > 1, decimals: 1 }) : null].filter(Boolean)),
        s.section('devices', 'Use of the devices', [
          doc.table([
            { key: 'device', label: 'Device' }, { key: 'kind', label: 'Type' },
            { key: 'days', label: 'Days used', type: 'number' }, { key: 'sessions', label: 'Sessions', type: 'number' },
            { key: 'hours', label: 'Testing (h)', type: 'hours' }, { key: 'scheduled', label: 'Planned (h)', type: 'hours' },
            { key: 'utilisation', label: 'Utilisation', type: 'percent' }
          ], deviceRows, {
            compact: false,
            totals: { device: 'Total', days: total.daysUsed, sessions: total.sessions, hours: total.hours, scheduled: total.scheduled, utilisation: total.utilisation }
          }),
          kindsShown.length > 1 ? doc.heading('By device type') : null,
          kindsShown.length > 1 ? doc.table([
            { key: 'kind', label: 'Device type' }, { key: 'devices', label: 'Devices', type: 'number' }, { key: 'sessions', label: 'Sessions', type: 'number' },
            { key: 'hours', label: 'Testing (h)', type: 'hours' }, { key: 'utilisation', label: 'Utilisation', type: 'percent' }
          ], kindsShown.map((k) => ({
            kind: label('stations', k), devices: devices.filter((d) => d.station_kind === k).length,
            sessions: byKind.get(k).sessions, hours: byKind.get(k).hours, utilisation: byKind.get(k).utilisation
          }))) : null
        ]),
        s.section('programmes', 'Programmes tested', [
          doc.table([
            { key: 'name', label: 'Programme or mission' }, { key: 'sessions', label: 'Sessions', type: 'number' },
            { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'devices', label: 'Devices' }
          ], programmes, { limit: 25, moreIn: 'The Excel export has the full list.', empty: 'No test session in this period.' })
        ]),
        withSubjects.length ? s.section('subjects', 'Planned test subjects', [
          doc.table([
            { key: 'date', label: 'Date', type: 'date' }, ...PLAN_TYPES.map(([key, name]) => ({ key, label: name, type: 'number' })),
            { key: 'total', label: 'Total', type: 'number' }
          ], withSubjects, { totals: { date: 'Total', ...Object.fromEntries([...PLAN_TYPES.map(([k]) => k), 'total'].map((k) => [k, withSubjects.reduce((n, p) => n + p[k], 0)])) } })
        ]) : null,
        s.section('availability', 'Days not available', [
          doc.table([
            { key: 'device', label: 'Device' }, { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' },
            { key: 'days', label: 'Days', type: 'number' }, { key: 'reason', label: 'Reason on the test sheet' }
          ], down, { empty: 'Every device was available on every day with a test sheet.' })
        ]),
        unsigned.length ? s.section('signoff', 'Shift sign-off', [
          doc.text(`${plural(unsigned.length, 'shift')} of ${pastShifts.length} before today ${unsigned.length === 1 ? 'is' : 'are'} not signed off.`),
          doc.table([
            { key: 'date', label: 'Date', type: 'date' }, { key: 'kind', label: 'Device type' }, { key: 'shift', label: 'Shift not signed off' }
          ], unsigned.map((sh) => ({ date: sh.dailyLog.log_date, kind: label('stations', sh.dailyLog.station_kind), shift: sh.shift_name }))
            .sort((a, b) => b.date.localeCompare(a.date)), { limit: 30 })
        ]) : null,
        s.appendix('Test sessions', SESSION_COLUMNS, sessions, { empty: 'No test session in this period.' })
      ].filter(Boolean),
      sheets: [
        { name: 'Shift entries', columns: ENTRY_COLUMNS, rows },
        { name: 'Devices', columns: [
          { key: 'device', label: 'Device' }, { key: 'name', label: 'Name' }, { key: 'kind', label: 'Device type' },
          { key: 'days', label: 'Days used', type: 'number' }, { key: 'sessions', label: 'Sessions', type: 'number' },
          { key: 'hours', label: 'Testing hours', type: 'hours' }, { key: 'scheduled', label: 'Planned hours', type: 'hours' },
          { key: 'utilisation', label: 'Utilisation (%)', type: 'percent' }, { key: 'down', label: 'Days not available', type: 'number' }
        ], rows: deviceRows },
        { name: 'Programmes', columns: [
          { key: 'name', label: 'Programme or mission' }, { key: 'sessions', label: 'Sessions', type: 'number' },
          { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'devices', label: 'Devices' }
        ], rows: programmes },
        ...(planRows.length ? [{ name: 'Daily plan', columns: [
          { key: 'date', label: 'Date', type: 'date' }, { key: 'status', label: 'Day' },
          ...PLAN_TYPES.map(([key, name]) => ({ key, label: name, type: 'number' })), { key: 'total', label: 'Total', type: 'number' }, { key: 'notes', label: 'Notes' }
        ], rows: planRows }] : [])
      ]
    };
  },
  entryRow,
  ENTRY_COLUMNS
};
