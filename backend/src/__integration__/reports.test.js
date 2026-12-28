const test = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('sequelize');
const { startApi } = require('./harness');

let api;
let admin;
let viewer;
let models;
let device;
let draft;
const isoDay = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const TODAY = isoDay(0);
const YESTERDAY = isoDay(-1);
const PASSWORD = 'Viewer@1234';

test.before(async () => {
  api = await startApi({ adminReady: true });
  admin = (await api.login()).access;
  models = require('../models');
  const { Role, User, Simulator, SimulatorDailyLog, SimulatorDailyShift, SimulatorShiftEntry, MaintenanceRecord, Task, WikiArticle, WikiCategory } = models;

  const role = await Role.findOne({ where: { name: 'viewer' } });
  const bcrypt = require('bcryptjs');
  const user = await User.create({ role_id: role.id, username: 'reader', email: 'reader@smart.local', password_hash: await bcrypt.hash(PASSWORD, 4), first_name: 'Rita', last_name: 'Reader', is_active: true, must_change_password: false });
  viewer = (await api.login({ email: user.email, password: PASSWORD })).access;

  device = await Simulator.create({
    code: 'TP-90', bay_code: 'TP-90', name: 'Test Place 90', aircraft_type: 'TP', station_kind: 'TEST_PLACE', scheduling_mode: 'SHIFTS', status: 'READY', daily_available_hours: 10,
    schedule_config: { shift_presets: [{ start: '07:00', end: '12:00' }, { start: '12:00', end: '17:00' }] }
  });
  const sheet = async (log_date, rows) => {
    const log = await SimulatorDailyLog.create({ log_date, station_kind: 'TEST_PLACE' });
    for (const [i, [usage_status, sim_testing_start, sim_testing_end]] of rows.entries()) {
      const shift = await SimulatorDailyShift.create({ daily_log_id: log.id, shift_number: i + 1, shift_name: `SHIFT ${i + 1}` });
      await SimulatorShiftEntry.create({ shift_id: shift.id, simulator_id: device.id, usage_status, sim_testing_start, sim_testing_end, test_program: 'Night run' });
    }
  };
  // 4 hours over midnight that belong to yesterday, and 5 hours on standby that do not count.
  await sheet(YESTERDAY, [['READY', '07:00', '12:00'], ['IN_USE', '22:00', '02:00']]);
  await sheet(TODAY, [['IN_USE', '08:00', '10:30']]);
  await MaintenanceRecord.create({ simulator_id: device.id, performed_by: 1, type: 'CORRECTIVE', title: 'Screen <does> not start & stays black', description: 'No picture.', status: 'IN_PROGRESS', priority: 'CRITICAL', severity: 'AOG', scheduled_date: new Date(`${YESTERDAY}T08:00:00Z`), downtime_hours: 3 });
  await Task.create({ title: 'Secret task of the manager', created_by: 1, assigned_to: 1, status: 'TODO', priority: 'HIGH', is_private: true, due_date: new Date(`${TODAY}T12:00:00Z`) });
  await Task.create({ title: 'Task for everybody', created_by: 1, assigned_to: 1, status: 'TODO', priority: 'HIGH', is_private: false, due_date: new Date(`${TODAY}T12:00:00Z`) });
  const category = await WikiCategory.findOne() || await WikiCategory.create({ name: 'Procedures', slug: 'procedures' });
  draft = await WikiArticle.create({ category_id: category.id, author_id: 1, last_editor_id: 1, title: 'Unfinished procedure', slug: 'unfinished-procedure', content: '# Unfinished procedure\n\nText.\n\n## Steps\n\n1. One\n2. Two', status: 'DRAFT' });
});
test.after(async () => { await api?.stop(); });

const file = async (id, query, token = admin) => {
  const { status, body } = await api.request('GET', `/reports/${id}/file?${query}`, { token });
  return { status, name: body?.data?.name, buffer: Buffer.from(body?.data?.content || '', 'base64') };
};
const preview = (id, query = '', token = admin) => api.request('GET', `/reports/${id}/preview?${query}`, { token });
const RECORDS = () => ({ device: device.id, 'wiki-article': draft.id });

