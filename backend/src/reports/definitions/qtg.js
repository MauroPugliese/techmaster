// Qualification tests (QTG): what passed, what did not, and what is due.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtDate, fmtPercent, label, personName, plural, share, ymd } = require('../format');
const { Simulator, SimulatorQtgRecord, User } = require('../../models');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const QTG_COLUMNS = [
  { key: 'device', label: 'Device' },
  { key: 'code', label: 'Test' },
  { key: 'title', label: 'Title' },
  { key: 'category', label: 'Category' },
  { key: 'quarter', label: 'Quarter' },
  { key: 'due', label: 'Due', type: 'date' },
  { key: 'status', label: 'Result' }
];

const qtgRow = (q, device = q.simulator) => ({
  device: device?.bay_code || '', code: q.test_code, title: q.title, category: label('qtgCategory', q.category), quarter: `${q.quarter} ${q.year}`,
  due: q.due_date, status: label('qtgStatus', q.status), raw: q.status, mode: label('qtgMode', q.mode), executed: q.executed_at, by: personName(q.executor),
  delta: q.measured_delta || '', notes: q.notes || ''
});

module.exports = {
  id: 'qtg',
  title: 'Qualification Tests Report',
  description: 'Results of the qualification tests (QTG), tests out of tolerance and tests due.',
  group: 'Testing',
  sections: ['simulators'],
  filters: async () => {
    const years = await SimulatorQtgRecord.findAll({ attributes: ['year'], group: ['year'], order: [['year', 'DESC']], raw: true });
    return [
      filters.select('year', 'Year', years.map((y) => ({ value: String(y.year), label: String(y.year) }))),
      await filters.devices({ withOther: true }),
      filters.codes('status', 'Result', 'qtgStatus'),
      filters.select('quarter', 'Quarter', ['Q1', 'Q2', 'Q3', 'Q4'].map((q) => ({ value: q, label: q }))),
      filters.extra(filters.search())
    ];
  },

  async build(ctx) {
    const where = {};
    if (ctx.filters.year) where.year = Number(ctx.filters.year);
    if (ctx.filters.simulator_id) where.simulator_id = Number(ctx.filters.simulator_id);
    if (ctx.filters.status) where.status = ctx.filters.status;
    if (ctx.filters.quarter) where.quarter = ctx.filters.quarter;
    if (ctx.filters.search) where[Op.or] = ['test_code', 'title', 'category', 'measured_delta'].map((key) => ({ [key]: filters.like(ctx.filters.search) }));
    const records = await SimulatorQtgRecord.findAll({
      where,
      include: [
        { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code', 'name'] },
        { model: User, as: 'executor', attributes: ['first_name', 'last_name'], required: false }
      ],
      order: [['year', 'DESC'], ['quarter', 'DESC'], ['test_code', 'ASC']]
    });
    const rows = records.map((q) => qtgRow(q));
    const count = (list, ...states) => list.filter((r) => states.includes(r.raw)).length;
    const done = count(rows, 'PASSED', 'TOLERANCE_WARN', 'FAILED');
    const passed = count(rows, 'PASSED', 'TOLERANCE_WARN');
    const late = rows.filter((r) => r.raw === 'PENDING' && r.due && ymd(r.due) < ctx.todayYmd);
    const attention = records.filter((q) => ['FAILED', 'TOLERANCE_WARN'].includes(q.status)).sort((a, b) => (a.status === 'FAILED' ? 0 : 1) - (b.status === 'FAILED' ? 0 : 1));

    const group = (key) => [...new Set(rows.map((r) => r[key]))].filter(Boolean).sort().map((name) => {
      const list = rows.filter((r) => r[key] === name);
      return {
        name, total: list.length, passed: count(list, 'PASSED'), warn: count(list, 'TOLERANCE_WARN'), failed: count(list, 'FAILED'), pending: count(list, 'PENDING'),
        rate: share(count(list, 'PASSED', 'TOLERANCE_WARN'), count(list, 'PASSED', 'TOLERANCE_WARN', 'FAILED'))
      };
    });
    const groupColumns = (name) => [
      { key: 'name', label: name }, { key: 'total', label: 'Tests', type: 'number' }, { key: 'passed', label: 'Passed', type: 'number' },
      { key: 'warn', label: 'Near limit', type: 'number' }, { key: 'failed', label: 'Failed', type: 'number' }, { key: 'pending', label: 'Pending', type: 'number' }, { key: 'rate', label: 'Pass rate', type: 'percent' }
    ];

    return {
      sections: [
        s.summary([
          rows.length
            ? [doc.bold(`${passed} of ${plural(done, 'completed test')}`), ` ${passed === 1 ? 'is' : 'are'} within tolerance (${fmtPercent(share(passed, done))}). ${plural(count(rows, 'PENDING'), 'test is', 'tests are')} still to do.`]
            : 'There are no qualification tests for the chosen filters.'
        ], [
          count(rows, 'FAILED') && { text: `${plural(count(rows, 'FAILED'), 'test')} failed`, level: 'High', section: 'findings' },
          late.length && { text: `${plural(late.length, 'pending test is', 'pending tests are')} past the due date`, level: 'High', section: 'pending' },
          count(rows, 'TOLERANCE_WARN') && { text: `${plural(count(rows, 'TOLERANCE_WARN'), 'test is', 'tests are')} near the tolerance limit`, level: 'Medium', section: 'findings' }
        ]),
        s.scope(ctx, {
          covers: `This report covers ${plural(rows.length, 'qualification test')} on ${plural(new Set(rows.map((r) => r.device)).size, 'device')}.`,
          rules: ['The pass rate counts completed tests only. A test near the tolerance limit has passed.', 'A test is late when it is still pending after its due date.']
        }),
        s.section('devices', 'Results by device', [doc.table(groupColumns('Device'), group('device'), { compact: false, empty: 'No tests.' })]),
        s.section('categories', 'Results by category', [doc.table(groupColumns('Category'), group('category'), { compact: false, empty: 'No tests.' })]),
        s.section('pending', 'Tests to do', [
          doc.table([
            { key: 'due', label: 'Due', type: 'date' }, { key: 'device', label: 'Device' }, { key: 'code', label: 'Test' }, { key: 'title', label: 'Title' }, { key: 'late', label: 'Late' }
          ], rows.filter((r) => r.raw === 'PENDING').sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9')))
            .map((r) => ({ ...r, late: late.includes(r) ? doc.bold('Yes') : 'No' })), { empty: 'Every test has been done.' })
        ]),
        s.findings('Tests out of tolerance or near the limit', null, attention.map((q) => ({
          title: `${q.simulator?.bay_code || ''} – ${q.test_code} ${q.title}`,
          tag: label('qtgStatus', q.status) === 'Failed' ? 'Result: Failed' : 'Result: Near limit',
          rows: [
            [{ label: 'Measured difference', value: q.measured_delta }, { label: 'Category', value: label('qtgCategory', q.category) }],
            [{ label: 'Notes', value: q.notes }],
            [{ label: 'Done on', value: fmtDate(q.executed_at) }, { label: 'Done by', value: personName(q.executor, 'Unknown') }]
          ]
        })), 'Every completed test is well within tolerance.'),
        s.appendix('All tests', QTG_COLUMNS, rows)
      ],
      sheets: [{ name: 'Qualification tests', columns: [
        ...QTG_COLUMNS, { key: 'mode', label: 'Mode' }, { key: 'executed', label: 'Done on', type: 'datetime' }, { key: 'by', label: 'Done by' }, { key: 'delta', label: 'Measured difference' }, { key: 'notes', label: 'Notes' }
      ], rows }]
    };
  },
  QTG_COLUMNS,
  qtgRow
};
