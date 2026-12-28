// The roster of the technicians: who works when, hours, overtime, absences and handovers.

const { Op } = require('sequelize');
const doc = require('../document');
const { MONTHS, fmtDate, fmtHours, humanize, personName, plural, ymd } = require('../format');
const { ShiftHandover, ShiftType, User } = require('../../models');
const { eachDay, parseDay } = require('../period');
const { SHEET_COLUMNS, byPerson, loadRoster, rosterTotals } = require('../shared/roster-data');
const { timeBuckets } = require('../shared/time-buckets');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayLabel = (day) => { const d = parseDay(day); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)}`; };

/** Weeks of the roster that fit in a readable document. */
const MAX_WEEKS = 6;

/** One table per week, Monday to Sunday: a row per person and the code of the shift per day. */
const weekTables = (rows, fromYmd, toYmd) => {
  const weeks = [];
  for (const day of eachDay(fromYmd, toYmd)) {
    if (!weeks.length || parseDay(day).getUTCDay() === 1) weeks.push([]);
    weeks[weeks.length - 1].push(day);
  }
  const people = byPerson(rows);
  const cell = (list) => list.map((r) => (r.kind === 'work' && r.custom ? r.time.replace(/ /g, '') : r.code)).join(', ');
  return weeks.length > MAX_WEEKS ? null : weeks.map((days) => ({
    title: `${dayLabel(days[0])} to ${dayLabel(days[days.length - 1])}`,
    table: doc.table(
      [{ key: 'person', label: 'Person' }, ...days.map((day) => ({ key: day, label: dayLabel(day) }))],
      people.map((p) => ({ person: p.person, ...Object.fromEntries(days.map((day) => [day, cell(rows.filter((r) => r.person_id === p.id && r.date === day))])) }))
        .filter((row) => days.some((day) => row[day])),
      { compact: true, empty: 'Nobody is on the roster this week.' }
    )
  }));
};

/** Consecutive days of the same absence become one line. */
const absenceRows = (rows) => {
  const list = [];
  for (const r of rows.filter((x) => ['leave', 'absent'].includes(x.kind)).sort((a, b) => a.person_id - b.person_id || a.date.localeCompare(b.date))) {
    const kind = r.kind === 'absent' ? 'Absent from the shift' : r.shift;
    const last = list[list.length - 1];
    if (last && last.id === r.person_id && last.kind === kind && parseDay(r.date) - parseDay(last.to) === 86400000) { last.to = r.date; last.days += 1; } else list.push({ id: r.person_id, person: r.person, kind, from: r.date, to: r.date, days: 1, notes: r.notes });
  }
  return list.sort((a, b) => a.from.localeCompare(b.from) || a.person.localeCompare(b.person));
};

const shiftName = (code) => humanize(code) || 'Shift';

module.exports = {
  id: 'roster',
  title: 'Team Roster Report',
  description: 'Who works when, hours and overtime by person, absences and shift handovers.',
  group: 'Resources',
  sections: ['shifts'],
  period: 'week',
  filters: async () => [
    await filters.departments(),
    await filters.people('user_id', 'Person'),
    filters.select('shift_type_id', 'Shift', (await ShiftType.findAll({ order: [['id', 'ASC']] })).map((t) => ({ value: String(t.id), label: t.name }))),
    filters.codes('entry_kind', 'Kind', 'rosterKind'),
    filters.codes('status', 'Status', 'rosterStatus'),
    filters.search()
  ],

  async build(ctx) {
    const { filters: f, period } = ctx;
    const where = {};
    if (f.user_id) where.user_id = Number(f.user_id);
    if (f.shift_type_id) where.shift_type_id = Number(f.shift_type_id);
    if (f.entry_kind) where.entry_kind = f.entry_kind;
    if (f.status) where.status = f.status;
    const wanted = String(f.search || '').toLowerCase();
    const load = async (range) => (await loadRoster(range, { where, department: f.department }))
      .filter((r) => !wanted || [r.person, r.department, r.shift, r.code, r.status, r.notes].join(' ').toLowerCase().includes(wanted));
    const dates = { ...(period.fromYmd ? { [Op.gte]: period.fromYmd } : {}), ...(period.toYmd ? { [Op.lte]: period.toYmd } : {}) };
    const [rows, before, handovers, types] = await Promise.all([
      load(period),
      period.previous ? load(period.previous) : [],
      Object.keys(f).length ? [] : ShiftHandover.findAll({
        where: period.fromYmd || period.toYmd ? { shift_date: dates } : {},
        include: [{ model: User, as: 'author', attributes: ['first_name', 'last_name'], required: false }, { model: User, as: 'acknowledger', attributes: ['first_name', 'last_name'], required: false }],
        order: [['shift_date', 'DESC'], ['id', 'DESC']], limit: 200
      }),
      ShiftType.findAll({ order: [['id', 'ASC']] })
    ]);
    const now = rosterTotals(rows);
    const then = before.length ? rosterTotals(before) : null;
    const people = byPerson(rows);
    const absences = absenceRows(rows);
    const first = period.fromYmd || rows[0]?.date || ctx.todayYmd;
    const last = period.toYmd || rows[rows.length - 1]?.date || ctx.todayYmd;
    const weeks = weekTables(rows, first, last);
    const mostOvertime = [...people].sort((a, b) => b.overtime - a.overtime)[0];
    const noCheckIn = rows.filter((r) => r.kind === 'work' && r.date < ctx.todayYmd && ['SCHEDULED', 'CONFIRMED'].includes(r.statusCode));
    const unread = handovers.filter((h) => !h.acknowledged_at);

    const buckets = timeBuckets(first, last);
    const working = rows.filter((r) => r.kind === 'work');
    const shiftNames = types.map((t) => t.name).filter((name) => working.some((r) => r.shift === name));
    const handoverRow = (h) => ({
      date: ymd(h.shift_date), change: `${shiftName(h.from_shift_code)} to ${shiftName(h.to_shift_code).toLowerCase()}`, author: personName(h.author), reader: personName(h.acknowledger), read: h.acknowledged_at,
      devices: h.simulators_status_summary || '', faults: h.open_drs_summary || '', pending: h.pending_actions || '', safety: h.safety_loto_notes || ''
    });

    return {
      sections: [
        s.summary([
          rows.length
            ? [doc.bold(`${plural(now.people, 'person works', 'people work')} ${plural(now.shifts, 'shift')}`), ` in this period, for ${fmtHours(now.hours)}${now.overtime ? `, ${fmtHours(now.overtime)} of them overtime` : ''}.`]
            : 'Nobody is on the roster in this period.',
          rows.length ? `${now.leave ? `${plural(now.leave, 'day')} of leave` : 'No leave'} and ${now.absences ? plural(now.absences, 'absence') : 'no absences'} were recorded.` : null
        ], [
          now.absences && { text: `${plural(now.absences, 'shift was', 'shifts were')} missed`, level: 'High', section: 'absences' },
          unread.length && { text: `${plural(unread.length, 'handover has', 'handovers have')} not been read by the next shift`, level: 'Medium', section: 'handovers' },
          noCheckIn.length && { text: `${plural(noCheckIn.length, 'past shift was', 'past shifts were')} never started or closed`, level: 'Medium', section: 'people' },
          mostOvertime?.overtime >= 8 && { text: `${mostOvertime.person} has ${fmtHours(mostOvertime.overtime)} of overtime`, level: 'Medium', section: 'people' }
        ]),
        s.scope(ctx, {
          covers: `This report covers the roster of ${plural(people.length, 'person', 'people')}.`,
          rules: [
            'Hours are those of the shift, or the custom hours when they were changed. A night shift belongs to the day it starts.',
            'Leave, absences and on-call shifts are not counted as hours of work.'
          ],
          compared: Boolean(then)
        }),
        s.keyFigures(ctx, [
          s.figure('People working', 'number', now.people, then?.people),
          s.figure('Shifts', 'number', now.shifts, then?.shifts),
          s.figure('Hours of work', 'hours', now.hours, then?.hours),
          s.figure('Overtime', 'hours', now.overtime, then?.overtime),
          now.onCall > 0 && s.figure('On-call shifts', 'number', now.onCall, then?.onCall),
          s.figure('Days of leave', 'number', now.leave, then?.leave),
          s.figure('Absences', 'number', now.absences, then?.absences)
        ], working.length && buckets.buckets.length > 1 ? [doc.chart(`Shifts per ${buckets.unit}`, buckets.labels, shiftNames.map((name) => ({
          name, values: buckets.sum(working.filter((r) => r.shift === name), (r) => r.date)
        })), { stacked: true })] : []),
        s.section('roster', 'The roster', weeks
          ? weeks.length > 1 ? weeks.flatMap((w) => [doc.heading(w.title), w.table]) : [weeks[0].table]
          : [doc.text(`The period is too long for a table day by day. Choose up to ${MAX_WEEKS} weeks to see it, or use the Excel export.`)]),
        s.section('legend', 'Shift codes', [
          doc.table([{ key: 'code', label: 'Code' }, { key: 'name', label: 'Shift' }, { key: 'time', label: 'Hours' }],
            types.filter((t) => t.category !== 'LEAVE' && rows.some((r) => r.code === t.code)).map((t) => ({ code: t.code, name: t.name, time: `${String(t.start_time).slice(0, 5)} – ${String(t.end_time).slice(0, 5)}` })), { empty: 'No shifts.' })
        ]),
        s.section('people', 'Hours by person', [
          doc.table([
            { key: 'person', label: 'Person' }, { key: 'department', label: 'Department' }, { key: 'shifts', label: 'Shifts', type: 'number' }, { key: 'hours', label: 'Hours', type: 'hours' },
            { key: 'overtime', label: 'Overtime (h)', type: 'hours' }, { key: 'leave', label: 'Leave (days)', type: 'number' }, { key: 'absences', label: 'Absences', type: 'number' }
          ], people, { empty: 'Nobody is on the roster.', totals: { person: 'Total', shifts: now.shifts, hours: now.hours, overtime: now.overtime, leave: now.leave, absences: now.absences } })
        ]),
        s.section('absences', 'Leave and absences', [
          doc.table([
            { key: 'person', label: 'Person' }, { key: 'kind', label: 'Reason' }, { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' }, { key: 'days', label: 'Days', type: 'number' }
          ], absences, { empty: 'There is no leave or absence in this period.' })
        ]),
        Object.keys(f).length ? null : s.section('handovers', 'Shift handovers', [
          doc.cards(handovers.slice(0, 14).map(handoverRow).map((h) => ({
            title: `${fmtDate(h.date)} – ${h.change}`,
            tag: h.read ? 'Read' : 'Not read yet',
            rows: [
              [{ label: 'State of the devices', value: h.devices }],
              [{ label: 'Open faults', value: h.faults }],
              [{ label: 'Still to do', value: h.pending }],
              h.safety ? [{ label: 'Safety and lockout', value: h.safety }] : [],
              [{ label: 'Written by', value: h.author }, { label: 'Read by', value: h.reader }]
            ]
          })), { numbered: false, empty: 'No handover was written in this period.' })
        ])
      ].filter(Boolean),
      sheets: [
        { name: 'Shifts', columns: SHEET_COLUMNS, rows },
        { name: 'Hours by person', columns: [
          { key: 'person', label: 'Person' }, { key: 'department', label: 'Department' }, { key: 'shifts', label: 'Shifts', type: 'number' }, { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'overtime', label: 'Overtime (h)', type: 'hours' },
          { key: 'onCall', label: 'On-call shifts', type: 'number' }, { key: 'leave', label: 'Days of leave', type: 'number' }, { key: 'absences', label: 'Absences', type: 'number' }
        ], rows: people },
        ...(Object.keys(f).length ? [] : [{ name: 'Handovers', columns: [
          { key: 'date', label: 'Date', type: 'date' }, { key: 'change', label: 'Change of shift' }, { key: 'author', label: 'Written by' }, { key: 'reader', label: 'Read by' }, { key: 'read', label: 'Read on', type: 'datetime' },
          { key: 'devices', label: 'State of the devices' }, { key: 'faults', label: 'Open faults' }, { key: 'pending', label: 'Still to do' }, { key: 'safety', label: 'Safety and lockout' }
        ], rows: handovers.map(handoverRow) }])
      ]
    };
  }
};
