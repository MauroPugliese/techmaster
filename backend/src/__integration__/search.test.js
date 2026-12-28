const test = require('node:test');
const assert = require('node:assert/strict');
const { startApi } = require('./harness');

let api;
let admin;

test.before(async () => {
  api = await startApi({ adminReady: true });
  admin = (await api.login()).access;
  const { Simulator, SimulatorDailyLog, SimulatorDailyShift, SimulatorShiftEntry } = require('../models');

  const device = await Simulator.create({
    code: 'TP-90', bay_code: 'TP90', name: 'Falcon Test Place', aircraft_type: 'TP',
    station_kind: 'TEST_PLACE', scheduling_mode: 'SHIFTS', status: 'READY'
  });
  const shiftOn = async (log_date, entry, station_kind = 'TEST_PLACE') => {
    const log = await SimulatorDailyLog.create({ log_date, station_kind });
    const shift = await SimulatorDailyShift.create({ daily_log_id: log.id, shift_number: 1, shift_name: 'SHIFT 1' });
    return SimulatorShiftEntry.create({
      shift_id: shift.id, simulator_id: device.id, sim_testing_start: '07:00', sim_testing_end: '13:00', ...entry
    });
  };
  await shiftOn('2026-11-02', { usage_status: 'IN_USE', test_program: 'JTAC 100%', test_leader_name: 'Nora Lindqvist' });
  await shiftOn('2026-11-03', { usage_status: 'IN_USE', test_program: 'FlgDst', notes: 'Replaced visual channel' });
  await shiftOn('2026-11-04', { usage_status: 'READY' });
  await shiftOn('2026-11-05', { usage_status: 'NA', notes: 'Waiting for spare part' });
  await shiftOn('2026-11-06', { usage_status: 'IN_USE', test_program: 'FlgDst' }, 'FFS_BAY');
});
test.after(async () => { await api?.stop(); });

const testShifts = async (q, token = admin) => {
  const res = await api.request('GET', `/search?q=${encodeURIComponent(q)}`, { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.groups.find((g) => g.key === 'operations')?.items || [];
};
const dates = (items) => items.map((i) => i.queryParams.date);

test('test shifts are found by program, leader and notes', async () => {
  const [byLeader] = await testShifts('lindqvist');
  assert.equal(byLeader.title, 'TP90 · SHIFT 1 · 2026-11-02');
  assert.equal(byLeader.subtitle, '07:00–13:00 · JTAC 100% · Nora Lindqvist');
  assert.deepEqual(dates(await testShifts('visual channel')), ['2026-11-03']);
  assert.deepEqual(dates(await testShifts('FlgDst')), ['2026-11-03'], 'legacy FFS bay sheets are not part of the schedule');
});

test('searching a device lists its latest shifts, without the empty READY rows', async () => {
  assert.deepEqual(dates(await testShifts('TP-90')), ['2026-11-05', '2026-11-03', '2026-11-02']);
  assert.deepEqual(dates(await testShifts('falcon')), ['2026-11-05', '2026-11-03', '2026-11-02']);
});

test('wildcards in the text are searched literally', async () => {
  assert.deepEqual(dates(await testShifts('100%')), ['2026-11-02']);
  assert.deepEqual(await testShifts('Fl%st'), []);
});

test('test shifts stay hidden from users who cannot open the Test Schedule', async () => {
  const { User, Role } = require('../models');
  const { sequelize } = require('../config/database');
  const role = await Role.findOne({ where: { name: 'viewer' } });
  await User.create({
    role_id: role.id, username: 'viewer1', email: 'viewer1@smart.local', password_hash: await require('bcryptjs').hash('ViewerPass2026', 4),
    first_name: 'View', last_name: 'Er', is_active: true
  });
  const viewer = (await api.login({ email: 'viewer1@smart.local', password: 'ViewerPass2026' })).access;
  assert.equal((await testShifts('lindqvist', viewer)).length, 1);

  await sequelize.query(
    `INSERT INTO ui_section_access_preferences (section_key, subject_type, subject_key, is_visible) VALUES ('operations', 'role', 'viewer', 0)`
  );
  assert.equal((await testShifts('lindqvist', viewer)).length, 0);
});
