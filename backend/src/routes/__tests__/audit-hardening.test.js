// =============================================================================
// routes/__tests__/audit-hardening.test.js
// Regression tests covering Phase 1–3 audit fixes:
//   - RBAC authorize() enforcement
//   - parseDateFilter inclusive UTC date-only boundaries
//   - validation middleware sensitive field redaction (express-validator v7 path)
//   - Excel formula-injection neutralization & composite KPI string preservation
//   - Planned daily template hasShutdown / hasRestore accuracy
//   - DOCX wiki executiveBrief retention & non-duplicated multi-chart embedding
// =============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');
const PizZip = require('pizzip');

const { authorize } = require('../../middleware/auth.middleware');
const { errorHandler, parseDateFilter } = require('../../middleware/error.middleware');
const { validateLogin } = require('../../middleware/validation.middleware');
const { buildWorkbook, sanitizeExcelText } = require('../../exports/renderers/xlsx.renderer');
const { buildDocxBuffer } = require('../../exports/renderers/docx.renderer');
const { buildTemplateDataTable } = require('../../exports/renderers/docx-xml-helpers');
const { normalizeSpec } = require('../../exports/core/export.service');
const { isHighPriorityTable } = require('../../exports/core/helpers');
const { buildTemplateData, isValidIsoDate, renderTemplateDocx } = require('../../exports/core/planned-daily-template.service');
const { computeTestingDurationMinutes } = require('../../services/simulator-helpers.service');
const { sanitizeTaskPayload } = require('../../services/task-payload.service');
const { User, Simulator, SimulatorDailyLog } = require('../../models');
const usersExport = require('../../exports/modules/users');
const dailyStationOpsExport = require('../../exports/modules/daily-station-ops');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

test('authorize enforces allowed roles and permits admin override', () => {
  const mw = authorize('manager', 'tech');

  let called = false;
  const resDenied = createMockRes();
  mw({ user: { role: { name: 'viewer' } } }, resDenied, () => { called = true; });
  assert.equal(called, false);
  assert.equal(resDenied.statusCode, 403);

  called = false;
  const resTech = createMockRes();
  mw({ user: { role: { name: 'tech' } } }, resTech, () => { called = true; });
  assert.equal(called, true);

  called = false;
  const resAdmin = createMockRes();
  mw({ user: { role: { name: 'admin' } } }, resAdmin, () => { called = true; });
  assert.equal(called, true);
});

