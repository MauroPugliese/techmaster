// =============================================================================
// __tests__/test-place-schedule-parser.test.js
// Tests German Excel (.xlsx) & CSV schedule parsing, typo recovery, legend fills
// =============================================================================
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { parseTestPlaceScheduleBuffer } = require('../../services/test-place-schedule-parser.service');

const SAMPLE_GERMAN_CSV = `,,,,,,,,,,,,,
1. KW,,,,,,,11. KW,,,,,,
,,FlgDst,FFD,RPA,JTAC,WSOp,,,FlgDst,FFD,RPA,JTAC,WSOp
2027-01-04,Montag,0,,,0,,2027-03-15,Montag,6,,,,
2027-01-05,Dienstag,10,,,0,,2027-03-16,Dienstag,6,,,,
2027-01-06,Mittwoch,10,,,0,,2027-03-17,Mittwoch,6,,,,
2027-01-07,Donnerstag,10,,,0,,2027-03-18,Donnerstag,6,,,,
2027-01-08,Freitag,0,,,0,,2027-03-19,Freitag,,,,3,
,,,,,,,,,,,,,
4. KW,,,,,,,14. KW,,,,,,
,,FlgDst,FFD,RPA,JTAC,WSOp,,,FlgDst,FFD,RPA,JTAC,WSOp
2027-01-25,Montag,10,,,0,,,Montag,,,,,
2027-01-26,Dienstag,10,,,0,,,Dienstag,,,,,
2027-01-27,Mittwoch,10,,,0,,,Mittwoch,,,,,
2027-01-28,Donnerstag,10,,,0,,,Donnerstag,,,,,
2017-01-29,Freitag,0,,,3,,,Freitag,,,,,
,,,,,,,,,,,,,
Urlaub,,,,,,,Urlaub,,,,,,
Abwesend,,,,,,,Abwesend,,,,,,
Keine Testung,,,,,,,Keine Testung,,,,,,
40. KW,,,,,,,,,,,,,
,,FlgDst,FFD,RPA,JTAC,WSOp,50. KW,,,,,,
2027-10-04,Montag,,,,,,,,FlgDst,FFD,RPA,JTAC,WSOp
2027-10-05,Dienstag,,,,,,2027-12-13,Montag,,,,,
2027-10-06,Mittwoch,,,,,,2027-12-14,Dienstag,4,,,,
2027-10-07,Donnerstag,,,,,,2027-12-15,Mittwoch,,,,,
2027-10-08,Freitag,,,,,,2027-12-16,Donnerstag,,,,,
,,,,,,,2027-12-17,Freitag,,,,2,
`;

test('parseTestPlaceScheduleBuffer parses multi-block German CSV, fixes year typo, and translates to English', async () => {
  const result = await parseTestPlaceScheduleBuffer(Buffer.from(SAMPLE_GERMAN_CSV, 'utf8'), 'planning_2027.csv');
  assert.equal(result.error, undefined);
  assert.ok(result.entries.length >= 20, `expected >= 20 rows, got ${result.entries.length}`);

  const byDate = new Map(result.entries.map(e => [e.plan_date, e]));

  // Week 1 Tuesday: FlgDst = 10 -> Full Test subjects = 10
  const jan05 = byDate.get('2027-01-05');
  assert.ok(jan05);
  assert.equal(jan05.calendar_week, 1);
  assert.equal(jan05.weekday_en, 'Tuesday');
  assert.equal(jan05.full_test_subjects, 10);
  assert.equal(jan05.jtac_subjects, 0);
  assert.equal(jan05.day_status, 'SCHEDULED');
  assert.match(jan05.notes, /10 Full Test subjects \(all tests\)/);

  // Week 11 Friday: JTAC = 3
  const mar19 = byDate.get('2027-03-19');
  assert.ok(mar19);
  assert.equal(mar19.calendar_week, 11);
  assert.equal(mar19.weekday_en, 'Friday');
  assert.equal(mar19.full_test_subjects, 0);
  assert.equal(mar19.jtac_subjects, 3);
  assert.equal(mar19.day_status, 'SCHEDULED');
  assert.match(mar19.notes, /3 JTAC subjects \(2 tests\)/);

  // Week 4 Friday year typo '2017-01-29' should auto-correct to '2027-01-29'
  const jan29 = byDate.get('2027-01-29');
  assert.ok(jan29, 'expected 2017-01-29 typo to be corrected to 2027-01-29');
  assert.equal(jan29.date_corrected, true);
  assert.equal(jan29.original_date, '2017-01-29');
  assert.equal(jan29.jtac_subjects, 3);
  assert.equal(jan29.weekday_en, 'Friday');
  assert.ok(result.warnings.some(w => w.includes('2017-01-29') && w.includes('2027-01-29')));

  // Staggered Week 50 block next to Week 40
  const dec14 = byDate.get('2027-12-14');
  assert.ok(dec14);
  assert.equal(dec14.calendar_week, 50);
  assert.equal(dec14.full_test_subjects, 4);
  const dec17 = byDate.get('2027-12-17');
  assert.ok(dec17);
  assert.equal(dec17.calendar_week, 50);
  assert.equal(dec17.jtac_subjects, 2);
});

test('parseTestPlaceScheduleBuffer parses real .xlsx workbook with Date cells and legend fill colors', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('2027');

  ws.getCell('A2').value = '2. KW';
  ws.getCell('C3').value = 'FlgDst';
  ws.getCell('D3').value = 'FFD';
  ws.getCell('E3').value = 'RPA';
  ws.getCell('F3').value = 'JTAC';
  ws.getCell('G3').value = 'WSOp';

  // Monday: active Full Test = 8
  ws.getCell('A4').value = new Date(Date.UTC(2027, 0, 11));
  ws.getCell('B4').value = 'Montag';
  ws.getCell('C4').value = 8;

  // Tuesday: shaded with Urlaub legend color (#FFBFDBFE) and 0 tests
  ws.getCell('A5').value = new Date(Date.UTC(2027, 0, 12));
  ws.getCell('B5').value = 'Dienstag';
  ws.getCell('A5').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBFDBFE' } };

  // Friday: JTAC = 3
  ws.getCell('A6').value = new Date(Date.UTC(2027, 0, 15));
  ws.getCell('B6').value = 'Freitag';
  ws.getCell('F6').value = 3;

  // Legend row
  ws.getCell('A10').value = 'Urlaub';
  ws.getCell('A10').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBFDBFE' } };

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const parsed = await parseTestPlaceScheduleBuffer(buf, 'schedule.xlsx');
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.entries.length, 3);

  const byDate = new Map(parsed.entries.map(e => [e.plan_date, e]));
  assert.equal(byDate.get('2027-01-11').full_test_subjects, 8);
  assert.equal(byDate.get('2027-01-11').day_status, 'SCHEDULED');

  assert.equal(byDate.get('2027-01-12').day_status, 'VACATION');
  assert.equal(byDate.get('2027-01-12').day_status_label, 'Vacation');

  assert.equal(byDate.get('2027-01-15').jtac_subjects, 3);
  assert.equal(byDate.get('2027-01-15').weekday_en, 'Friday');
});

test('parseTestPlaceScheduleBuffer rejects legacy .xls and unrecognized files', async () => {
  const legacyRes = await parseTestPlaceScheduleBuffer(Buffer.from('dummy'), 'old.xls');
  assert.match(legacyRes.error, /Legacy \.xls/i);

  const badCsvRes = await parseTestPlaceScheduleBuffer(Buffer.from('ColA,ColB\n1,2\n'), 'random.csv');
  assert.match(badCsvRes.error, /No valid schedule blocks/i);
});
