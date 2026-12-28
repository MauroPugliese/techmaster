const test = require('node:test');
const assert = require('node:assert/strict');
const { startApi } = require('./harness');

let api;
let token;
const isoDay = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const TODAY = isoDay(0);
const YESTERDAY = isoDay(-1);

test.before(async () => {
  api = await startApi({ adminReady: true });
  token = (await api.login()).access;
  const { Simulator, SimulatorDailyLog, SimulatorDailyShift, SimulatorShiftEntry } = require('../models');

  const device = (code, extra = {}) => Simulator.create({
    code, bay_code: code, name: `Test Place ${code}`, aircraft_type: 'TP', station_kind: 'TEST_PLACE',
    scheduling_mode: 'SHIFTS', status: 'READY', daily_available_hours: 10,
    schedule_config: { shift_presets: [{ start: '07:00', end: '12:00' }, { start: '12:00', end: '17:00' }] },
    ...extra
  });
  const night = await device('TP-90');
  const ready = await device('TP-91');
  const unavailable = await device('TP-92');
  const windowOnly = await device('TP-93', { daily_available_hours: 8.5, schedule_config: null });

  const sheet = async (log_date, shifts) => {
    const log = await SimulatorDailyLog.create({ log_date, station_kind: 'TEST_PLACE' });
    for (const [i, entries] of shifts.entries()) {
      const shift = await SimulatorDailyShift.create({ daily_log_id: log.id, shift_number: i + 1, shift_name: `SHIFT ${i + 1}` });
      for (const [sim, usage_status, sim_testing_start = '00:00', sim_testing_end = '00:00'] of entries) {
        await SimulatorShiftEntry.create({ shift_id: shift.id, simulator_id: sim.id, usage_status, sim_testing_start, sim_testing_end });
      }
    }
  };
  // Yesterday's night shift runs into today: its 4 hours belong to yesterday
  await sheet(YESTERDAY, [[[night, 'IN_USE', '22:00', '02:00'], [ready, 'READY'], [unavailable, 'NA'], [windowOnly, 'READY']]]);
  await sheet(TODAY, [
    [[night, 'READY'], [ready, 'READY', '07:00', '12:00'], [unavailable, 'NA'], [windowOnly, 'IN_USE', '08:00', '10:20']],
    [[night, 'READY'], [ready, 'READY'], [unavailable, 'NA'], [windowOnly, 'IN_USE', '13:00', '14:25']],
    [[night, 'IN_USE', '22:00', '02:00'], [ready, 'READY'], [unavailable, 'NA'], [windowOnly, 'READY']]
  ]);
});
test.after(async () => { await api?.stop(); });

const get = async (url) => {
  const res = await api.request('GET', url, { token });
  assert.equal(res.status, 200, `${url}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};

// 4h night shift + 2h20 + 1h25 = 7.75h; planned 10 + 10 + 0 (NA) + 8.5
const EXPECTED = { actual: 7.8, scheduled: 28.5, utilization: 27 };

test('dashboard, Test Shift Schedule and Analytics report the same hours for a day', async () => {
  const dashboard = (await get('/dashboard/overview')).kpis;
  const schedule = (await get(`/simulators/daily-sheet/timeline?date=${TODAY}`)).hoursSummary;
  const analytics = (await get(`/analytics/operations-metrics?from=${TODAY}&to=${TODAY}`)).testingMetrics;
  const overview = (await get(`/analytics/overview?from=${TODAY}&to=${TODAY}`)).kpis;

  assert.deepEqual({
    dashboard: [dashboard.todayActualTestingHours, dashboard.todayScheduledTestingHours, dashboard.todayTestingUtilizationPct],
    schedule: [schedule.actualHours, schedule.scheduledHours, schedule.utilizationPct],
    analytics: [analytics.totalActualHours, analytics.totalScheduledHours, analytics.utilizationPct ?? analytics.testingUtilizationPct],
    overview: [overview.actualTestingHours, overview.scheduledTestingHours, overview.testingUtilizationPct]
  }, Object.fromEntries(['dashboard', 'schedule', 'analytics', 'overview']
    .map((page) => [page, [EXPECTED.actual, EXPECTED.scheduled, EXPECTED.utilization]])));
});

test('a night shift is counted once, on the day it started', async () => {
  const yesterday = (await get(`/simulators/daily-sheet/timeline?date=${YESTERDAY}`)).hoursSummary;
  assert.equal(yesterday.actualHours, 4);
  const twoDays = (await get(`/analytics/operations-metrics?from=${YESTERDAY}&to=${TODAY}`)).testingMetrics;
  assert.equal(twoDays.totalActualHours, 11.8);
});

test('READY entries with times written on them add no hours to the daily sheet', async () => {
  const sheet = await get(`/simulators/daily-sheet?date=${TODAY}&station_kind=TEST_PLACE`);
  assert.equal(sheet.summary.total_session_minutes, 465);
});