test('every report has a preview and every format it offers', async () => {
  const list = await api.request('GET', '/reports', { token: admin });
  assert.equal(list.status, 200);
  assert.ok(list.body.data.length >= 19);
  const signature = { pdf: '%PDF', docx: 'PK', xlsx: 'PK' };
  for (const report of list.body.data) {
    const record = report.needsRecord ? `&record=${RECORDS()[report.id]}` : '';
    for (const period of ['', 'period=all', 'period=last-month']) {
      const res = await preview(report.id, `${period}${record}`);
      assert.equal(res.status, 200, `${report.id} ${period}: ${res.body?.message}`);
      assert.ok(res.body.data.pages > 0);
      assert.equal(Buffer.from(res.body.data.pdf, 'base64').subarray(0, 4).toString(), '%PDF');
      assert.equal(res.body.data.sheets.length > 0, report.formats.includes('xlsx'), report.id);
    }
    for (const format of report.formats) {
      const { status, name, buffer } = await file(report.id, `format=${format}${record}`);
      assert.equal(status, 200, `${report.id} ${format}`);
      assert.ok(buffer.subarray(0, 4).toString().startsWith(signature[format]));
      assert.match(name, new RegExp(`^SMaRT_[\\w-]+\\.${format}$`));
    }
  }
});

test('hours in the reports follow the same rules as the pages', async () => {
  const { data } = (await preview('test-operations', `from=${YESTERDAY}&to=${TODAY}`)).body;
  const entries = data.sheets[0];
  const hours = entries.columns.findIndex((c) => c.label === 'Testing hours');
  assert.deepEqual(entries.rows.map((r) => r[hours]).sort(), ['0.0', '2.5', '4.0']);
  const devices = data.sheets[1];
  assert.equal(devices.rows[0][devices.columns.findIndex((c) => c.label === 'Testing hours')], '6.5');

  const yesterday = (await preview('test-operations', `from=${YESTERDAY}&to=${YESTERDAY}`)).body.data.sheets[1];
  assert.equal(yesterday.rows[0][yesterday.columns.findIndex((c) => c.label === 'Testing hours')], '4.0');
});

test('the options of a report change its pages', async () => {
  const full = (await preview('work-orders')).body.data;
  assert.equal(full.cover, true);
  assert.ok(full.sections.some((x) => x.id === 'costs'));
  const short = (await preview('work-orders', 'cover=0&hide=costs,appendix,findings')).body.data;
  assert.equal(short.cover, false);
  assert.ok(short.pages < full.pages);
  const none = (await preview('work-orders', 'priority=LOW')).body.data;
  assert.equal(none.sheets[0].total, 0);
  assert.equal(none.filters.find((x) => x.key === 'priority').value, 'LOW');
});

test('the filters of a page narrow its report', async () => {
  const names = async (id, query) => (await preview(id, query)).body.data.sheets[0].rows.map((r) => r[0]);
  assert.ok((await names('test-devices', '')).includes('TP-90'));
  assert.deepEqual(await names('test-devices', 'search=test place 90&status=READY_GROUP'), ['TP-90']);
  assert.deepEqual(await names('test-devices', 'search=TP-90&status=ATTENTION_GROUP'), []);
  assert.equal((await names('work-orders', 'period=all')).length, 1);
  for (const filter of ['subsystem_code=MOTION', 'is_snag=true', 'mel_category=ACTIVE']) assert.deepEqual(await names('work-orders', `period=all&${filter}`), [], filter);
  await models.WikiArticle.update({ tags: ['loto', 'safety'] }, { where: { id: draft.id } });
  assert.equal((await names('wiki-index', 'tag=safety')).length, 1);
  assert.deepEqual(await names('wiki-index', 'tag=safe'), []);
  // An unknown value is ignored, and the answer says so.
  const { data } = (await preview('work-orders', 'priority=NOPE')).body;
  assert.equal(data.filters.find((x) => x.key === 'priority').value, '');
});

