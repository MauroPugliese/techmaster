// The three formats, from the same report.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const PizZip = require('pizzip');

const doc = require('../document');
const s = require('../shared/sections');
const { renderPdf } = require('../render/pdf');
const { renderDocx } = require('../render/docx');
const { renderXlsx } = require('../render/xlsx');
const { renderReport } = require('../report.service');

const heading = (title, id) => doc.heading(title, id);

const sample = (over = {}) => ({
  title: 'Sample Report',
  subtitle: '1 Dec 2026 – 31 Dec 2026',
  preparedBy: 'Zoë Müller',
  date: new Date('2026-12-28T10:00:00Z'),
  cover: true,
  formats: ['pdf', 'docx', 'xlsx'],
  fileName: 'SMaRT_Sample',
  sections: [
    s.summary([[doc.bold('3 devices'), ' are ready.']], [{ text: 'One device is down', level: 'High', section: 'list' }, false]),
    s.section('list', 'Devices <all> & more', [
      heading('By type', 'list-1'),
      doc.table([{ key: 'name', label: 'Device' }, { key: 'hours', label: 'Hours', type: 'hours' }], Array.from({ length: 90 }, (_, i) => ({ name: `TP-${i}`, hours: i / 3 })), { totals: { name: 'Total', hours: 1335 } }),
      doc.chart('Hours per day', ['Mon', 'Tue'], [{ name: 'Test Places', values: [3, 4] }, { name: 'IOS Consoles', values: [1, 2] }]),
      doc.list(['One', 'Two'], true),
      doc.quote('Quoted'),
      doc.code('line 1\n  line 2')
    ]),
    s.findings('Findings', 'What to look at.', [{ title: 'TP-05 does not start', tag: 'Priority: High', rows: [[{ label: 'Description', value: 'Long text. '.repeat(40) }], [{ label: 'Shutdown?', checks: [{ label: 'YES', checked: true }, { label: 'NO', checked: false }] }, { label: 'Signature', blank: true }], [{ lines: 3 }]] }])
  ],
  sheets: [{ name: 'Devices: all/some [2026]', columns: [{ key: 'name', label: 'Device' }, { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'day', label: 'Day', type: 'date' }], rows: [{ name: '=HYPERLINK("http://x","y")', hours: '4.50', day: '2026-12-01' }, { name: 'TP-02', hours: null, day: null }] }],
  ...over
});

const xmlOf = (buffer, name) => new PizZip(buffer).file(name).asText();

test('the PDF has a cover, contents with page numbers, and repeats nothing it should not', async () => {
  const layout = await renderPdf(sample());
  assert.equal(layout.buffer.subarray(0, 5).toString(), '%PDF-');
  assert.ok(layout.pages >= 5);
  assert.equal(layout.anchors.summary, 3, 'the text starts after the cover and the contents');
  assert.ok(layout.anchors.findings > layout.anchors.list);
  assert.equal(layout.anchors['list-1'], layout.anchors.list, 'a heading stays with its table');

  const plain = await renderPdf(sample({ cover: false }));
  assert.equal(plain.anchors.summary, 1);
});

test('the Word file is built on the official template, with the same page numbers as the PDF', async () => {
  const report = sample();
  const layout = await renderPdf(report);
  const buffer = await renderDocx(report, layout);
  const xml = xmlOf(buffer, 'word/document.xml');
  assert.ok(xml.includes('Devices &lt;all&gt; &amp; more'), 'text is escaped');
  assert.ok(xml.includes('w:val="SousTitre-01"'), 'uses the styles of the template');
  assert.ok(!/lorem ipsum/i.test(xml), 'none of the sample text is left');
  const cells = xml.match(/<w:tc>.*?<\/w:tc>/gs).flatMap((cell) => cell.match(/<w:pPr>.*?<\/w:pPr>/gs));
  assert.ok(cells.every((props) => props.includes('<w:sz ')), 'a cell without its own size makes the row higher in Word');
  assert.match(xml, new RegExp(`PAGEREF _Toc_findings \\\\h.*?<w:t[^>]*>${layout.anchors.findings}</w:t>`));
  const zip = new PizZip(buffer);
  assert.ok(Object.keys(zip.files).some((name) => /word\/charts\/chart\d+\.xml/.test(name)), 'charts can be edited in Word');
  assert.ok(!Object.keys(zip.files).some((name) => name.endsWith('/')), 'no folder entries, which Word refuses in some cases');
});

test('a title that begins a page in the PDF begins one in Word', async () => {
  const build = (lines) => sample({ sections: [
    s.section('first', 'First', Array.from({ length: lines }, (_, i) => doc.text(`Line ${i}`))),
    s.section('second', 'Second', [doc.text('Short'), heading('Inside', 'inside'), doc.text('Short')])
  ] });
  const breaks = async (report, layout, id) => {
    const xml = xmlOf(await renderDocx(report, layout), 'word/document.xml');
    return xml.match(/<w:p>.*?<\/w:p>/gs).find((p) => p.includes(`w:name="_Toc_${id}"`)).includes('<w:pageBreakBefore/>');
  };
  // One line more each time: the first title to change page is the one that begins it.
  const moved = {};
  for (let lines = 5; lines < 60 && !(moved.second && moved.inside); lines += 1) {
    const report = build(lines);
    const layout = await renderPdf(report);
    for (const [id, previous] of [['second', 'first'], ['inside', 'second']]) {
      if (!moved[id] && layout.anchors[id] > layout.anchors[previous]) {
        moved[id] = true;
        assert.equal(await breaks(report, layout, id), true, `${id} begins a page after ${lines} lines`);
      }
    }
    if (lines === 5) assert.equal(await breaks(report, layout, 'second'), false, 'no break when the title fits');
  }
  assert.deepEqual(moved, { inside: true, second: true });
});

test('Excel has plain data: real numbers and dates, and text that is never a formula', async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await renderXlsx(sample()));
  assert.equal(workbook.worksheets.length, 1);
  const sheet = workbook.worksheets[0];
  assert.ok(sheet.name.length <= 31 && !/[\\/?*[\]:]/.test(sheet.name));
  assert.deepEqual(sheet.getRow(1).values.slice(1), ['Device', 'Hours', 'Day']);
  assert.equal(sheet.getCell('A2').type, ExcelJS.ValueType.String);
  assert.equal(sheet.getCell('A2').value, '=HYPERLINK("http://x","y")');
  assert.equal(sheet.getCell('B2').value, 4.5);
  assert.equal(sheet.getCell('C2').value.toISOString().slice(0, 10), '2026-12-01');
  assert.equal(sheet.getCell('B3').value, null);
});

test('symbols without a glyph never stop a report', async () => {
  const text = 'Room 5 → 7 ✅ 日本 \u0000 €';
  const report = sample({ sections: [s.section('a', text, [doc.text(text), doc.table([{ key: 'a', label: text }], [{ a: text }])])] });
  const layout = await renderPdf(report);
  assert.ok(layout.pages >= 3);
  assert.ok(!xmlOf(await renderDocx(report, layout), 'word/document.xml').includes('\u0000'));
});

test('a format that the report does not have is refused', async () => {
  await assert.rejects(renderReport(sample({ formats: ['pdf', 'docx'] }), 'xlsx'), { status: 400 });
  await assert.rejects(renderReport(sample(), 'pptx'), { status: 400 });
  const file = await renderReport(sample(), 'xlsx');
  assert.equal(file.fileName, 'SMaRT_Sample.xlsx');
});
