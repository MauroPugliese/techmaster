// =============================================================================
// reports/shared/testing-data.js — Test devices and their testing hours for a period
// -----------------------------------------------------------------------------
// Hours come from services/simulator-helpers.service.js, so a report always shows the same
// figures as the pages.
// =============================================================================

const { Op, QueryTypes } = require('sequelize');
const { sequelize, Simulator } = require('../../models');
const { computeActualTestingMinutes, stationDayKey, summarizeStationDays } = require('../../services/simulator-helpers.service');
const { round1, share, ymd } = require('../format');

const KINDS = ['TEST_PLACE', 'IOS_CONSOLE', 'PROC_DEVICE'];

const kindOf = (value) => {
  const kind = String(value || '').trim().toUpperCase();
  return KINDS.includes(kind) ? kind : null;
};

/** Test devices in the order of the pages: by type, then by position and code. */
const loadDevices = async (kind = null) => {
  const devices = await Simulator.findAll({ where: { station_kind: kind || { [Op.in]: KINDS } } });
  return devices.sort((a, b) => KINDS.indexOf(a.station_kind) - KINDS.indexOf(b.station_kind)
    || (a.sort_order || 0) - (b.sort_order || 0)
    || String(a.bay_code).localeCompare(String(b.bay_code), 'en', { numeric: true }));
};

/** Entries of the daily test sheets, one row per device and shift. */
const loadEntries = async ({ fromYmd, toYmd, kind = null, simulatorId = null, deviceIds = null }) => {
  const where = ["l.station_kind <> 'FFS_BAY'"];
  const replacements = {};
  if (fromYmd) { where.push('l.log_date >= :fromYmd'); replacements.fromYmd = fromYmd; }
  if (toYmd) { where.push('l.log_date <= :toYmd'); replacements.toYmd = toYmd; }
  if (kind) { where.push('l.station_kind = :kind'); replacements.kind = kind; }
  if (deviceIds) { where.push('e.simulator_id IN (:deviceIds)'); replacements.deviceIds = deviceIds.length ? deviceIds : [0]; }
  if (simulatorId) { where.push('e.simulator_id = :simulatorId'); replacements.simulatorId = simulatorId; }
  const rows = await sequelize.query(`
    SELECT e.id, e.simulator_id, e.shift_id, e.usage_status, e.sim_testing_start, e.sim_testing_end,
           e.test_program, e.test_leader_name, e.mission_name, e.instructor_name, e.pilot_name, e.copilot_name, e.notes,
           l.log_date, l.station_kind, sh.shift_number, sh.shift_name, sh.signed_off_at,
           s.bay_code, s.name AS device_name, s.status AS device_status, s.daily_available_hours, s.schedule_config
      FROM simulator_shift_entries e
      JOIN simulator_daily_shifts sh ON sh.id = e.shift_id
      JOIN simulator_daily_logs l ON l.id = sh.daily_log_id
      JOIN simulators s ON s.id = e.simulator_id
     WHERE ${where.join(' AND ')}
     ORDER BY l.log_date, FIELD(l.station_kind, 'TEST_PLACE', 'IOS_CONSOLE', 'PROC_DEVICE'), sh.shift_number, s.sort_order, s.bay_code
  `, { replacements, type: QueryTypes.SELECT });
  return rows.map((row) => ({ ...row, log_date: ymd(row.log_date), minutes: computeActualTestingMinutes(row) }));
};

const emptyTotals = () => ({ hours: 0, scheduled: 0, sessions: 0, daysUsed: 0, daysPlanned: 0, daysDown: 0 });

const addDay = (totals, day) => {
  totals.hours += day.actualHours;
  totals.scheduled += day.scheduledHours;
  totals.sessions += day.sessions;
  totals.daysPlanned += 1;
  if (day.status === 'IN_USE') totals.daysUsed += 1;
  if (day.status === 'NA') totals.daysDown += 1;
};

const finish = (totals) => ({
  ...totals, hours: round1(totals.hours), scheduled: round1(totals.scheduled), utilisation: share(totals.hours, totals.scheduled)
});

/** Hours, sessions and utilisation in total, by device type, by device and by day. */
const summarizeTesting = (entries, todayYmd) => {
  const days = [...summarizeStationDays(entries, todayYmd).values()];
  const total = emptyTotals();
  const byKind = new Map(KINDS.map((k) => [k, emptyTotals()]));
  const byDevice = new Map();
  for (const day of days) {
    if (!byDevice.has(day.simulatorId)) byDevice.set(day.simulatorId, emptyTotals());
    for (const target of [total, byKind.get(day.kind), byDevice.get(day.simulatorId)]) addDay(target, day);
  }
  const finishAll = (map) => new Map([...map].map(([key, value]) => [key, finish(value)]));
  return { days, total: finish(total), byKind: finishAll(byKind), byDevice: finishAll(byDevice) };
};

/** Entries and totals of a period, and the totals of the period before it. */
const loadTesting = async (period, options = {}) => {
  const range = { fromYmd: period?.fromYmd, toYmd: period?.toYmd, ...options };
  const [entries, before] = await Promise.all([
    loadEntries(range),
    period?.previous ? loadEntries({ ...range, fromYmd: period.previous.fromYmd, toYmd: period.previous.toYmd }) : null
  ]);
  return {
    entries,
    ...summarizeTesting(entries, period?.todayYmd),
    // Without any test sheet there is nothing to compare with.
    previous: before && before.length ? summarizeTesting(before, period.todayYmd).total : null,
    firstDay: entries.length ? entries[0].log_date : null
  };
};

const RULES = [
  'Testing hours are the hours with the device marked In use. Ready means on standby and does not count.',
  'A shift that ends after midnight belongs to the day it started.',
  'Utilisation compares testing hours with the hours planned for the device on the days that have a test sheet. A device not available all day has no planned hours.'
];

module.exports = { KINDS, RULES, kindOf, loadDevices, loadEntries, loadTesting, summarizeTesting, stationDayKey };
