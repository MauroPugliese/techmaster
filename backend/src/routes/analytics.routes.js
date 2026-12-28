const router = require('express').Router();
const { sequelize } = require('../models');
const { parseDateFilter } = require('../middleware/error.middleware');
const { requireSectionAccess } = require('../middleware/section-access.middleware');
const {
  parseGranularity,
  resolveAnalyticsWindow,
  resolveEffectiveSeriesRange,
  computePeriodDelta,
  aggregateMaintenanceSummary,
  aggregateTaskCadence,
  fillContinuousBuckets,
  formatPeakHour,
  buildExecutiveInsights,
  toDateKey
} = require('../services/analytics-helpers.service');
const { computeActualTestingMinutes, summarizeStationDay } = require('../services/simulator-helpers.service');
const { computeReliabilityMetrics } = require('../services/maintenance-helpers.service');

const STATION_KIND_META = {
  TEST_PLACE: { label: 'Test Places', color: '#1565C0' },
  IOS_CONSOLE: { label: 'IOS Consoles', color: '#0288D1' },
  PROC_DEVICE: { label: 'Proc. Devices', color: '#7C3AED' }
};

const VALID_DEVICE_KIND_FILTERS = new Set(['TEST_PLACE', 'IOS_CONSOLE', 'PROC_DEVICE']);

function parseStationKindFilter(raw) {
  const up = String(raw || '').trim().toUpperCase();
  return VALID_DEVICE_KIND_FILTERS.has(up) ? up : null;
}