test('a report about one record offers the records, and opens the first', async () => {
  const { record } = (await preview('device')).body.data;
  assert.equal(record.label, 'Device');
  assert.equal(record.value, record.options[0].value);
  assert.ok(record.options.some((x) => x.value === String(device.id)));
  assert.equal((await preview('device', `record=${device.id}`)).body.data.record.value, String(device.id));
  assert.equal((await preview('assets')).body.data.record, null);
  // The only article is a draft: a reader has nothing to open.
  const drafts = (await preview('wiki-article', '', viewer)).body;
  assert.ok(!JSON.stringify(drafts.data?.record || {}).includes('Unfinished procedure'));
});

test('a reader sees only the reports and the records of their role', async () => {
  const ids = (await api.request('GET', '/reports', { token: viewer })).body.data.map((r) => r.id);
  assert.ok(ids.includes('test-operations'));
  assert.ok(!ids.includes('users') && !ids.includes('audit'));
  assert.equal((await preview('users', '', viewer)).status, 403);
  assert.equal((await file('audit', 'format=xlsx', viewer)).status, 403);
  assert.equal((await preview('wiki-article', `record=${draft.id}`, viewer)).status, 404);
  assert.equal((await preview('wiki-article', `record=${draft.id}`)).status, 200);

  const titles = (await preview('tasks', 'period=all', viewer)).body.data.sheets[0].rows.map((r) => r[0]);
  assert.ok(titles.includes('Task for everybody') && !titles.includes('Secret task of the manager'));
  const wiki = (await preview('wiki-index', 'status=DRAFT', viewer)).body.data;
  assert.ok(!JSON.stringify(wiki.sheets).includes('Unfinished procedure'));
});

test('a hidden section hides its reports, and its data in the shared reports', async () => {
  const { sequelize } = models;
  const setHidden = (key) => sequelize.query("INSERT INTO ui_section_access_preferences (section_key, subject_type, subject_key, is_visible) VALUES (?, 'role', 'viewer', 0)", { replacements: [key] });
  await preview('centre-status', '', viewer);
  await setHidden('maintenance');
  await setHidden('tasks');
  assert.equal((await preview('work-orders', '', viewer)).status, 403);
  const { data } = (await preview('centre-status', '', viewer)).body;
  assert.ok(!data.sections.some((x) => ['findings', 'planned', 'tasks'].includes(x.id)));
  assert.ok(!data.sheets.some((x) => /work orders|tasks/i.test(x.name)));
  await sequelize.query("DELETE FROM ui_section_access_preferences WHERE subject_key = 'viewer'");
});

test('wrong requests get a clear answer', async () => {
  assert.equal((await preview('nothing')).status, 404);
  assert.equal((await file('device', 'format=pdf')).status, 400);
  assert.equal((await preview('device', 'record=999999')).status, 404);
  assert.equal((await file('planned-checklist', 'format=xlsx')).status, 400);
  assert.equal((await api.request('GET', '/reports')).status, 401);
});

test('a downloaded report is written in the activity log, a preview is not', async () => {
  // The entry is written after the answer, so ask for a report no other test downloads on its own.
  const entries = () => models.AuditLog.findAll({ where: { action: { [Op.like]: 'GET /api/reports/assets/%' } }, order: [['id', 'ASC']] });
  const before = (await entries()).length;
  await preview('assets');
  await file('assets', 'format=pdf&status=RETIRED');
  await new Promise((resolve) => setTimeout(resolve, 300));
  const added = (await entries()).slice(before);
  assert.deepEqual(added.map((x) => [x.action, x.status, x.details.query.status]), [['GET /api/reports/assets/file', 200, 'RETIRED']]);
});

test('reading an article does not change the date of its last change', async () => {
  await models.sequelize.query("UPDATE wiki_articles SET updated_at = '2020-01-02 03:04:05' WHERE id = ?", { replacements: [draft.id] });
  assert.equal((await api.request('GET', `/wiki/articles/${draft.id}`, { token: admin })).status, 200);
  const article = await models.WikiArticle.findByPk(draft.id);
  assert.equal(article.updated_at.toISOString().slice(0, 10), '2020-01-02');
  assert.equal(article.view_count, 1);
});