test('parseDateFilter expands YYYY-MM-DD boundaries to inclusive UTC start/end of day', () => {
  const req = { headers: {}, query: { from: '2026-11-20', to: '2026-11-20' } };
  const res = createMockRes();
  let nextCalled = false;

  parseDateFilter(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(req.dateRange.from.toISOString(), '2026-11-20T00:00:00.000Z');
  assert.equal(req.dateRange.to.toISOString(), '2026-11-20T23:59:59.999Z');

  // Invalid date yields 400
  const badReq = { headers: {}, query: { from: 'not-a-date' } };
  const badRes = createMockRes();
  let badNext = false;
  parseDateFilter(badReq, badRes, () => { badNext = true; });
  assert.equal(badNext, false);
  assert.equal(badRes.statusCode, 400);
});

test('validation middleware redacts password values and reports express-validator v7 field path', async () => {
  const req = {
    body: { email: 'not-an-email', password: '' },
    query: {},
    params: {},
    headers: {}
  };
  const res = createMockRes();

  for (const fn of validateLogin) {
    let proceeded = false;
    await new Promise((resolve) => {
      const result = fn(req, res, () => { proceeded = true; resolve(); });
      if (result && typeof result.then === 'function') {
        result.then(resolve);
      } else if (!proceeded) {
        resolve();
      }
    });
    if (res.body) break;
  }

  assert.equal(res.statusCode, 422);
  assert.ok(Array.isArray(res.body?.errors));
  const pwErr = res.body.errors.find((e) => e.field === 'password');
  assert.ok(pwErr, 'password validation error must expose field="password"');
  assert.equal(pwErr.value, '[REDACTED]');
});

test('xlsx.renderer neutralizes spreadsheet formula injection while preserving numeric values and composite KPIs', async () => {
  const spec = normalizeSpec({
    moduleKey: 'maintenance',
    title: 'Formula Safety Audit',
    filename: 'Formula_Safety',
    pages: [
      {
        title: 'Summary',
        blocks: [
          {
            type: 'kpis',
            items: [
              { label: 'Bays Ready', value: '14 / 16', sublabel: 'Live fraction must not parse as 14' },
              { label: 'Formula KPI', value: '=CMD|" /C calc"!A0', sublabel: 'Must be escaped' }
            ]
          },
          {
            type: 'table',
            table: {
              name: 'Audit Rows',
              columns: [
                { key: 'title', header: 'Title', type: 'text' },
                { key: 'delta', header: 'Delta', type: 'number' },
                { key: 'note', header: 'Note', type: 'text' }
              ],
              rows: [
                { title: '=SUM(A1:A5)', delta: -12.5, note: '+1+1' },
                { title: '@IMPORTXML("http://evil")', delta: 42, note: '-2+3' }
              ]
            }
          }
        ]
      }
    ]
  });

  const wb = buildWorkbook(spec);
  const buf = await wb.xlsx.writeBuffer();
  const parsed = new ExcelJS.Workbook();
  await parsed.xlsx.load(buf);

  const dataWs = parsed.getWorksheet('Audit Rows');
  assert.ok(dataWs);
  assert.equal(dataWs.getCell('A2').value, "'=SUM(A1:A5)");
  assert.equal(dataWs.getCell('B2').value, -12.5);
  assert.equal(dataWs.getCell('C2').value, "'+1+1");
  assert.equal(dataWs.getCell('A3').value, "'@IMPORTXML(\"http://evil\")");
  assert.equal(dataWs.getCell('C3').value, "'-2+3");

  const summaryWs = parsed.getWorksheet('Summary');
  assert.ok(summaryWs);
  let foundComposite = false;
  let foundEscapedKpi = false;
  summaryWs.eachRow((row) => {
    row.eachCell((cell) => {
      if (cell.value === '14 / 16') foundComposite = true;
      if (cell.value === '\'=CMD|" /C calc"!A0') foundEscapedKpi = true;
    });
  });
  assert.equal(foundComposite, true, 'Composite KPI string "14 / 16" must remain intact');
  assert.equal(foundEscapedKpi, true, 'Formula-like KPI string must be prefixed with apostrophe');
});

test('planned-daily-template sets SHUTDOWN_TASK and RESTORE_TASK accurately based on task content', () => {
  const regular = buildTemplateData([
    {
      id: 1,
      system: 'VISUAL',
      subsystem: 'Projector Array',
      task: 'Inspect collimated mirror luminance calibration',
      reference: 'SOP-VIS-01',
      status: 'TODO',
      operationDateStart: '2026-11-26T08:00:00Z',
      operationDateEnd: '2026-11-26T09:00:00Z'
    }
  ], '2026-11-26', null);

  assert.equal(regular.SHUTDOWN_TASK, false);
  assert.equal(regular.RESTORE_TASK, false);

  const withShutdown = buildTemplateData([
    {
      id: 2,
      system: 'ELECTRICAL',
      subsystem: 'Server Room',
      task: 'Shutdown all systems in Server Room',
      reference: 'LOTO-01',
      status: 'TODO',
      operationDateStart: '2026-11-26T08:00:00Z',
      operationDateEnd: '2026-11-26T09:00:00Z'
    },
    {
      id: 3,
      system: 'ELECTRICAL',
      subsystem: 'Server Room',
      task: 'Restore all systems in Server Room',
      reference: 'LOTO-02',
      status: 'TODO',
      operationDateStart: '2026-11-26T09:00:00Z',
      operationDateEnd: '2026-11-26T10:00:00Z'
    }
  ], '2026-11-26', null);

  assert.equal(withShutdown.SHUTDOWN_TASK, true);
  assert.equal(withShutdown.RESTORE_TASK, true);
});

test('docx.renderer preserves wiki-article executiveBrief and never duplicates embedded chart as secondary table', async () => {
  const wikiSpec = normalizeSpec({
    moduleKey: 'wiki-article',
    title: 'HPU Accumulator Isolation SOP',
    subtitle: 'Safety runbook verification',
    pages: [
      {
        title: 'Procedure',
        blocks: [
          {
            type: 'brief',
            text: 'Unique safety isolation runbook summary for HPU maintenance.'
          }
        ]
      }
    ]
  });

  const wikiBuf = await buildDocxBuffer(wikiSpec);
  const wikiZip = new PizZip(wikiBuf);
  const wikiDocXml = wikiZip.file('word/document.xml').asText();
  assert.ok(
    wikiDocXml.includes('Unique safety isolation runbook summary for HPU maintenance.'),
    'wiki-article executiveBrief block must be preserved in DOCX output'
  );

  // Multi-chart spec: chart 0 embedded in chart1.xml must NOT be duplicated as a secondary table
  const multiChartSpec = normalizeSpec({
    moduleKey: 'maintenance',
    title: 'Multi-Chart Deduplication Check',
    pages: [
      {
        title: 'Charts',
        blocks: [
          {
            type: 'chart',
            chart: {
              type: 'bar',
              title: 'Primary Embedded Chart',
              labels: ['Motion', 'Visual'],
              values: [12, 8]
            }
          },
          {
            type: 'chart',
            chart: {
              type: 'bar',
              title: 'Secondary Breakdown Chart',
              labels: ['Preventive', 'Corrective'],
              values: [20, 5]
            }
          }
        ]
      }
    ]
  });

  const chartBuf = await buildDocxBuffer(multiChartSpec);
  const chartZip = new PizZip(chartBuf);
  const chartXml = chartZip.file('word/charts/chart1.xml').asText();
  const docXml = chartZip.file('word/document.xml').asText();
  assert.ok(chartXml.includes('Primary Embedded Chart'), 'First chart must populate chart1.xml');
  assert.ok(!docXml.includes('Primary Embedded Chart'), 'Embedded primary chart must not be duplicated as table in document.xml');
  assert.ok(docXml.includes('Secondary Breakdown Chart'), 'Second chart must render as compact breakdown table');
});

test('xlsx.renderer sanitizeExcelText neutralizes hybrid +1m+HYPERLINK formulas and escapes headers/total labels', async () => {
  assert.equal(sanitizeExcelText('+1m+HYPERLINK("http://evil","x")'), '\'+1m+HYPERLINK("http://evil","x")');
  assert.equal(sanitizeExcelText('=CMD("calc")'), '\'=CMD("calc")');
  assert.equal(sanitizeExcelText('@SUM(A1)'), '\'@SUM(A1)');
  assert.equal(sanitizeExcelText('-1+2'), '\'-1+2');

  // Legitimate signed metric deltas must stay unescaped
  assert.equal(sanitizeExcelText('+12.5%'), '+12.5%');
  assert.equal(sanitizeExcelText('-4.2 h'), '-4.2 h');
  assert.equal(sanitizeExcelText('+10 u'), '+10 u');

  const spec = normalizeSpec({
    moduleKey: 'maintenance',
    title: 'Header Injection Safety',
    pages: [
      {
        title: 'Data',
        blocks: [
          {
            type: 'table',
            table: {
              name: 'Header Check',
              columns: [
                { key: 'name', header: '=HYPERLINK("http://evil","Click")', type: 'text', total: 'label', totalLabel: '=SUM(B2:B9)' },
                { key: 'count', header: '@COUNT', type: 'number', total: 'sum' }
              ],
              rows: [{ name: '+1m+HYPERLINK("x")', count: 5 }]
            }
          }
        ]
      }
    ]
  });

  const wb = buildWorkbook(spec);
  const buf = await wb.xlsx.writeBuffer();
  const parsed = new ExcelJS.Workbook();
  await parsed.xlsx.load(buf);
  const ws = parsed.getWorksheet('Header Check');
  assert.ok(ws);
  assert.equal(ws.getCell('A1').value, '\'=HYPERLINK("http://evil","Click")');
  assert.equal(ws.getCell('B1').value, '\'@COUNT');
  assert.equal(ws.getCell('A2').value, '\'+1m+HYPERLINK("x")');
  assert.equal(ws.getCell('A3').value, '\'=SUM(B2:B9)');
});

test('docx buildTemplateDataTable scales wide tables (>=17 columns) without negative or sub-200 widths', () => {
  const cols = Array.from({ length: 20 }, (_, i) => ({
    key: `c${i}`,
    header: `Col ${i + 1}`,
    type: 'text',
    width: 60
  }));
  const row = {};
  cols.forEach((c, i) => { row[c.key] = `V${i}`; });

  const xml = buildTemplateDataTable({ name: 'Wide Table', columns: cols, rows: [row] }, { totalWidthDxa: 9810 });
  const gridWidths = [...xml.matchAll(/<w:gridCol w:w="(-?\d+)"/g)].map((m) => Number(m[1]));
  const cellWidths = [...xml.matchAll(/<w:tcW w:w="(-?\d+)"/g)].map((m) => Number(m[1]));

  assert.equal(gridWidths.length, 20);
  assert.ok(gridWidths.every((w) => w >= 200), `Expected all gridCol widths >= 200, got ${gridWidths.join(',')}`);
  assert.ok(cellWidths.every((w) => w >= 200), `Expected all tcW widths >= 200`);
});

test('errorHandler maps SequelizeForeignKeyConstraintError to 409 and honors err.statusCode', () => {
  const fkRes = createMockRes();
  const fkErr = Object.assign(new Error('FK constraint violation'), {
    name: 'SequelizeForeignKeyConstraintError',
    parent: { errno: 1451 }
  });
  errorHandler(fkErr, { method: 'DELETE', path: '/api/simulators/99' }, fkRes, () => {});
  assert.equal(fkRes.statusCode, 409);
  assert.equal(fkRes.body?.success, false);

  const statusCodeRes = createMockRes();
  const notFoundErr = Object.assign(new Error('Template missing'), { statusCode: 404 });
  errorHandler(notFoundErr, { method: 'GET', path: '/api/export/missing' }, statusCodeRes, () => {});
  assert.equal(statusCodeRes.statusCode, 404);
  assert.equal(statusCodeRes.body?.message, 'Template missing');
});

test('planned-daily-template enforces strict calendar dates and bundles DOCX templates inside exports/templates', async () => {
  assert.equal(isValidIsoDate('2026-11-30'), true);
  assert.equal(isValidIsoDate('2028-02-29'), true, 'Leap day Feb 29 2028 must be valid');
  assert.equal(isValidIsoDate('2026-99-99'), false);
  assert.equal(isValidIsoDate('2026-02-29'), false, 'Non-leap Feb 29 2026 must be rejected');
  assert.equal(isValidIsoDate('2026-04-31'), false, 'Apr 31 must be rejected');
  assert.equal(isValidIsoDate('not-a-date'), false);

  const tplDir = path.resolve(__dirname, '../../exports/templates');
  assert.equal(fs.existsSync(path.join(tplDir, 'maintenance_daily_checklist.docx')), true);
  assert.equal(fs.existsSync(path.join(tplDir, 'maintenance_daily_report.docx')), true);

  const data = buildTemplateData([], '2026-11-30', { first_name: 'Audit', last_name: 'Runner' });
  const docxBuf = await renderTemplateDocx('checklist', data);
  assert.ok(Buffer.isBuffer(docxBuf) && docxBuf.length > 1000, 'Bundled checklist template must render cleanly');
});

test('isHighPriorityTable normalizes boolean true and "high" identically in XLSX sheet ordering', () => {
  assert.equal(isHighPriorityTable({ priority: true }), true);
  assert.equal(isHighPriorityTable({ priority: 'high' }), true);
  assert.equal(isHighPriorityTable({}), false);

  const spec = normalizeSpec({
    moduleKey: 'tasks',
    title: 'Table Priority Sort',
    tables: [
      { name: 'Secondary Sheet', columns: [{ key: 'a', header: 'A', type: 'text' }], rows: [{ a: '1' }] },
      { name: 'Priority Sheet', priority: true, columns: [{ key: 'b', header: 'B', type: 'text' }], rows: [{ b: '2' }] }
    ]
  });

  const wb = buildWorkbook(spec);
  assert.equal(wb.worksheets[0].name, 'Priority Sheet');
});

test('computeTestingDurationMinutes handles midnight boundaries when IN_USE or allowMidnight is set', () => {
  assert.equal(computeTestingDurationMinutes('00:00', '02:00', { usageStatus: 'IN_USE' }), 120);
  assert.equal(computeTestingDurationMinutes('22:00', '00:00', { allowMidnight: true }), 120);
  assert.equal(computeTestingDurationMinutes('00:00', '02:00'), 0);
  assert.equal(computeTestingDurationMinutes('00:00', '00:00', { allowMidnight: true }), 0);
});

test('sanitizeTaskPayload preserves existing completed_at when editing an already DONE task', () => {
  const existingDone = sanitizeTaskPayload(
    { status: 'DONE', title: 'Keep original timestamp' },
    { existingStatus: 'DONE', existingCompletedAt: '2026-11-01T10:00:00.000Z' }
  );
  assert.equal(existingDone.error, null);
  assert.equal(Object.prototype.hasOwnProperty.call(existingDone.data, 'completed_at'), false);

  const newlyDone = sanitizeTaskPayload(
    { status: 'DONE', title: 'Transition to DONE' },
    { existingStatus: 'IN_PROGRESS', existingCompletedAt: null }
  );
  assert.equal(newlyDone.error, null);
  assert.ok(newlyDone.data.completed_at instanceof Date);
});

test('users export recognizes MANAGER as privileged and removes stale SUPERVISOR checks', async () => {
  const originalFindAll = User.findAll;
  User.findAll = async () => ([
    { id: 1, role_id: 1, username: 'adm', email: 'a@x.test', first_name: 'Ada', last_name: 'Admin', department: 'Ops', job_title: 'Admin', phone: '', is_active: true, last_login: new Date(), created_at: new Date(), role: { id: 1, name: 'admin' } },
    { id: 2, role_id: 2, username: 'mgr', email: 'm@x.test', first_name: 'Marco', last_name: 'Manager', department: 'Ops', job_title: 'Lead', phone: '', is_active: true, last_login: new Date(), created_at: new Date(), role: { id: 2, name: 'manager' } },
    { id: 3, role_id: 3, username: 'tec', email: 't@x.test', first_name: 'Tania', last_name: 'Tech', department: 'Maint', job_title: 'Eng', phone: '', is_active: true, last_login: new Date(), created_at: new Date(), role: { id: 3, name: 'tech' } },
    { id: 4, role_id: 4, username: 'vwr', email: 'v@x.test', first_name: 'Victor', last_name: 'Viewer', department: 'QA', job_title: 'Auditor', phone: '', is_active: true, last_login: new Date(), created_at: new Date(), role: { id: 4, name: 'viewer' } }
  ]);

  try {
    const built = await usersExport.build({ query: {} });
    const serialized = JSON.stringify(built);
    assert.equal(serialized.includes('SUPERVISOR'), false, 'Export spec must not reference legacy SUPERVISOR role');

    const privHighlight = built.coverHighlights.find((h) => h.label === 'Privileged Roles');
    assert.equal(privHighlight?.value, '2', 'ADMIN + MANAGER must count as 2 privileged accounts');

    const dirTable = built.tables.find((t) => t.name === 'Authorized Accounts Directory');
    const mgrRow = dirTable?.rows.find((r) => r.username === '@mgr');
    assert.equal(mgrRow?.role, 'MANAGER');
    assert.equal(mgrRow?.role_tone, 'warning');
  } finally {
    User.findAll = originalFindAll;
  }
});

test('frontend container startup config: nginx quotes brace regexes, prod tmpfs uses mode=1777, and angular disables inlineCritical', () => {
  const repoRoot = path.resolve(__dirname, '../../../..');

  // 1. Every Nginx regex location containing { or } must quote the pattern
  const nginxConf = fs.readFileSync(path.join(repoRoot, 'frontend/nginx.conf'), 'utf8');
  const locationLines = nginxConf.split(/\r?\n/).filter((line) => /^\s*location\s+~\*?\s+/.test(line));
  assert.ok(locationLines.length > 0, 'Expected regex location blocks in frontend/nginx.conf');
  for (const line of locationLines) {
    const match = line.match(/^\s*location\s+~\*?\s+(.+?)\s*\{\s*$/);
    assert.ok(match, `Unexpected regex location syntax: ${line.trim()}`);
    const pattern = match[1].trim();
    if (pattern.includes('{') || pattern.includes('}')) {
      const isQuoted =
        (pattern.startsWith('"') && pattern.endsWith('"')) ||
        (pattern.startsWith("'") && pattern.endsWith("'"));
      assert.equal(isQuoted, true, `Nginx regex containing braces must be quoted: ${line.trim()}`);
    }
  }

  // 2. Every tmpfs entry in docker-compose.prod.yml must allow non-root writes (mode=1777)
  const prodCompose = fs.readFileSync(path.join(repoRoot, 'docker-compose.prod.yml'), 'utf8');
  const lines = prodCompose.split(/\r?\n/);
  const tmpfsEntries = [];
  let inTmpfs = false;
  let tmpfsIndent = 0;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = line.match(/^(\s*)/)[1].length;
    if (/^\s*tmpfs:\s*$/.test(line)) {
      inTmpfs = true;
      tmpfsIndent = indent;
      continue;
    }
    if (inTmpfs) {
      if (indent <= tmpfsIndent) {
        inTmpfs = false;
      } else if (/^\s*-\s+/.test(line)) {
        tmpfsEntries.push(line.trim());
      }
    }
  }
  assert.ok(tmpfsEntries.length >= 4, 'Expected backend and frontend tmpfs entries in docker-compose.prod.yml');
  for (const entry of tmpfsEntries) {
    assert.match(entry, /mode=1777/, `tmpfs entry must set mode=1777 for non-root containers: ${entry}`);
  }

  // 3. Angular production build must disable inlineCritical so CSP script-src 'self' is respected
  const angularJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'frontend/angular.json'), 'utf8'));
  const prodOpt = angularJson?.projects?.smart?.architect?.build?.configurations?.production?.optimization;
  assert.equal(typeof prodOpt, 'object', 'Expected object optimization config in angular.json');
  assert.equal(prodOpt?.styles?.inlineCritical, false, 'Expected styles.inlineCritical === false');
});