function parseScheduleConfig(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

function bucketKeyForDateStr(dateStr, granularity = 'day', startTime = null) {
  if (!dateStr) return null;
  const iso = toDateKey(dateStr);
  if (!iso) return null;
  if (granularity === 'hour') {
    const match = String(startTime || '').match(/^(\d{1,2}):/);
    const rawHour = match ? Number(match[1]) : 0;
    const clampedHour = Number.isFinite(rawHour) ? Math.min(23, Math.max(0, Math.floor(rawHour))) : 0;
    const hh = String(clampedHour).padStart(2, '0');
    return `${iso} ${hh}:00:00`;
  }
  if (granularity === 'month') return `${iso.slice(0, 7)}-01`;
  if (granularity === 'week') {
    const d = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return iso;
    const dow = d.getUTCDay();
    const diff = dow === 0 ? -6 : 1 - dow;
    d.setUTCDate(d.getUTCDate() + diff);
    return d.toISOString().slice(0, 10);
  }
  return iso;
}

const stationDayKey = (row) => `${Number(row.simulator_id)}|${toDateKey(row.log_date)}`;

function groupByStationDay(rows = [], todayKey = null) {
  const days = new Map();
  const shiftsByKindDay = new Map();
  for (const row of rows || []) {
    const kind = row.station_kind || 'TEST_PLACE';
    if (kind === 'FFS_BAY') continue;
    const key = stationDayKey(row);
    if (!days.has(key)) {
      days.set(key, { row, kindDay: `${kind}|${toDateKey(row.log_date)}`, entries: [] });
    }
    const day = days.get(key);
    day.entries.push(row);
    if (!shiftsByKindDay.has(day.kindDay)) shiftsByKindDay.set(day.kindDay, new Set());
    shiftsByKindDay.get(day.kindDay).add(Number(row.shift_number) || 1);
  }

  const summaries = new Map();
  for (const [key, { row, kindDay, entries }] of days) {
    const sim = {
      daily_available_hours: row.daily_available_hours,
      schedule_config: parseScheduleConfig(row.schedule_config)
    };
    const summary = summarizeStationDay(sim, entries, {
      shiftCount: shiftsByKindDay.get(kindDay).size,
      // The live device status says nothing about past days
      outOfService: row.device_status === 'AOG' && toDateKey(row.log_date) === todayKey
    });
    summaries.set(key, { ...summary, entryCount: entries.length });
  }
  return summaries;
}

function summarizeTestShiftEntries(entries = [], {
  granularity = 'day', seriesStartStr = null, seriesEndStr = null, period = 'all',
  fillContinuous = undefined, todayKey = new Date().toISOString().slice(0, 10)
} = {}) {
  let totalActualMin = 0;
  let totalScheduledHours = 0;
  let activeSessions = 0;
  let readyCount = 0;
  let naCount = 0;

  const bySim = new Map();
  const byBucket = new Map();
  const byKind = new Map([
    ['TEST_PLACE', { kind: 'TEST_PLACE', label: STATION_KIND_META.TEST_PLACE.label, color: STATION_KIND_META.TEST_PLACE.color, scheduledHours: 0, actualHours: 0, sessions: 0 }],
    ['IOS_CONSOLE', { kind: 'IOS_CONSOLE', label: STATION_KIND_META.IOS_CONSOLE.label, color: STATION_KIND_META.IOS_CONSOLE.color, scheduledHours: 0, actualHours: 0, sessions: 0 }],
    ['PROC_DEVICE', { kind: 'PROC_DEVICE', label: STATION_KIND_META.PROC_DEVICE.label, color: STATION_KIND_META.PROC_DEVICE.color, scheduledHours: 0, actualHours: 0, sessions: 0 }]
  ]);

  // Scheduled hours belong to a device and a day, so they are shared out over that day's shifts
  const stationDays = groupByStationDay(entries, todayKey);

  for (const row of entries || []) {
    const kind = row.station_kind || 'TEST_PLACE';
    if (kind === 'FFS_BAY') continue;

    const usageSt = String(row.usage_status || 'READY').toUpperCase();
    const durMin = computeActualTestingMinutes(row);
    const actualH = durMin / 60;
    const day = stationDays.get(stationDayKey(row));
    const schedH = day.scheduledHours / day.entryCount;

    totalActualMin += durMin;
    totalScheduledHours += schedH;
    if (usageSt === 'IN_USE') activeSessions += 1;
    else if (usageSt === 'NA') naCount += 1;
    else readyCount += 1;

    const sid = Number(row.simulator_id);
    if (sid) {
      const prevSim = bySim.get(sid) || { actualMin: 0, scheduledHours: 0, sessions: 0, naCount: 0 };
      prevSim.actualMin += durMin;
      prevSim.scheduledHours += schedH;
      if (usageSt === 'IN_USE') prevSim.sessions += 1;
      if (usageSt === 'NA') prevSim.naCount += 1;
      bySim.set(sid, prevSim);
    }

    const kb = byKind.get(kind);
    if (kb) {
      kb.actualHours += actualH;
      kb.scheduledHours += schedH;
      if (usageSt === 'IN_USE') kb.sessions += 1;
    }

    const dateKey = bucketKeyForDateStr(row.log_date, granularity, row.sim_testing_start);
    if (dateKey) {
      const prevB = byBucket.get(dateKey) || { date: dateKey, scheduledHours: 0, actualHours: 0, sessions: 0 };
      prevB.actualHours += actualH;
      prevB.scheduledHours += schedH;
      if (usageSt === 'IN_USE') prevB.sessions += 1;
      byBucket.set(dateKey, prevB);
    }
  }

  const totalActualHours = Math.round((totalActualMin / 60) * 10) / 10;
  totalScheduledHours = Math.round(totalScheduledHours * 10) / 10;
  const utilizationPct = totalScheduledHours > 0
    ? Math.min(100, Math.round((totalActualHours / totalScheduledHours) * 100))
    : 0;

  let trend = [...byBucket.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((b) => ({
      date: b.date,
      scheduledHours: Math.round(b.scheduledHours * 10) / 10,
      actualHours: Math.round(b.actualHours * 10) / 10,
      sessions: b.sessions
    }));

  const shouldFill = fillContinuous !== undefined ? fillContinuous : (granularity === 'day' && period !== 'all');
  if (shouldFill && granularity === 'day' && seriesStartStr && seriesEndStr) {
    const bucketRows = [...byBucket.values()];
    const schedFill = fillContinuousBuckets(seriesStartStr, seriesEndStr, bucketRows, (r) => r.scheduledHours);
    const actFill = fillContinuousBuckets(seriesStartStr, seriesEndStr, bucketRows, (r) => r.actualHours);
    const sessFill = fillContinuousBuckets(seriesStartStr, seriesEndStr, bucketRows, (r) => r.sessions);
    trend = schedFill.dates.map((d, idx) => ({
      date: d,
      scheduledHours: Math.round(schedFill.values[idx] * 10) / 10,
      actualHours: Math.round(actFill.values[idx] * 10) / 10,
      sessions: Math.round(sessFill.values[idx])
    }));
  }

  const testingHoursByKind = [...byKind.values()].map((k) => ({
    ...k,
    scheduledHours: Math.round(k.scheduledHours * 10) / 10,
    actualHours: Math.round(k.actualHours * 10) / 10
  }));

  const shiftUsageBreakdown = [
    { status: 'IN_USE', count: activeSessions },
    { status: 'READY', count: readyCount },
    { status: 'NA', count: naCount }
  ];

  return {
    totalActualMin,
    totalActualHours,
    totalScheduledHours,
    utilizationPct,
    activeSessions,
    readyCount,
    naCount,
    bySim,
    trend,
    testingHoursByKind,
    shiftUsageBreakdown
  };
}

function buildSqlDateRange(col, from, to, prefix, replacements) {
  let sql = '';
  if (from) {
    replacements[`${prefix}From`] = from;
    sql += ` AND ${col} >= :${prefix}From`;
  }
  if (to) {
    replacements[`${prefix}To`] = to;
    sql += ` AND ${col} <= :${prefix}To`;
  }
  return sql;
}

async function fetchWindowSnapshotKpis(from, to, stationKind = null) {
  const replacements = {};
  if (stationKind) replacements.kpiStationKind = stationKind;
  const opsRange = buildSqlDateRange('start_date', from, to, 'ops', replacements);
  const maintRange = buildSqlDateRange('mr.scheduled_date', from, to, 'maint', replacements);
  const stockRange = buildSqlDateRange('movement_date', from, to, 'stock', replacements);
  const taskRange = buildSqlDateRange('created_at', from, to, 'task', replacements);
  const shiftRange = buildSqlDateRange('s.date', from ? toDateKey(from) : null, to ? toDateKey(to) : null, 'shift', replacements);

  const testShiftRange = buildSqlDateRange('dl.log_date', from ? toDateKey(from) : null, to ? toDateKey(to) : null, 'tsh', replacements);
  const maintKindJoin = stationKind ? 'JOIN simulators s ON mr.simulator_id = s.id' : '';
  const maintKindWhere = stationKind ? 'AND s.station_kind = :kpiStationKind' : '';
  const simKindWhere = stationKind ? "station_kind = :kpiStationKind" : "station_kind != 'FFS_BAY'";
  const entryKindWhere = stationKind ? "s.station_kind = :kpiStationKind" : "s.station_kind != 'FFS_BAY'";

  const [[opsRows], [maintRows], [stockRows], [taskRows], [shiftRows], [assetRows], [testDevRows], [testEntryRows]] = await Promise.all([
    sequelize.query(
      `SELECT
         COUNT(*) AS totalOps,
         SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completedOps,
         SUM(CASE WHEN status IN ('PLANNED', 'IN_PROGRESS', 'ON_HOLD') AND end_date IS NOT NULL AND end_date < NOW() THEN 1 ELSE 0 END) AS overdueOps
       FROM operations WHERE 1=1 ${opsRange}`,
      { replacements }
    ),
    sequelize.query(
      `SELECT
         COUNT(*) AS totalRecords,
         SUM(CASE WHEN mr.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completedRecords,
         COALESCE(SUM(mr.cost), 0) AS totalCost,
         COALESCE(SUM(mr.downtime_hours), 0) AS totalDowntime,
         COALESCE(AVG(mr.downtime_hours), 0) AS avgDowntime
       FROM maintenance_records mr ${maintKindJoin}
       WHERE mr.deleted_at IS NULL ${maintRange} ${maintKindWhere}`,
      { replacements }
    ),
    sequelize.query(
      `SELECT
         COALESCE(SUM(CASE WHEN type IN ('IN', 'RETURN') THEN quantity ELSE 0 END), 0) AS stockIn,
         COALESCE(SUM(CASE WHEN type = 'OUT' THEN quantity ELSE 0 END), 0) AS stockOut,
         COUNT(*) AS totalMoves
       FROM stock_movements WHERE 1=1 ${stockRange}`,
      { replacements }
    ),
    sequelize.query(
       `SELECT
          COUNT(*) AS totalTasks,
          SUM(CASE WHEN status = 'DONE' THEN 1 ELSE 0 END) AS completedTasks,
          SUM(CASE WHEN status IN ('TODO', 'IN_PROGRESS', 'REVIEW', 'OVERDUE') AND due_date IS NOT NULL AND due_date < NOW() THEN 1 ELSE 0 END) AS overdueTasks
        FROM tasks WHERE is_private = 0 ${taskRange}`,
      { replacements }
    ),
    sequelize.query(
      `SELECT
         COUNT(s.id) AS totalShifts,
         SUM(CASE WHEN s.status != 'ON_LEAVE' AND COALESCE(st.category, 'WORK') = 'WORK' THEN 1 ELSE 0 END) AS workShifts,
         SUM(CASE WHEN s.status = 'ABSENT' THEN 1 ELSE 0 END) AS totalAbsences
       FROM shifts s
       LEFT JOIN shift_types st ON s.shift_type_id = st.id
       WHERE s.deleted_at IS NULL ${shiftRange}`,
      { replacements }
    ),
    sequelize.query(
      `SELECT
         COUNT(*) AS totalAssets,
         SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS activeAssets,
         SUM(CASE WHEN status = 'UNDER_MAINTENANCE' THEN 1 ELSE 0 END) AS maintAssets
       FROM assets WHERE status != 'RETIRED'`
    ),
    sequelize.query(
      `SELECT
         COUNT(*) AS totalDevices,
         SUM(CASE WHEN status != 'AOG' THEN 1 ELSE 0 END) AS operationalDevices
       FROM simulators WHERE ${simKindWhere}`,
      { replacements }
    ).catch(() => [[{ totalDevices: 0, operationalDevices: 0 }]]),
    sequelize.query(
      `SELECT e.simulator_id, e.sim_testing_start, e.sim_testing_end, e.usage_status,
              ds.shift_number, dl.log_date, s.station_kind, s.status AS device_status, s.daily_available_hours, s.schedule_config
       FROM simulator_shift_entries e
       JOIN simulator_daily_shifts ds ON e.shift_id = ds.id
       JOIN simulator_daily_logs dl ON ds.daily_log_id = dl.id
       JOIN simulators s ON e.simulator_id = s.id
       WHERE ${entryKindWhere} ${testShiftRange}`,
      { replacements }
    ).catch(() => [[]])
  ]);

  const ops = opsRows[0] || {};
  const maint = maintRows[0] || {};
  const stock = stockRows[0] || {};
  const task = taskRows[0] || {};
  const shift = shiftRows[0] || {};
  const asset = assetRows[0] || {};
  const testDev = testDevRows[0] || {};
  const testShiftSummary = summarizeTestShiftEntries(testEntryRows);

  const totalOperations = Number(ops.totalOps) || 0;
  const completedOperations = Number(ops.completedOps) || 0;
  const overdueOperations = Number(ops.overdueOps) || 0;

  const totalTasks = Number(task.totalTasks) || 0;
  const completedTasks = Number(task.completedTasks) || 0;
  const overdueTasks = Number(task.overdueTasks) || 0;

  const workShifts = Number(shift.workShifts ?? shift.totalShifts) || 0;
  const totalAbsences = Number(shift.totalAbsences) || 0;

  const totalAssets = Number(asset.totalAssets) || 0;
  const activeAssets = Number(asset.activeAssets) || 0;

  const totalTestDevices = Number(testDev.totalDevices) || 0;
  const operationalTestDevices = Number(testDev.operationalDevices) || 0;

  const stockIn = Number(stock.stockIn) || 0;
  const stockOut = Number(stock.stockOut) || 0;

  return {
    totalOperations,
    completedOperations,
    overdueOperations,
    operationCompletionRate: totalOperations > 0 ? Math.round((completedOperations / totalOperations) * 100) : 0,
    scheduledTestingHours: testShiftSummary.totalScheduledHours,
    actualTestingHours: testShiftSummary.totalActualHours,
    testingUtilizationPct: testShiftSummary.utilizationPct,
    activeTestSessions: testShiftSummary.activeSessions,
    totalTestDevices,
    operationalTestDevices,
    deviceReadinessPct: totalTestDevices > 0 ? Math.round((operationalTestDevices / totalTestDevices) * 100) : 100,
    totalMaintenanceRecords: Number(maint.totalRecords) || 0,
    completedMaintenanceRecords: Number(maint.completedRecords) || 0,
    totalMaintenanceCost: Number(maint.totalCost) || 0,
    totalDowntimeHours: Math.round((Number(maint.totalDowntime) || 0) * 10) / 10,
    avgDowntimeHours: Math.round((Number(maint.avgDowntime) || 0) * 10) / 10,
    totalAssets,
    activeAssets,
    fleetReadinessPct: totalAssets > 0 ? Math.round((activeAssets / totalAssets) * 100) : 100,
    stockIn,
    stockOut,
    totalMovements: Number(stock.totalMoves) || 0,
    netStockFlow: stockIn - stockOut,
    totalTasks,
    completedTasks,
    overdueTasks,
    taskCompletionRate: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
    workShifts,
    totalAbsences,
    shiftAttendanceRate: workShifts > 0 ? Math.round(((workShifts - totalAbsences) / workShifts) * 100) : 100
  };
}

// ── Consolidated Operational Intelligence Overview ──────────────────────────
router.get('/overview', parseDateFilter, async (req, res, next) => {
  try {
    const now = new Date();
    const granularity = parseGranularity(req.query.granularity);
    const stationKind = parseStationKindFilter(req.query.station_kind);
    const window = resolveAnalyticsWindow(req.dateRange, req.query.period, now);

    const replacements = {
      seriesStart: window.seriesStartDate,
      seriesEnd: window.seriesEndDate,
      seriesStartStr: window.seriesStartStr,
      seriesEndStr: window.seriesEndStr
    };
    if (stationKind) replacements.ovStationKind = stationKind;

    const opsJoinCond = [];
    if (window.from) {
      replacements.winFrom = window.from;
      opsJoinCond.push('o.start_date >= :winFrom');
    }
    if (window.to) {
      replacements.winTo = window.to;
      opsJoinCond.push('o.start_date <= :winTo');
    }
    const opsJoinSql = opsJoinCond.length ? `AND ${opsJoinCond.join(' AND ')}` : '';
    const opsWhereSql = buildSqlDateRange('o.start_date', window.from, window.to, 'oWin', replacements);
    const maintWhereSql = buildSqlDateRange('mr.scheduled_date', window.from, window.to, 'mWin', replacements);
    const topAssetWhereSql = buildSqlDateRange('mr.scheduled_date', window.from, window.to, 'taWin', replacements);
    const stockWhereSql = buildSqlDateRange('movement_date', window.from, window.to, 'stWin', replacements);
    const taskWhereSql = buildSqlDateRange('created_at', window.from, window.to, 'tkWin', replacements);
    const isAllTime = window.period === 'all';
    const ovMaintKindJoin = stationKind ? 'JOIN simulators s ON mr.simulator_id = s.id' : '';
    const ovMaintKindCond = stationKind ? 'AND s.station_kind = :ovStationKind' : '';
    const ovTshRangeSql = buildSqlDateRange(
      'dl.log_date',
      window.from ? toDateKey(window.from) : null,
      window.to ? toDateKey(window.to) : null,
      'ovTsh',
      replacements
    );

    const [
      kpis,
      prevKpis,
      [opsByType],
      [opsByStatus],
      [maintRawRows],
      [topAssetsRaw],
      [opsSeriesRows],
      [maintSeriesRows],
      [taskSeriesRows],
      [stockDailyRows],
      [stockByTypeRows],
      [taskCadenceRows],
      [shiftCoverageRows],
      [peakRows],
      [testShiftEntryRows]
    ] = await Promise.all([
      fetchWindowSnapshotKpis(window.from, window.to, stationKind),
      window.hasComparison ? fetchWindowSnapshotKpis(window.prevFrom, window.prevTo, stationKind) : Promise.resolve(null),

      sequelize.query(
        `SELECT
           ot.id AS type_id,
           ot.name AS type,
           COALESCE(ot.color, '#1565C0') AS color,
           COUNT(o.id) AS count,
           SUM(CASE WHEN o.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed,
           SUM(CASE WHEN o.status = 'IN_PROGRESS' THEN 1 ELSE 0 END) AS in_progress,
           SUM(CASE WHEN o.status = 'PLANNED' THEN 1 ELSE 0 END) AS planned,
           COALESCE(SUM(CASE WHEN COALESCE(o.actual_end_date, o.end_date) IS NOT NULL
             THEN GREATEST(0, TIMESTAMPDIFF(MINUTE, o.start_date, COALESCE(o.actual_end_date, o.end_date)))
             ELSE 0 END), 0) AS total_minutes
         FROM operation_types ot
         LEFT JOIN operations o ON o.type_id = ot.id ${opsJoinSql}
         GROUP BY ot.id, ot.name, ot.color
         ORDER BY count DESC`,
        { replacements }
      ),
      sequelize.query(
        `SELECT o.status, COUNT(*) AS count
         FROM operations o
         WHERE 1=1 ${opsWhereSql}
         GROUP BY o.status`,
        { replacements }
      ),
      sequelize.query(
        `SELECT
           mr.type,
           mr.status,
           COUNT(*) AS count,
           COALESCE(SUM(mr.downtime_hours), 0) AS total_downtime,
           COALESCE(AVG(mr.downtime_hours), 0) AS avg_downtime,
           COALESCE(SUM(mr.cost), 0) AS total_cost
         FROM maintenance_records mr ${ovMaintKindJoin}
         WHERE mr.deleted_at IS NULL ${maintWhereSql} ${ovMaintKindCond}
         GROUP BY mr.type, mr.status
         ORDER BY count DESC`,
        { replacements }
      ),
      sequelize.query(
        `SELECT
           COALESCE(a.id, sim.id) AS id,
           COALESCE(a.name, CONCAT(sim.bay_code, ' · ', sim.name)) AS name,
           COALESCE(a.serial_number, sim.code) AS serial_number,
           COALESCE(ac.name, sim.station_kind) AS category_name,
           COUNT(mr.id) AS records_count,
           COALESCE(SUM(mr.cost), 0) AS total_cost,
           COALESCE(SUM(mr.downtime_hours), 0) AS total_downtime
         FROM maintenance_records mr
         LEFT JOIN assets a ON mr.asset_id = a.id
         LEFT JOIN asset_categories ac ON a.category_id = ac.id
         LEFT JOIN simulators sim ON mr.simulator_id = sim.id
         WHERE mr.deleted_at IS NULL
           AND (mr.asset_id IS NOT NULL OR mr.simulator_id IS NOT NULL)
           ${topAssetWhereSql}
           ${stationKind ? 'AND sim.station_kind = :ovStationKind' : ''}
         GROUP BY a.id, sim.id, a.name, a.serial_number, ac.name, sim.bay_code, sim.name, sim.code, sim.station_kind
         ORDER BY total_cost DESC, total_downtime DESC, records_count DESC
         LIMIT 6`,
        { replacements }
      ),

      sequelize.query(
        `SELECT DATE(start_date) AS date, COUNT(*) AS count
         FROM operations
         WHERE ${isAllTime ? '1=1' : 'start_date BETWEEN :seriesStart AND :seriesEnd'}
         GROUP BY DATE(start_date)
         ORDER BY date ASC`,
        { replacements }
      ),
      sequelize.query(
        `SELECT DATE(mr.scheduled_date) AS date, COUNT(*) AS count
         FROM maintenance_records mr ${ovMaintKindJoin}
         WHERE mr.deleted_at IS NULL ${ovMaintKindCond} ${isAllTime ? '' : 'AND mr.scheduled_date BETWEEN :seriesStart AND :seriesEnd'}
         GROUP BY DATE(mr.scheduled_date)
         ORDER BY date ASC`,
        { replacements }
      ),
      sequelize.query(
        `SELECT DATE(created_at) AS date, COUNT(*) AS count
         FROM tasks
         WHERE is_private = 0 ${isAllTime ? '' : 'AND created_at BETWEEN :seriesStart AND :seriesEnd'}
         GROUP BY DATE(created_at)
         ORDER BY date ASC`,
        { replacements }
      ),

      sequelize.query(
        `SELECT DATE(movement_date) AS date, type, COALESCE(SUM(quantity), 0) AS total_qty, COUNT(*) AS count
         FROM stock_movements
         WHERE ${isAllTime ? '1=1' : 'movement_date BETWEEN :seriesStart AND :seriesEnd'}
         GROUP BY DATE(movement_date), type
         ORDER BY date ASC`,
        { replacements }
      ),
      sequelize.query(
        `SELECT type, COUNT(*) AS moves, COALESCE(SUM(quantity), 0) AS total_qty
         FROM stock_movements
         WHERE 1=1 ${stockWhereSql}
         GROUP BY type`,
        { replacements }
      ),

      sequelize.query(
        `SELECT
           interval_type,
           status,
           COUNT(*) AS count,
           COALESCE(AVG(CASE WHEN completed_at IS NOT NULL THEN TIMESTAMPDIFF(HOUR, created_at, completed_at) ELSE NULL END), 0) AS avg_completion_hours
         FROM tasks
         WHERE is_private = 0 ${taskWhereSql}
         GROUP BY interval_type, status
         ORDER BY interval_type`,
        { replacements }
      ),

      sequelize.query(
        `SELECT
           s.date,
           st.name AS shift_name,
           COALESCE(st.color, '#1565C0') AS color,
           COUNT(s.id) AS employees,
           SUM(CASE WHEN s.status = 'ABSENT' THEN 1 ELSE 0 END) AS absences
         FROM shifts s
         JOIN shift_types st ON s.shift_type_id = st.id
         WHERE s.deleted_at IS NULL
           AND s.status != 'ON_LEAVE'
           AND COALESCE(st.category, 'WORK') = 'WORK'
           ${isAllTime ? '' : 'AND s.date BETWEEN :seriesStartStr AND :seriesEndStr'}
         GROUP BY s.date, st.id, st.name, st.color
         ORDER BY s.date ASC`,
        { replacements }
      ),

      sequelize.query(
        `SELECT DAYNAME(o.start_date) AS dayName, HOUR(o.start_date) AS hour, COUNT(*) AS count
         FROM operations o
         WHERE 1=1 ${opsWhereSql}
         GROUP BY DAYNAME(o.start_date), HOUR(o.start_date)
         ORDER BY count DESC
         LIMIT 1`,
        { replacements }
      ),

      sequelize.query(
        `SELECT e.simulator_id, e.sim_testing_start, e.sim_testing_end, e.usage_status,
                ds.shift_number, dl.log_date, s.station_kind, s.status AS device_status, s.daily_available_hours, s.schedule_config
         FROM simulator_shift_entries e
         JOIN simulator_daily_shifts ds ON e.shift_id = ds.id
         JOIN simulator_daily_logs dl ON ds.daily_log_id = dl.id
         JOIN simulators s ON e.simulator_id = s.id
         WHERE ${stationKind ? 's.station_kind = :ovStationKind' : "s.station_kind != 'FFS_BAY'"}
           ${ovTshRangeSql}`,
        { replacements }
      ).catch(() => [[]])
    ]);

    const deltas = prevKpis ? {
      totalOperations: computePeriodDelta(kpis.totalOperations, prevKpis.totalOperations),
      operationCompletionRate: kpis.operationCompletionRate - prevKpis.operationCompletionRate,
      actualTestingHours: computePeriodDelta(kpis.actualTestingHours, prevKpis.actualTestingHours),
      scheduledTestingHours: computePeriodDelta(kpis.scheduledTestingHours, prevKpis.scheduledTestingHours),
      testingUtilizationPct: kpis.testingUtilizationPct - prevKpis.testingUtilizationPct,
      totalMaintenanceCost: computePeriodDelta(kpis.totalMaintenanceCost, prevKpis.totalMaintenanceCost),
      totalDowntimeHours: computePeriodDelta(kpis.totalDowntimeHours, prevKpis.totalDowntimeHours),
      netStockFlow: computePeriodDelta(kpis.netStockFlow, prevKpis.netStockFlow),
      taskCompletionRate: kpis.taskCompletionRate - prevKpis.taskCompletionRate,
      shiftAttendanceRate: kpis.shiftAttendanceRate - prevKpis.shiftAttendanceRate
    } : null;

    const activityRange = resolveEffectiveSeriesRange(window, [opsSeriesRows, maintSeriesRows, taskSeriesRows, testShiftEntryRows]);
    const stockRange = resolveEffectiveSeriesRange(window, [stockDailyRows]);
    const shiftRange = resolveEffectiveSeriesRange(window, [shiftCoverageRows]);

    const overviewTesting = summarizeTestShiftEntries(testShiftEntryRows, {
      granularity: 'day',
      seriesStartStr: activityRange.seriesStartStr,
      seriesEndStr: activityRange.seriesEndStr,
      period: window.period,
      fillContinuous: true
    });

    const opsBuckets = fillContinuousBuckets(activityRange.seriesStartStr, activityRange.seriesEndStr, opsSeriesRows);
    const maintBuckets = fillContinuousBuckets(activityRange.seriesStartStr, activityRange.seriesEndStr, maintSeriesRows);
    const taskBuckets = fillContinuousBuckets(activityRange.seriesStartStr, activityRange.seriesEndStr, taskSeriesRows);

    const stockInFilled = fillContinuousBuckets(
      stockRange.seriesStartStr,
      stockRange.seriesEndStr,
      stockDailyRows.filter((r) => r.type === 'IN' || r.type === 'RETURN'),
      (r) => Number(r.total_qty) || 0
    );
    const stockOutFilled = fillContinuousBuckets(
      stockRange.seriesStartStr,
      stockRange.seriesEndStr,
      stockDailyRows.filter((r) => r.type === 'OUT'),
      (r) => Number(r.total_qty) || 0
    );

    const shiftTypeMeta = new Map();
    for (const r of shiftCoverageRows) {
      if (r.shift_name && !shiftTypeMeta.has(r.shift_name)) {
        shiftTypeMeta.set(r.shift_name, r.color || '#1565C0');
      }
    }
    const shiftSeries = Array.from(shiftTypeMeta.entries()).map(([name, color]) => {
      const filled = fillContinuousBuckets(
        shiftRange.seriesStartStr,
        shiftRange.seriesEndStr,
        shiftCoverageRows.filter((r) => r.shift_name === name),
        (r) => Number(r.employees) || 0
      );
      return { name, color, data: filled.values };
    });
    const shiftAbsenceFilled = fillContinuousBuckets(
      shiftRange.seriesStartStr,
      shiftRange.seriesEndStr,
      shiftCoverageRows,
      (r) => Number(r.absences) || 0
    );

    const maintSummary = aggregateMaintenanceSummary(maintRawRows);
    const taskCadence = aggregateTaskCadence(taskCadenceRows);
    const topAssets = topAssetsRaw.map((a) => ({
      id: a.id,
      name: a.name,
      serial_number: a.serial_number,
      category_name: a.category_name || null,
      records_count: Number(a.records_count) || 0,
      total_cost: Math.round((Number(a.total_cost) || 0) * 100) / 100,
      total_downtime: Math.round((Number(a.total_downtime) || 0) * 100) / 100
    }));

    const peakData = peakRows[0] || {};
    const peak = {
      dayName: peakData.dayName || 'N/A',
      hour: peakData.hour !== undefined && peakData.hour !== null ? Number(peakData.hour) : null,
      peakHourFormatted: formatPeakHour(peakData.hour),
      count: Number(peakData.count) || 0
    };

    const insights = buildExecutiveInsights({
      testingHoursByKind: overviewTesting.testingHoursByKind,
      opsByType,
      maintSummary,
      topAssets,
      kpis,
      peak
    });

    res.json({
      success: true,
      data: {
        generatedAt: now.toISOString(),
        period: window.period,
        granularity,
        hasComparison: window.hasComparison,
        seriesStartDate: window.seriesStartStr,
        seriesEndDate: window.seriesEndStr,
        kpis,
        deltas,
        insights,
        opsByType: opsByType.map((r) => ({
          type_id: r.type_id,
          type: r.type,
          color: r.color,
          count: Number(r.count) || 0,
          completed: Number(r.completed) || 0,
          in_progress: Number(r.in_progress) || 0,
          planned: Number(r.planned) || 0,
          total_minutes: Number(r.total_minutes) || 0
        })),
        opsByStatus: opsByStatus.map((r) => ({
          status: r.status,
          count: Number(r.count) || 0
        })),
        activityTrend: {
          dates: opsBuckets.dates,
          operations: opsBuckets.values,
          testSessions: overviewTesting.trend.map((t) => t.sessions),
          testingHours: overviewTesting.trend.map((t) => t.actualHours),
          maintenance: maintBuckets.values,
          tasks: taskBuckets.values
        },
        testingHoursTrend: {
          dates: overviewTesting.trend.map((t) => t.date),
          scheduledHours: overviewTesting.trend.map((t) => t.scheduledHours),
          actualHours: overviewTesting.trend.map((t) => t.actualHours),
          sessions: overviewTesting.trend.map((t) => t.sessions)
        },
        testingHoursByKind: overviewTesting.testingHoursByKind,
        shiftUsageBreakdown: overviewTesting.shiftUsageBreakdown,
        maintSummary,
        topAssets,
        stockFlow: {
          dates: stockInFilled.dates,
          in: stockInFilled.values,
          out: stockOutFilled.values
        },
        stockByType: stockByTypeRows.map((r) => ({
          type: r.type,
          moves: Number(r.moves) || 0,
          total_qty: Number(r.total_qty) || 0
        })),
        shiftCoverage: {
          dates: shiftAbsenceFilled.dates,
          series: shiftSeries,
          absences: shiftAbsenceFilled.values
        },
        taskCadence,
        peak
      }
    });
  } catch (err) { next(err); }
});

// ── Detailed Operations Metrics (Used by Operations Deep-Dive) ──────────────
router.get('/operations-metrics', requireSectionAccess('analytics'), parseDateFilter, async (req, res, next) => {
  try {
    const now = new Date();
    const granularity = parseGranularity(req.query.granularity);
    const stationKind = parseStationKindFilter(req.query.station_kind);
    const window = resolveAnalyticsWindow(req.dateRange, req.query.period, now);

    const replacements = {};
    if (stationKind) replacements.omStationKind = stationKind;
    const dateFilter = buildSqlDateRange('o.start_date', window.from, window.to, 'op', replacements);

    const durationExpr = `GREATEST(0, TIMESTAMPDIFF(MINUTE, o.start_date, COALESCE(o.actual_end_date, o.end_date)))`;
    const hasEndExpr = `COALESCE(o.actual_end_date, o.end_date) IS NOT NULL`;

    const metricsQuery = `
      SELECT
        COUNT(*) AS totalOperations,
        COALESCE(SUM(CASE WHEN ${hasEndExpr} THEN ${durationExpr} ELSE 0 END), 0) AS totalMinutes,
        COALESCE(AVG(CASE WHEN ${hasEndExpr} THEN ${durationExpr} ELSE NULL END), 0) AS avgDuration,
        COALESCE(MAX(CASE WHEN ${hasEndExpr} THEN ${durationExpr} ELSE NULL END), 0) AS maxDuration,
        COALESCE(MIN(CASE WHEN ${hasEndExpr} THEN ${durationExpr} ELSE NULL END), 0) AS minDuration,
        SUM(CASE WHEN o.status IN ('PLANNED', 'IN_PROGRESS', 'ON_HOLD') AND o.end_date IS NOT NULL AND o.end_date < NOW() THEN 1 ELSE 0 END) AS overdueCount,
        CASE WHEN COUNT(*) > 0
          THEN ROUND((SUM(CASE WHEN o.status = 'COMPLETED' THEN 1 ELSE 0 END) / COUNT(*)) * 100, 1)
          ELSE 0
        END AS completionRate
      FROM operations o
      WHERE 1=1 ${dateFilter}
    `;

    let selectExpr = 'DATE(o.start_date)';
    let groupExpr = 'DATE(o.start_date)';

    if (granularity === 'hour') {
      selectExpr = "DATE_FORMAT(o.start_date, '%Y-%m-%d %H:00:00')";
      groupExpr = "DATE_FORMAT(o.start_date, '%Y-%m-%d %H:00:00')";
    } else if (granularity === 'week') {
      selectExpr = "DATE_FORMAT(DATE_SUB(o.start_date, INTERVAL WEEKDAY(o.start_date) DAY), '%Y-%m-%d')";
      groupExpr = selectExpr;
    } else if (granularity === 'month') {
      selectExpr = "DATE_FORMAT(o.start_date, '%Y-%m-01')";
      groupExpr = selectExpr;
    }

    const trendQuery = `
      SELECT
        ${selectExpr} AS date,
        COUNT(*) AS count,
        COALESCE(AVG(CASE WHEN ${hasEndExpr} THEN ${durationExpr} ELSE NULL END), 0) AS avgDuration
      FROM operations o
      WHERE 1=1 ${dateFilter}
      GROUP BY ${groupExpr}
      ORDER BY date ASC
    `;

    const timeDistQuery = `
      SELECT
        ot.name AS type,
        COALESCE(ot.color, '#1565C0') AS color,
        COUNT(*) AS count,
        COALESCE(SUM(CASE WHEN ${hasEndExpr} THEN ${durationExpr} ELSE 0 END), 0) AS totalMinutes
      FROM operations o
      JOIN operation_types ot ON o.type_id = ot.id
      WHERE 1=1 ${dateFilter}
      GROUP BY ot.id, ot.name, ot.color
      ORDER BY totalMinutes DESC, count DESC
    `;

    const statusQuery = `
      SELECT o.status, COUNT(*) AS count
      FROM operations o
      WHERE 1=1 ${dateFilter}
      GROUP BY o.status
    `;

    const peakQuery = `
      SELECT DAYNAME(o.start_date) AS dayName, HOUR(o.start_date) AS hour, COUNT(*) AS count
      FROM operations o
      WHERE 1=1 ${dateFilter}
      GROUP BY DAYNAME(o.start_date), HOUR(o.start_date)
      ORDER BY count DESC
      LIMIT 1
    `;

    const [[metricsRows], [rawTrendRows], [timeDistRows], [statusRows], [peakRows]] = await Promise.all([
      sequelize.query(metricsQuery, { replacements }),
      sequelize.query(trendQuery, { replacements }),
      sequelize.query(timeDistQuery, { replacements }),
      sequelize.query(statusQuery, { replacements }),
      sequelize.query(peakQuery, { replacements })
    ]);

    const m = metricsRows[0] || {};
    const totalOps = Number(m.totalOperations) || 0;
    const overdueCount = Number(m.overdueCount) || 0;
    const totalMinutes = Number(m.totalMinutes) || 0;

    const metrics = {
      totalOperations: totalOps,
      totalMinutes,
      totalHours: Math.floor(totalMinutes / 60),
      remainingMinutes: totalMinutes % 60,
      avgDuration: Math.round(Number(m.avgDuration) || 0),
      maxDuration: Math.round(Number(m.maxDuration) || 0),
      minDuration: Math.round(Number(m.minDuration) || 0),
      overdueCount,
      overdueRate: totalOps > 0 ? Math.round((overdueCount / totalOps) * 100) : 0,
      completionRate: Number(m.completionRate) || 0
    };

    // For day granularity over a bounded period, fill gaps continuously
    let trend = rawTrendRows.map((r) => ({
      date: r.date instanceof Date ? toDateKey(r.date) : String(r.date),
      count: Number(r.count) || 0,
      avgDuration: Math.round(Number(r.avgDuration) || 0)
    }));

    if (granularity === 'day' && window.period !== 'all') {
      const countFill = fillContinuousBuckets(window.seriesStartStr, window.seriesEndStr, rawTrendRows, (r) => Number(r.count) || 0);
      const avgFill = fillContinuousBuckets(window.seriesStartStr, window.seriesEndStr, rawTrendRows, (r) => Number(r.avgDuration) || 0);
      trend = countFill.dates.map((d, idx) => ({
        date: d,
        count: countFill.values[idx],
        avgDuration: Math.round(avgFill.values[idx])
      }));
    }

    const peakData = peakRows[0] || {};
    const peakHourVal = peakData.hour !== undefined && peakData.hour !== null ? Number(peakData.hour) : null;

    const simScorecardQuery = `
      SELECT
        s.id AS simulator_id,
        s.code AS simulator_code,
        s.name AS simulator_name,
        s.bay_code,
        s.station_kind,
        s.scheduling_mode,
        s.aircraft_type,
        s.status AS bay_status,
        s.daily_available_hours,
        s.schedule_config,
        COUNT(o.id) AS sortie_count,
        COALESCE(SUM(COALESCE(o.scheduled_hours, CASE WHEN ${hasEndExpr} THEN ${durationExpr} / 60 ELSE 0 END)), 0) AS scheduled_hours,
        COALESCE(SUM(COALESCE(o.actual_flight_hours, CASE WHEN o.status = 'COMPLETED' AND ${hasEndExpr} THEN ${durationExpr} / 60 ELSE 0 END)), 0) AS actual_hours,
        COALESCE(SUM(COALESCE(o.lost_training_minutes, 0)), 0) AS lost_minutes
      FROM simulators s
      LEFT JOIN operations o ON o.simulator_id = s.id AND o.status != 'CANCELLED' ${dateFilter}
      WHERE ${stationKind ? 's.station_kind = :omStationKind' : "s.station_kind != 'FFS_BAY'"}
      GROUP BY s.id, s.code, s.name, s.bay_code, s.station_kind, s.scheduling_mode, s.aircraft_type, s.status, s.daily_available_hours, s.schedule_config
      ORDER BY FIELD(s.station_kind, 'TEST_PLACE', 'IOS_CONSOLE', 'PROC_DEVICE') ASC, s.sort_order ASC, s.bay_code ASC
    `;

    const shiftRangeCond = buildSqlDateRange('dl.log_date', window.from ? toDateKey(window.from) : null, window.to ? toDateKey(window.to) : null, 'sh', replacements);
    const shiftEntriesQuery = `
      SELECT e.simulator_id, e.sim_testing_start, e.sim_testing_end, e.usage_status,
             ds.shift_number, dl.log_date, s.station_kind, s.status AS device_status, s.daily_available_hours, s.schedule_config
      FROM simulator_shift_entries e
      JOIN simulator_daily_shifts ds ON e.shift_id = ds.id
      JOIN simulator_daily_logs dl ON ds.daily_log_id = dl.id
      JOIN simulators s ON e.simulator_id = s.id
      WHERE ${stationKind ? 's.station_kind = :omStationKind' : "s.station_kind != 'FFS_BAY'"} ${shiftRangeCond}
    `;

    const maintRelCond = buildSqlDateRange('mr.scheduled_date', window.from, window.to, 'mrRel', replacements);
    const omMaintKindJoin = stationKind ? 'JOIN simulators s ON mr.simulator_id = s.id' : '';
    const omMaintKindCond = stationKind ? 'AND s.station_kind = :omStationKind' : '';
    const maintReliabilityQuery = `
      SELECT mr.id, mr.simulator_id, mr.type, mr.status, mr.severity, mr.is_snag, mr.subsystem_code, mr.downtime_hours, mr.lost_training_hours, mr.mel_category, mr.mel_expiry_date
      FROM maintenance_records mr ${omMaintKindJoin}
      WHERE mr.deleted_at IS NULL ${omMaintKindCond} ${maintRelCond}
    `;

    const snagsBySubsystemQuery = `
      SELECT
        COALESCE(mr.subsystem_code, 'GENERAL') AS subsystem,
        COUNT(*) AS count,
        SUM(CASE WHEN mr.severity = 'AOG' THEN 1 ELSE 0 END) AS aog_count,
        COALESCE(SUM(COALESCE(mr.lost_training_hours, 0)), 0) AS lost_hours
      FROM maintenance_records mr ${omMaintKindJoin}
      WHERE mr.deleted_at IS NULL AND (mr.simulator_id IS NOT NULL OR mr.is_snag = 1) ${omMaintKindCond} ${maintRelCond}
      GROUP BY COALESCE(mr.subsystem_code, 'GENERAL')
      ORDER BY count DESC
      LIMIT 8
    `;

    const hoursByCustomerQuery = `
      SELECT
        COALESCE(NULLIF(TRIM(o.customer_operator), ''), 'Internal / Unassigned') AS customer,
        COUNT(*) AS sorties,
        COALESCE(SUM(COALESCE(o.scheduled_hours, CASE WHEN ${hasEndExpr} THEN ${durationExpr} / 60 ELSE 0 END)), 0) AS scheduled_hours,
        COALESCE(SUM(COALESCE(o.lost_training_minutes, 0)), 0) AS lost_minutes
      FROM operations o
      WHERE o.status != 'CANCELLED' ${dateFilter}
      GROUP BY COALESCE(NULLIF(TRIM(o.customer_operator), ''), 'Internal / Unassigned')
      ORDER BY scheduled_hours DESC, sorties DESC
      LIMIT 8
    `;

    const [[simScorecardRows], [snagSubRows], [custRows], [shiftEntriesRows], [maintRelRows]] = await Promise.all([
      sequelize.query(simScorecardQuery, { replacements }).catch(() => [[]]),
      sequelize.query(snagsBySubsystemQuery, { replacements }).catch(() => [[]]),
      sequelize.query(hoursByCustomerQuery, { replacements }).catch(() => [[]]),
      sequelize.query(shiftEntriesQuery, { replacements }).catch(() => [[]]),
      sequelize.query(maintReliabilityQuery, { replacements }).catch(() => [[]])
    ]);

    const downtimeBySim = new Map();
    let totalMaintDowntimeHours = 0;
    for (const mr of maintRelRows) {
      const dt = Number(mr.downtime_hours) || 0;
      totalMaintDowntimeHours += dt;
      const sid = Number(mr.simulator_id);
      if (sid && dt > 0) {
        downtimeBySim.set(sid, (downtimeBySim.get(sid) || 0) + dt);
      }
    }

    const testingSummary = summarizeTestShiftEntries(shiftEntriesRows, {
      granularity,
      seriesStartStr: window.seriesStartStr,
      seriesEndStr: window.seriesEndStr,
      period: window.period
    });
    const shiftMinBySim = new Map();
    for (const [sid, sData] of testingSummary.bySim.entries()) {
      shiftMinBySim.set(sid, sData.actualMin);
    }
    const totalShiftMin = testingSummary.totalActualMin;

    const bySimulator = simScorecardRows.map((r) => {
      const simId = Number(r.simulator_id);
      const schedH = Math.round((Number(r.scheduled_hours) || 0) * 10) / 10;
      const actualH = Math.round((Number(r.actual_hours) || 0) * 10) / 10;
      const simShiftStats = testingSummary.bySim.get(simId) || { actualMin: 0, scheduledHours: 0, sessions: 0, naCount: 0 };
      const shiftH = Math.round((simShiftStats.actualMin / 60) * 10) / 10;
      const schedTestingH = Math.round(simShiftStats.scheduledHours * 10) / 10;
      const testingUtilPct = schedTestingH > 0 ? Math.min(100, Math.round((shiftH / schedTestingH) * 100)) : 0;
      const simDowntimeH = Math.round((downtimeBySim.get(simId) || 0) * 10) / 10;
      const availabilityPct = schedTestingH > 0
        ? Math.max(0, Math.min(100, Math.round(((schedTestingH - Math.min(schedTestingH, simDowntimeH)) / schedTestingH) * 1000) / 10))
        : 100;
      const lostMin = Math.max(0, Number(r.lost_minutes) || 0);
      const schedMin = schedH * 60;
      const reliabilityPct = schedMin > 0
        ? Math.max(0, Math.min(100, Math.round(((schedMin - lostMin) / schedMin) * 1000) / 10))
        : 100;
      return {
        simulator_id: simId,
        simulator_code: r.simulator_code,
        simulator_name: r.simulator_name,
        bay_code: r.bay_code,
        station_kind: r.station_kind || 'TEST_PLACE',
        scheduling_mode: 'SHIFTS',
        aircraft_type: r.aircraft_type,
        bay_status: r.bay_status,
        sortie_count: Number(r.sortie_count) || 0,
        scheduled_hours: schedH,
        actual_hours: actualH,
        shift_hours: shiftH,
        scheduled_testing_hours: schedTestingH,
        actual_testing_hours: shiftH,
        utilization_pct: testingUtilPct,
        sessions_count: simShiftStats.sessions,
        downtime_hours: simDowntimeH,
        availability_pct: availabilityPct,
        lost_minutes: lostMin,
        reliability_pct: reliabilityPct
      };
    });

    const totalOperatingHours = Number(((totalMinutes + totalShiftMin) / 60).toFixed(1));
    const reliability = computeReliabilityMetrics(maintRelRows, totalOperatingHours, now);

    let peakTestingDay = null;
    let peakTestingDayHours = 0;
    for (const pt of testingSummary.trend) {
      if (pt.actualHours > peakTestingDayHours) {
        peakTestingDayHours = pt.actualHours;
        peakTestingDay = pt.date;
      }
    }
    const sortedKindsByHours = [...testingSummary.testingHoursByKind].sort((a, b) => b.actualHours - a.actualHours);
    const mostActiveKind = sortedKindsByHours[0] && sortedKindsByHours[0].actualHours > 0
      ? sortedKindsByHours[0].label
      : 'Test Places';
    const avgSessionMinutes = testingSummary.activeSessions > 0
      ? Math.round(totalShiftMin / testingSummary.activeSessions)
      : 0;

    const testingMetrics = {
      totalScheduledHours: testingSummary.totalScheduledHours,
      totalActualHours: testingSummary.totalActualHours,
      utilizationPct: testingSummary.utilizationPct,
      totalSessions: testingSummary.activeSessions,
      avgSessionMinutes,
      naEventsCount: testingSummary.naCount,
      totalDowntimeHours: Math.round(totalMaintDowntimeHours * 10) / 10,
      peakDay: peakTestingDay || 'N/A',
      peakDayHours: Math.round(peakTestingDayHours * 10) / 10,
      mostActiveKind
    };

    const testingCharts = {
      trend: testingSummary.trend,
      byKind: testingSummary.testingHoursByKind,
      usageBreakdown: testingSummary.shiftUsageBreakdown
    };

    res.json({
      success: true,
      data: {
        period: window.period,
        granularity,
        dateRange: { from: window.from, to: window.to },
        metrics,
        testingMetrics,
        testingCharts,
        charts: {
          trend,
          timeDistribution: timeDistRows.map((r) => ({
            type: r.type,
            color: r.color,
            count: Number(r.count) || 0,
            totalMinutes: Number(r.totalMinutes) || 0
          })),
          statusBreakdown: statusRows.map((r) => ({
            status: r.status,
            count: Number(r.count) || 0
          }))
        },
        insights: {
          peakDay: peakData.dayName || 'N/A',
          peakHour: peakHourVal,
          peakHourFormatted: formatPeakHour(peakHourVal),
          mostActiveType: timeDistRows[0]?.type || 'N/A'
        },
        simulatorMetrics: {
          bySimulator,
          totalShiftHours: Number((totalShiftMin / 60).toFixed(1)),
          totalScheduledHours: testingSummary.totalScheduledHours,
          reliability,
          snagsBySubsystem: snagSubRows.map((r) => ({
            subsystem: r.subsystem,
            count: Number(r.count) || 0,
            aog_count: Number(r.aog_count) || 0,
            lost_hours: Math.round((Number(r.lost_hours) || 0) * 10) / 10
          })),
          hoursByCustomer: custRows.map((r) => ({
            customer: r.customer,
            sorties: Number(r.sorties) || 0,
            scheduled_hours: Math.round((Number(r.scheduled_hours) || 0) * 10) / 10,
            lost_minutes: Number(r.lost_minutes) || 0
          }))
        }
      }
    });
  } catch (err) { next(err); }
});

// ── Cross-Module KPIs (Backwards-Compatible Endpoint) ───────────────────────
router.get('/kpis', parseDateFilter, async (req, res, next) => {
  try {
    const { from, to } = req.dateRange || {};
    const kpis = await fetchWindowSnapshotKpis(from || null, to || null);
    res.json({
      success: true,
      data: {
        totalOperations: kpis.totalOperations,
        operationCompletionRate: kpis.operationCompletionRate,
        totalMaintenanceCost: kpis.totalMaintenanceCost,
        totalDowntimeHours: kpis.totalDowntimeHours,
        avgDowntimeHours: kpis.avgDowntimeHours,
        netStockFlow: kpis.netStockFlow,
        taskCompletionRate: kpis.taskCompletionRate,
        shiftAttendanceRate: kpis.shiftAttendanceRate
      }
    });
  } catch (err) { next(err); }
});

// ── Operations by Type (Volume, Completion, Categories) ─────────────────────
router.get('/operations-by-type', parseDateFilter, async (req, res, next) => {
  try {
    const { from, to } = req.dateRange || {};
    let query = `
      SELECT
        ot.id AS type_id,
        ot.name AS type,
        COALESCE(ot.color, '#1565C0') AS color,
        COUNT(o.id) AS count,
        SUM(CASE WHEN o.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN o.status = 'IN_PROGRESS' THEN 1 ELSE 0 END) AS in_progress,
        SUM(CASE WHEN o.status = 'PLANNED' THEN 1 ELSE 0 END) AS planned
      FROM operation_types ot
      LEFT JOIN operations o ON o.type_id = ot.id`;
    const replacements = {};
    const conds = [];

    if (from) {
      conds.push('o.start_date >= :startDate');
      replacements.startDate = from;
    }
    if (to) {
      conds.push('o.start_date <= :endDate');
      replacements.endDate = to;
    }
    if (conds.length) query += ` AND ${conds.join(' AND ')}`;
    query += ' GROUP BY ot.id, ot.name, ot.color ORDER BY count DESC';

    const [rows] = await sequelize.query(query, { replacements });
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// ── Operations Status Breakdown ─────────────────────────────────────────────
router.get('/operations-by-status', parseDateFilter, async (req, res, next) => {
  try {
    const { from, to } = req.dateRange || {};
    const replacements = {};
    const cond = buildSqlDateRange('start_date', from, to, 'op', replacements);
    const [rows] = await sequelize.query(
      `SELECT status, COUNT(*) AS count FROM operations WHERE 1=1 ${cond} GROUP BY status`,
      { replacements }
    );
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// ── Maintenance Overview ────────────────────────────────────────────────────
router.get('/maintenance-overview', parseDateFilter, async (req, res, next) => {
  try {
    const { from, to } = req.dateRange || {};
    const replacements = {};
    const cond = buildSqlDateRange('scheduled_date', from, to, 'm', replacements);
    const [rows] = await sequelize.query(
      `SELECT
         type,
         status,
         COUNT(*) AS count,
         COALESCE(SUM(downtime_hours), 0) AS total_downtime,
         COALESCE(AVG(downtime_hours), 0) AS avg_downtime,
         COALESCE(SUM(cost), 0) AS total_cost
       FROM maintenance_records
       WHERE deleted_at IS NULL ${cond}
       GROUP BY type, status
       ORDER BY count DESC`,
      { replacements }
    );
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// ── Stock Movements (IN vs OUT flow) ────────────────────────────────────────
router.get('/stock-movements', parseDateFilter, async (req, res, next) => {
  try {
    const { from, to } = req.dateRange || {};
    let query = `
      SELECT DATE(movement_date) AS date, type, SUM(quantity) AS total_qty, COUNT(*) AS count
      FROM stock_movements WHERE 1=1`;
    const replacements = {};

    if (from) {
      query += ' AND movement_date >= :startDate';
      replacements.startDate = from;
    } else {
      query += ' AND movement_date >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    }
    if (to) {
      query += ' AND movement_date <= :endDate';
      replacements.endDate = to;
    }
    query += ' GROUP BY DATE(movement_date), type ORDER BY date ASC';

    const [rows] = await sequelize.query(query, { replacements });
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// ── Task Completion Performance ─────────────────────────────────────────────
router.get('/task-completion', parseDateFilter, async (req, res, next) => {
  try {
    const { from, to } = req.dateRange || {};
    const replacements = {};
    const cond = buildSqlDateRange('created_at', from, to, 'tk', replacements);
    const [rows] = await sequelize.query(
      `SELECT
         interval_type,
         status,
         COUNT(*) AS count,
         COALESCE(AVG(CASE WHEN completed_at IS NOT NULL THEN TIMESTAMPDIFF(HOUR, created_at, completed_at) ELSE NULL END), 0) AS avg_completion_hours
       FROM tasks
       WHERE is_private = 0 ${cond}
       GROUP BY interval_type, status
       ORDER BY interval_type`,
      { replacements }
    );
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// ── Shift Workforce & Coverage ──────────────────────────────────────────────
router.get('/shift-coverage', parseDateFilter, async (req, res, next) => {
  try {
    const { from, to } = req.dateRange || {};
    let query = `
      SELECT
        s.date,
        st.name AS shift_name,
        COALESCE(st.color, '#1565C0') AS color,
        COUNT(s.id) AS employees,
        SUM(CASE WHEN s.status = 'ABSENT' THEN 1 ELSE 0 END) AS absences
      FROM shifts s
      JOIN shift_types st ON s.shift_type_id = st.id
      WHERE s.deleted_at IS NULL AND s.status != 'ON_LEAVE' AND COALESCE(st.category, 'WORK') = 'WORK'`;
    const replacements = {};

    if (from) {
      query += ' AND s.date >= :startDate';
      replacements.startDate = toDateKey(from);
    } else {
      query += ' AND s.date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)';
    }
    if (to) {
      query += ' AND s.date <= :endDate';
      replacements.endDate = toDateKey(to);
    }
    query += ' GROUP BY s.date, st.id, st.name, st.color ORDER BY s.date ASC';

    const [rows] = await sequelize.query(query, { replacements });
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

module.exports = router;
