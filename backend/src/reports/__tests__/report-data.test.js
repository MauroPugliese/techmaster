// Period, values and tables: the parts every report depends on.
const test = require('node:test');
const assert = require('node:assert/strict');

const { resolveDay, resolvePeriod } = require('../period');
const { formatValue, fmtMinutes, joinWords, label, plural } = require('../format');
const doc = require('../document');
const { changeText } = require('../shared/sections');
const { readFilters, search, select } = require('../shared/filters');
const { timeBuckets } = require('../shared/time-buckets');
const { chartTicks } = require('../render/chart-scale');
const { markdownSections } = require('../markdown');

const NOW = new Date('2026-12-15T10:00:00Z');

test('a period still running is compared with the same number of days before it', () => {
  const month = resolvePeriod({ period: 'month' }, 'month', NOW);
  assert.deepEqual([month.fromYmd, month.toYmd, month.lastDayYmd], ['2026-12-01', '2026-12-31', '2026-12-15']);
  assert.deepEqual([month.previous.fromYmd, month.previous.toYmd], ['2026-11-01', '2026-11-15']);

  const last = resolvePeriod({ period: 'last-month' }, 'month', NOW);
  assert.deepEqual([last.fromYmd, last.toYmd, last.previous.fromYmd, last.previous.toYmd], ['2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31']);
});

test('weeks start on Monday and custom dates can be given in any order', () => {
  const week = resolvePeriod({ period: 'week' }, 'month', new Date('2026-12-20T23:00:00Z'));
  assert.deepEqual([week.fromYmd, week.toYmd], ['2026-12-14', '2026-12-20']);

  const custom = resolvePeriod({ from: '2026-12-10', to: '2026-12-01' }, 'month', NOW);
  assert.deepEqual([custom.key, custom.fromYmd, custom.toYmd, custom.previous.fromYmd, custom.previous.toYmd], ['custom', '2026-12-01', '2026-12-10', '2026-11-21', '2026-11-30']);
});

test('wrong dates and unknown periods fall back to the default of the report', () => {
  assert.equal(resolvePeriod({ period: 'yesterday' }, '90d', NOW).key, '90d');
  assert.equal(resolvePeriod({ period: 'custom', from: '2026-02-30' }, 'month', NOW).key, 'all');
  assert.equal(resolveDay({ date: '2026-02-30' }, NOW).fromYmd, '2026-12-15');
  assert.equal(resolveDay({ date: '2026-02-28' }, NOW).fromYmd, '2026-02-28');
});

test('values are written for people, not as codes', () => {
  assert.equal(formatValue(1234.5, 'money'), '€1,234.50');
  assert.equal(formatValue('7.25', 'hours'), '7.3');
  assert.equal(formatValue('2026-12-01', 'date'), '1 Dec 2026');
  assert.equal(formatValue(null, 'number'), '–');
  assert.equal(formatValue(0, 'number'), '0');
  assert.equal(label('station', 'PROC_DEVICE'), 'Proc. Device');
  assert.equal(label('station', 'NEW_KIND'), 'New kind');
  assert.equal(fmtMinutes(95), '1 h 35 min');
  assert.equal(plural(1, 'shift'), '1 shift');
  assert.equal(joinWords(['A', 'B', 'C']), 'A, B and C');
});

test('changes are readable when the earlier figure was zero or very small', () => {
  assert.equal(changeText(110, 100, 'number'), '+10%');
  assert.equal(changeText(17, 1, 'number'), '+16');
  assert.equal(changeText(5, 0, 'hours'), '+5.0 h');
  assert.equal(changeText(42, 50, 'percent'), '-8.0 points');
  assert.equal(changeText(3, 3, 'number'), 'No change');
  assert.equal(changeText(3, null, 'number'), '–');
});

test('only filters known to the report are applied, and they are written in the report', () => {
  const filters = [select('kind', 'Kind', [{ value: 'A', label: 'First' }]), search()];
  assert.deepEqual(readFilters(filters, { kind: 'a', search: ' fan ', other: '1' }), { values: { kind: 'A', search: 'fan' }, text: 'Kind: First; Text: "fan"' });
  assert.deepEqual(readFilters(filters, { kind: "A' OR 1=1" }), { values: {}, text: '' });
});

test('chart buckets cover the whole period and ignore values outside it', () => {
  const days = timeBuckets('2026-12-01', '2026-12-03');
  assert.deepEqual(days.labels, ['1', '2', '3']);
  assert.deepEqual(days.sum([{ d: '2026-12-02', v: 2 }, { d: '2026-12-02', v: 1.5 }, { d: '2026-12-09', v: 9 }], (r) => r.d, (r) => r.v), [0, 3.5, 0]);
  assert.equal(timeBuckets('2026-10-01', '2026-12-31').unit, 'week');
  assert.equal(timeBuckets('2026-01-01', '2026-12-31').unit, 'month');
});

test('a chart of counts never has half steps on its axis', () => {
  assert.deepEqual(chartTicks(doc.chart('Faults', ['A'], [{ name: 'Faults', values: [2] }])), [0, 1, 2]);
  assert.ok(chartTicks(doc.chart('Hours', ['A'], [{ name: 'Hours', values: [1.2] }], { decimals: 1 })).some((t) => !Number.isInteger(t)));
});

test('a table without rows explains itself, and a long one says how much is missing', () => {
  assert.equal(doc.table([{ key: 'a', label: 'A' }], [], { empty: 'Nothing is late.' }).empty, 'Nothing is late.');
  const long = doc.table([{ key: 'a', label: 'A' }], Array.from({ length: 30 }, (_, a) => ({ a })), { limit: 10, moreIn: 'See Excel.' });
  assert.equal(long.rows.length, 10);
  assert.equal(long.note, '10 of 30 shown. See Excel.');
});

test('Markdown headings become sections, and the title is not repeated', () => {
  const sections = markdownSections('# Guide\n\nFirst words.\n\n## Start\n\nText with **bold**.\n\n### Detail\n\n- one\n- two\n\n| A | B |\n|---|---|\n| 1 | `x` |\n', { title: 'Guide' });
  assert.deepEqual(sections.map((s) => s.title), ['Introduction', 'Start']);
  assert.deepEqual(sections[1].blocks.map((b) => b.type), ['text', 'heading', 'list', 'table']);
  assert.deepEqual(sections[1].blocks[0].runs[1], { text: 'bold', bold: true, italic: false, code: false });
  assert.equal(sections[1].blocks[3].rows[0].c0[0].text, '1');
});