test('daily-station-ops export supports PROC_DEVICE, Test Program, IOS external Test Leader, and ordered plant times', async () => {
  const origSimFindAll = Simulator.findAll;
  const origLogFindOne = SimulatorDailyLog.findOne;

  const makeStation = (id, kind, code, name) => ({
    id,
    station_kind: kind,
    scheduling_mode: 'SHIFTS',
    code,
    bay_code: code,
    name,
    aircraft_type: kind,
    status: 'READY',
    limitations_mel: null,
    get() { return { ...this }; }
  });

  Simulator.findAll = async ({ where }) => {
    const k = where?.station_kind;
    if (k === 'IOS_CONSOLE') return [makeStation(2, 'IOS_CONSOLE', 'IOS-01', 'IOS CONSOLE 1')];
    if (k === 'PROC_DEVICE') return [makeStation(3, 'PROC_DEVICE', 'PD-01', 'PROC DEVICE 1')];
    return [makeStation(1, 'TEST_PLACE', 'TP-01', 'TEST PLACE 1')];
  };

  SimulatorDailyLog.findOne = async ({ where }) => {
    const k = where?.station_kind || 'TEST_PLACE';
    const simId = k === 'IOS_CONSOLE' ? 2 : (k === 'PROC_DEVICE' ? 3 : 1);
    const plain = {
      log_date: '2026-12-02',
      station_kind: k,
      system_readiness_time: '06:30',
      post_testing_time: '17:00',
      logout_time: '18:00',
      general_notes: null,
      shifts: [{
        id: 10,
        shift_number: 1,
        shift_name: 'SHIFT 1',
        pre_flight_test_time: '06:40',
        signed_off_at: null,
        signer: null,
        entries: [{
          simulator_id: simId,
          usage_status: 'IN_USE',
          sim_testing_start: '07:00',
          sim_testing_end: '12:00',
          test_program: k === 'IOS_CONSOLE' ? null : 'PMT',
          test_leader_name: k === 'IOS_CONSOLE' ? 'Dr. Client Lead' : null,
          mission_name: 'Test Sortie',
          notes: 'Nominal'
        }]
      }]
    };
    return { ...plain, get() { return plain; } };
  };

  try {
    // 1. TEST_PLACE: ordered operating hours + Test Program column + NO shift-level Test Leader
    const tpSpec = await dailyStationOpsExport.build({ query: { date: '2026-12-02', station_kind: 'TEST_PLACE' } });
    const summaryPairs = tpSpec.pages[0].blocks.find((b) => b.type === 'statMatrix').pairs;
    const labels = summaryPairs.map((p) => p[0]);
    assert.deepEqual(
      labels.slice(2, 6),
      ['System Readiness', 'Pre-Flight Test', 'Post-Testing Routine', 'Facility Logout']
    );

    const tpShiftBlocks = tpSpec.pages[1].blocks;
    const tpControlLabels = tpShiftBlocks.find((b) => b.type === 'statMatrix').pairs.map((p) => p[0]);
    assert.equal(tpControlLabels.includes('Test Leader'), false, 'CAE shift-level Test Leader must be removed');
    assert.equal(tpControlLabels.includes('Shift Lock'), true, 'Shift control summary must use Shift Lock wording');
    assert.equal(tpControlLabels.includes('Handover Sign-Off'), false, 'Legacy Handover Sign-Off label must be replaced');
    const tpTable = tpShiftBlocks.find((b) => b.type === 'table').table;
    assert.equal(tpTable.columns.some((c) => c.key === 'test_program' && !c.printHidden), true);
    assert.equal(tpTable.columns.some((c) => c.key === 'mission_crew'), false, 'Mission / Crew column must be hidden when disabled');
    assert.equal(tpTable.rows[0].test_program, 'PMT');

    // 2. PROC_DEVICE supported cleanly
    const pdSpec = await dailyStationOpsExport.build({ query: { date: '2026-12-02', station_kind: 'PROC_DEVICE' } });
    assert.ok(pdSpec.title.includes('Proc. Devices'));
    const pdTable = pdSpec.pages[1].blocks.find((b) => b.type === 'table').table;
    assert.equal(pdTable.columns.some((c) => c.key === 'test_program' && !c.printHidden), true);
    assert.equal(pdTable.columns.some((c) => c.key === 'mission_crew'), false, 'Mission / Crew column must be hidden on PROC_DEVICE too');
    assert.equal(pdTable.rows[0].test_program, 'PMT');

    // 3. IOS_CONSOLE: external Test Leader replaces Mission / Crew without "optional" label
    const iosSpec = await dailyStationOpsExport.build({ query: { date: '2026-12-02', station_kind: 'IOS_CONSOLE' } });
    const iosTable = iosSpec.pages[1].blocks.find((b) => b.type === 'table').table;
    assert.equal(iosTable.columns.some((c) => c.key === 'test_leader' && !c.printHidden), true);
    assert.equal(iosTable.columns.some((c) => c.key === 'mission_crew'), false);
    assert.equal(iosTable.rows[0].test_leader, 'Dr. Client Lead');
    assert.equal(/optional/i.test(iosTable.note || ''), false, 'IOS table note must not mention "optional"');
  } finally {
    Simulator.findAll = origSimFindAll;
    SimulatorDailyLog.findOne = origLogFindOne;
  }
});
