// The test sheet of one day, to print or to hand over: what runs where, and who signs.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtDateTime, fmtHours, fmtLongDate, label, personName, plural } = require('../format');
const { SimulatorDailyLog, SimulatorDailyShift, TestPlaceDailyPlan, User } = require('../../models');
const { KINDS, kindOf, loadEntries, summarizeTesting } = require('../shared/testing-data');
const filters = require('../shared/filters');
const s = require('../shared/sections');
const { entryRow, ENTRY_COLUMNS } = require('./test-operations');

const person = ['id', 'first_name', 'last_name'];

const COLUMNS = [
  { key: 'bay_code', label: 'Device' },
  { key: 'usage', label: 'Status' },
  { key: 'time', label: 'Testing time' },
  { key: 'hours', label: 'Hours', type: 'hours' },
  { key: 'program', label: 'Programme or mission' },
  { key: 'people', label: 'Test leader and crew' },
  { key: 'notes', label: 'Notes' }
];

module.exports = {
  id: 'daily-sheet',
  title: 'Daily Test Sheet',
  description: 'One day of testing: devices, shifts, programmes, people and signatures.',
  group: 'Testing',
  sections: ['simulators', 'operations'],
  period: 'day',
  cover: false,
  filters: () => [filters.deviceKind()],

  async build(ctx) {
    const date = ctx.period.fromYmd;
    const kind = kindOf(ctx.filters.station_kind);
    const [logs, entries, plan] = await Promise.all([
      SimulatorDailyLog.findAll({
        where: { log_date: date, station_kind: kind || { [Op.in]: KINDS } },
        include: [{
          model: SimulatorDailyShift, as: 'shifts', required: false,
          include: [{ model: User, as: 'lead', attributes: person, required: false }, { model: User, as: 'signer', attributes: person, required: false }]
        }]
      }),
      loadEntries({ fromYmd: date, toYmd: date, kind }),
      kind && kind !== 'TEST_PLACE' ? null : TestPlaceDailyPlan.findOne({ where: { plan_date: date } })
    ]);
    logs.sort((a, b) => KINDS.indexOf(a.station_kind) - KINDS.indexOf(b.station_kind));
    const { total } = summarizeTesting(entries, ctx.todayYmd);
    const rows = entries.map((e) => ({ ...entryRow(e), people: [e.test_leader_name, entryRow(e).crew].filter(Boolean).join(', '), hours: e.minutes > 0 ? entryRow(e).hours : null }));
    const down = rows.filter((r) => r.usage_status === 'NA');
    const subjects = plan
      ? [['Full test', plan.full_test_subjects], ['JTAC', plan.jtac_subjects], ['FFD', plan.ffd_subjects], ['RPA', plan.rpa_subjects], ['WSOP', plan.wsop_subjects]].filter(([, n]) => n > 0)
      : [];

    const kindSections = logs.map((log) => {
      const shifts = [...log.shifts].sort((a, b) => a.shift_number - b.shift_number);
      return s.section(log.station_kind.toLowerCase(), label('stations', log.station_kind), [
        doc.facts([
          ['Systems ready at', log.system_readiness_time], ['Post testing at', log.post_testing_time],
          ['Log out at', log.logout_time], ['Notes of the day', log.general_notes]
        ]),
        ...shifts.flatMap((shift) => {
          const shiftRows = rows.filter((r) => Number(r.shift_id) === Number(shift.id));
          const details = [`Pre-flight test at ${shift.pre_flight_test_time || '–'}`, shift.lead ? `shift lead ${personName(shift.lead)}` : 'no shift lead'];
          return [
            doc.heading(shift.shift_name || `Shift ${shift.shift_number}`),
            doc.text(`${details.join(', ')}.`),
            doc.table(COLUMNS, shiftRows, { empty: 'No device on this shift.', compact: true })
          ];
        })
      ]);
    });

    const signRows = logs.flatMap((log) => [...log.shifts].sort((a, b) => a.shift_number - b.shift_number).map((shift) => [
      { value: `${label('stations', log.station_kind)}, ${shift.shift_name}` },
      ...(shift.signed_off_at
        ? [{ label: 'Signed off by', value: personName(shift.signer, 'Unknown user') }, { label: 'On', value: fmtDateTime(shift.signed_off_at) }]
        : [{ label: 'Name', blank: true }, { label: 'Signature', blank: true }])
    ]));

    return {
      subtitle: fmtLongDate(date),
      sections: [
        s.section('day', 'The day at a glance', [
          doc.text(rows.length
            ? [doc.bold(fmtHours(total.hours)), ` of testing in ${plural(total.sessions, 'session')}. ${down.length ? `${plural(down.length, 'device shift is', 'device shifts are')} marked as not available.` : 'Every device is available.'}`]
            : 'There is no test sheet for this day.'),
          plan ? doc.text(`${label('dayStatus', plan.day_status)}${subjects.length ? `, planned subjects: ${subjects.map(([name, n]) => `${name} ${n}`).join(', ')}` : ''}.${plan.notes ? ` ${plan.notes}` : ''}`) : null
        ]),
        ...kindSections,
        ...(signRows.length ? [s.section('signoff', 'Sign-off', [doc.cards([{ title: 'Shifts of the day', rows: signRows }], { numbered: false })])] : [])
      ],
      sheets: [{ name: 'Test sheet', columns: ENTRY_COLUMNS, rows }]
    };
  }
};
