// =============================================================================
// reports/shared/sections.js — Sections that every report has, always built the same way
// -----------------------------------------------------------------------------
// Order of a report, as in the template: Executive summary, Scope, Key figures, the
// sections of the subject, Detailed findings, Appendix.
// =============================================================================

const doc = require('../document');
const { EMPTY, fmtHours, fmtMoney, fmtNumber, fmtPercent, isBlank, num } = require('../format');

const WRITE = {
  number: (v) => fmtNumber(v),
  hours: fmtHours,
  percent: (v) => fmtPercent(v, 1),
  money: (v) => fmtMoney(v, 0)
};

/** "+12%", "-3.5 points", "No change" or, when it started from zero, the plain difference. */
const changeText = (now, before, type) => {
  const a = num(now);
  const b = num(before);
  if (a === null || b === null) return EMPTY;
  const diff = a - b;
  const sign = diff > 0 ? '+' : '';
  if (Math.abs(diff) < 0.05) return 'No change';
  if (type === 'percent') return `${sign}${fmtNumber(diff, 1)} points`;
  if (b === 0) return `${sign}${WRITE[type](diff)}`;
  const percent = (diff / Math.abs(b)) * 100;
  // "+1,600%" says less than "+16" when the previous figure was small.
  if (Math.abs(percent) >= 200) return `${sign}${WRITE[type](diff)}`;
  return `${sign}${fmtNumber(percent, Math.abs(percent) < 10 ? 1 : 0)}%`;
};

/** One row of the key figures table. */
const figure = (measure, type, now, before) => ({ measure, type, now, before });

const summary = (paragraphs, points = []) => ({
  id: 'summary',
  title: 'Executive summary',
  blocks: [...paragraphs.filter(Boolean).map((p) => doc.text(p)), doc.attention(points)]
});

/**
 * What the report covers and how its figures are calculated, so that a reader who was not
 * there when it was printed can still trust them.
 */
const scope = (ctx, { covers, rules = [], compared = true }) => ({
  id: 'scope',
  title: 'Scope',
  blocks: [
    doc.text(covers),
    doc.facts([
      ['Period', ctx.period ? ctx.period.label : `Situation on ${ctx.printedOn}`],
      ['Prepared on', ctx.printedOn],
      compared && ctx.period?.previous ? ['Compared with', ctx.period.previous.label] : null,
      ['Filters', ctx.filterText || 'None: all records']
    ]),
    ...(rules.length ? [doc.heading('How the figures are calculated'), doc.list(rules)] : [])
  ]
});

const keyFigures = (ctx, figures, extra = []) => {
  const rows = figures.filter(Boolean);
  const compared = Boolean(ctx.period?.previous) && rows.some((r) => r.before !== undefined);
  const columns = [
    { key: 'measure', label: 'Measure' },
    { key: 'now', label: ctx.period ? 'This period' : 'Value', align: 'right' },
    ...(compared ? [{ key: 'before', label: 'Previous period', align: 'right' }, { key: 'change', label: 'Change', align: 'right' }] : [])
  ];
  return {
    id: 'figures',
    title: 'Key figures',
    blocks: [
      doc.table(columns, rows.map((r) => ({
        measure: r.measure,
        now: WRITE[r.type](r.now),
        before: r.before === undefined ? EMPTY : WRITE[r.type](r.before),
        change: r.before === undefined ? EMPTY : changeText(r.now, r.before, r.type)
      })), { compact: false }),
      ...extra
    ]
  };
};

const section = (id, title, blocks, options = {}) => ({ id, title, blocks: blocks.filter(Boolean), ...options });

const findings = (title, intro, items, empty) => section('findings', title, [
  intro ? doc.text(intro) : null,
  doc.cards(items, { empty })
], { newPage: items.length > 2 });

const isEmptyColumn = (column, rows) => rows.every((row) => isBlank(row[column.key]));

/**
 * The full list behind the report. A document shows the first records, Excel has them all.
 * Columns that nobody filled in are left out.
 */
const appendix = (title, columns, rows, { limit = 400, empty } = {}) => section('appendix', `Appendix – ${title}`, [
  doc.table(rows.length ? columns.filter((c) => !isEmptyColumn(c, rows)) : columns, rows, { limit, empty, moreIn: 'The Excel export has the full list.' })
], { newPage: rows.length > 12, appendix: true });

module.exports = { changeText, figure, summary, scope, keyFigures, section, findings, appendix };
