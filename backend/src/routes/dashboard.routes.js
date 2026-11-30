const router = require('express').Router();
const { parseDateFilter } = require('../middleware/error.middleware');
const {
  sequelize,
  Simulator,
  SimulatorSubsystem,
  SimulatorQtgRecord,
  SimulatorDailyLog,
  SimulatorDailyShift,
  SimulatorShiftEntry,
  Operation,
  OperationType,
  OperationMember,
  MaintenanceRecord,
  Asset,
  AssetCategory,
  InventoryItem,
  WarehouseLocation,
  ItemCategory,
  StockMovement,
  Task,
  Shift,
  ShiftType,
  User
} = require('../models');
const { Op, fn, col, literal } = require('sequelize');
const { getHiddenSectionKeysForUser } = require('../middleware/section-access.middleware');
const { expandOccurrencesInRange, formatDateOnly } = require('../services/planned-recurrence.service');
const { computeSimulatorTelemetry, computeTestingDurationMinutes } = require('../services/simulator-helpers.service');
const {
  DAY_MS,
  parseTrendDays,
  resolveTrendWindow,
  buildContinuousDailySeries,
  computeFleetReadiness,
  isShiftActiveNow,
  summarizeWarehouseHealth,
  buildUrgentAlertCounts
} = require('../services/dashboard-helpers.service');

/**
 * Group a Sequelize model by `column` and normalize into `{ label, count }[]`.
 */
async function countGrouped(Model, column, where = {}) {
  const rows = await Model.findAll({
    where,
    attributes: [[col(column), 'label'], [fn('COUNT', literal('*')), 'count']],
    group: [col(column)],
    raw: true
  });
  return rows.map((r) => ({ label: r.label, count: Number(r.count) || 0 }));
}

/**
 * Safely expand upcoming Planned Maintenance occurrences over the next 7 days.
 */
async function loadPlannedDueSummary(now = new Date()) {
  try {
    const todayStr = formatDateOnly(now);
    const plus6 = new Date(now.getTime() + 6 * DAY_MS);
    const endStr = formatDateOnly(plus6);
    const occurrences = await expandOccurrencesInRange(todayStr, endStr, 7);

    let todayTotal = 0;
    let todayDone = 0;
    let pendingNext7d = 0;
    const dueList = [];

    for (const occ of occurrences) {
      const occDate = occ.occurrenceDate || String(occ.operationDateStart || '').slice(0, 10);
      const isToday = occDate === todayStr;
      if (isToday) {
        todayTotal += 1;
        if (occ.status === 'DONE') todayDone += 1;
      }
      if (occ.status !== 'DONE') {
        pendingNext7d += 1;
        dueList.push({
          ...occ,
          isToday
        });
      }
    }

    dueList.sort((a, b) => new Date(a.operationDateStart).getTime() - new Date(b.operationDateStart).getTime());

    return {
      todayTotal,
      todayDone,
      pendingNext7d,
      items: dueList.slice(0, 10)
    };
  } catch {
    return {
      todayTotal: 0,
      todayDone: 0,
      pendingNext7d: 0,
      items: []
    };
  }
}

/**
 * GET /api/dashboard/overview
 * Consolidated, parameterized Operational Command Center payload.
 */
router.get('/overview', parseDateFilter, async (req, res, next) => {
  try {
    const now = new Date();
    const trendDays = parseTrendDays(req.query.days);
    const window = resolveTrendWindow(req.dateRange, trendDays, now);
    const { from, to } = req.dateRange || {};
    const hiddenSections = await getHiddenSectionKeysForUser(req.user);
    const canSee = (key) => !hiddenSections.has(key);

    const opsDateWhere = {};
    const maintDateWhere = {};
    const taskDateWhere = {};
    if (from || to) {
      opsDateWhere.start_date = {};
      maintDateWhere.scheduled_date = {};
      taskDateWhere.created_at = {};
      if (from) {
        opsDateWhere.start_date[Op.gte] = from;
        maintDateWhere.scheduled_date[Op.gte] = from;
        taskDateWhere.created_at[Op.gte] = from;
      }
      if (to) {
        opsDateWhere.start_date[Op.lte] = to;
        maintDateWhere.scheduled_date[Op.lte] = to;
        taskDateWhere.created_at[Op.lte] = to;
      }
    }

    const todayStr = now.toISOString().slice(0, 10);
    const todayStart = new Date(`${todayStr}T00:00:00.000Z`);
    const todayEnd = new Date(`${todayStr}T23:59:59.999Z`);
    const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);
    const ninetyDaysAgo = new Date(now.getTime() - 90 * DAY_MS);

    const [
      totalOps,
      activeOps,
      overdueOpsCount,
      opsByStatus,
      pendingMaint,
      criticalMaintCount,
      overdueMaintCount,
      maintByStatus,
      totalAssets,
      activeAssets,
      maintenanceAssets,
      assetsInMaintenance,
      openTasks,
      completedTasks,
      overdueTasksCount,
      taskByInterval,
      taskByStatus,
      activeInventoryItems,
      movements7dCount,
      activeUsers,
      [opsTrendRows],
      [maintTrendRows],
      [taskTrendRows],
      overdueOperations,
      criticalMaintenance,
      overdueTasks,
      outOfStockAlerts,
      activeAndTodayOps,
      upcomingWorkOrders,
      plannedDue,
      todayShiftsRaw,
      recentOps,
      recentMaint,
      recentTasks,
      recentMovements,
      allSimulators,
      simSorties,
      simMaint,
      simQtg,
      simSubsystems,
      todayStationLogs
    ] = await Promise.all([
      canSee('operations') ? Operation.count({ where: opsDateWhere }) : Promise.resolve(0),
      canSee('operations') ? Operation.count({ where: { status: 'IN_PROGRESS' } }) : Promise.resolve(0),
      canSee('operations') ? Operation.count({
        where: {
          status: { [Op.in]: ['PLANNED', 'IN_PROGRESS', 'ON_HOLD'] },
          end_date: { [Op.lt]: now }
        }
      }) : Promise.resolve(0),
      canSee('operations') ? countGrouped(Operation, 'status', opsDateWhere) : Promise.resolve([]),

      canSee('maintenance') ? MaintenanceRecord.count({
        where: { ...maintDateWhere, status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS'] } }
      }) : Promise.resolve(0),
      canSee('maintenance') ? MaintenanceRecord.count({
        where: {
          status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'FAILED'] },
          priority: { [Op.in]: ['HIGH', 'CRITICAL'] }
        }
      }) : Promise.resolve(0),
      canSee('maintenance') ? MaintenanceRecord.count({
        where: {
          status: 'SCHEDULED',
          scheduled_date: { [Op.lt]: now }
        }
      }) : Promise.resolve(0),
      canSee('maintenance') ? countGrouped(MaintenanceRecord, 'status', maintDateWhere) : Promise.resolve([]),

      canSee('maintenance') ? Asset.count({ where: { status: { [Op.ne]: 'RETIRED' } } }) : Promise.resolve(0),
      canSee('maintenance') ? Asset.count({ where: { status: 'ACTIVE' } }) : Promise.resolve(0),
      canSee('maintenance') ? Asset.count({ where: { status: 'UNDER_MAINTENANCE' } }) : Promise.resolve(0),
      canSee('maintenance') ? Asset.findAll({
        where: { status: 'UNDER_MAINTENANCE' },
        limit: 5,
        order: [['updated_at', 'DESC']],
        attributes: ['id', 'name', 'serial_number', 'location', 'status'],
        include: [{ model: AssetCategory, as: 'category', attributes: ['id', 'name', 'type'] }]
      }) : Promise.resolve([]),

      canSee('tasks') ? Task.count({ where: { ...taskDateWhere, status: { [Op.in]: ['TODO', 'IN_PROGRESS', 'REVIEW'] } } }) : Promise.resolve(0),
      canSee('tasks') ? Task.count({ where: { ...taskDateWhere, status: 'DONE' } }) : Promise.resolve(0),
      canSee('tasks') ? Task.count({
        where: {
          status: { [Op.in]: ['TODO', 'IN_PROGRESS', 'REVIEW', 'OVERDUE'] },
          due_date: { [Op.lt]: now }
        }
      }) : Promise.resolve(0),
      canSee('tasks') ? countGrouped(Task, 'interval_type', taskDateWhere) : Promise.resolve([]),
      canSee('tasks') ? countGrouped(Task, 'status', taskDateWhere) : Promise.resolve([]),

      canSee('warehouse') ? InventoryItem.findAll({
        where: { is_active: true },
        attributes: ['id', 'sku', 'name', 'unit', 'quantity', 'min_stock', 'reorder_point', 'unit_cost', 'supplier', 'aog_critical', 'on_order_qty', 'lru_status'],
        include: [
          { model: WarehouseLocation, as: 'location', attributes: ['id', 'code', 'name'] },
          { model: ItemCategory, as: 'category', attributes: ['id', 'name', 'color'] }
        ]
      }) : Promise.resolve([]),
      canSee('warehouse') ? StockMovement.count({ where: { movement_date: { [Op.gte]: sevenDaysAgo } } }) : Promise.resolve(0),
      User.count({ where: { is_active: true } }),

      canSee('operations') ? sequelize.query(
        `SELECT DATE(start_date) AS date, COUNT(*) AS count
         FROM operations
         WHERE start_date BETWEEN :start AND :end
         GROUP BY DATE(start_date)
         ORDER BY date ASC`,
        { replacements: { start: window.startDate, end: window.endDate } }
      ) : Promise.resolve([[]]),
      canSee('maintenance') ? sequelize.query(
        `SELECT DATE(scheduled_date) AS date, COUNT(*) AS count
         FROM maintenance_records
         WHERE deleted_at IS NULL AND scheduled_date BETWEEN :start AND :end
         GROUP BY DATE(scheduled_date)
         ORDER BY date ASC`,
        { replacements: { start: window.startDate, end: window.endDate } }
      ) : Promise.resolve([[]]),
      canSee('tasks') ? sequelize.query(
        `SELECT DATE(created_at) AS date, COUNT(*) AS count
         FROM tasks
         WHERE created_at BETWEEN :start AND :end
         GROUP BY DATE(created_at)
         ORDER BY date ASC`,
        { replacements: { start: window.startDate, end: window.endDate } }
      ) : Promise.resolve([[]]),

      canSee('operations') ? Operation.findAll({
        where: {
          status: { [Op.in]: ['PLANNED', 'IN_PROGRESS', 'ON_HOLD'] },
          end_date: { [Op.lt]: now }
        },
        limit: 6,
        order: [['end_date', 'ASC']],
        include: [{ model: OperationType, as: 'type', attributes: ['id', 'name', 'color', 'icon'] }]
      }) : Promise.resolve([]),
      canSee('maintenance') ? MaintenanceRecord.findAll({
        where: {
          status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'FAILED'] },
          [Op.or]: [
            { priority: { [Op.in]: ['HIGH', 'CRITICAL'] } },
            { severity: 'AOG' },
            { status: 'SCHEDULED', scheduled_date: { [Op.lt]: now } }
          ]
        },
        limit: 6,
        order: [['scheduled_date', 'ASC']],
        include: [
          { model: Asset, as: 'asset', attributes: ['id', 'name', 'serial_number'] },
          { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code', 'name', 'code', 'station_kind'] }
        ]
      }) : Promise.resolve([]),
      canSee('tasks') ? Task.findAll({
        where: {
          status: { [Op.in]: ['TODO', 'IN_PROGRESS', 'REVIEW', 'OVERDUE'] },
          [Op.or]: [
            { due_date: { [Op.lt]: now } },
            { priority: 'CRITICAL' }
          ]
        },
        limit: 6,
        order: [['due_date', 'ASC']],
        include: [{ model: User, as: 'assignee', attributes: ['id', 'first_name', 'last_name'] }]
      }) : Promise.resolve([]),
      canSee('warehouse') ? InventoryItem.findAll({
        where: { is_active: true, quantity: { [Op.lte]: 0 } },
        limit: 6,
        order: [['quantity', 'ASC']],
        include: [{ model: WarehouseLocation, as: 'location', attributes: ['id', 'code', 'name'] }]
      }) : Promise.resolve([]),

      canSee('operations') ? Operation.findAll({
        where: {
          [Op.or]: [
            { status: 'IN_PROGRESS' },
            {
              status: { [Op.in]: ['PLANNED', 'ON_HOLD', 'COMPLETED'] },
              start_date: { [Op.between]: [todayStart, todayEnd] }
            }
          ]
        },
        limit: 8,
        order: [['start_date', 'ASC']],
        include: [
          { model: OperationType, as: 'type', attributes: ['id', 'name', 'color', 'icon'] },
          { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code', 'code', 'name'], required: false },
          {
            model: OperationMember,
            as: 'members',
            attributes: ['user_id', 'role_in_op'],
            include: [{ model: User, as: 'user', attributes: ['id', 'first_name', 'last_name'] }]
          }
        ]
      }) : Promise.resolve([]),
      canSee('maintenance') ? MaintenanceRecord.findAll({
        where: { status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS'] } },
        limit: 8,
        order: [['scheduled_date', 'ASC']],
        include: [
          { model: Asset, as: 'asset', attributes: ['id', 'name', 'serial_number'] },
          { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code', 'name', 'code', 'station_kind'] },
          { model: User, as: 'technician', attributes: ['id', 'first_name', 'last_name'] }
        ]
      }) : Promise.resolve([]),
      canSee('maintenance') ? loadPlannedDueSummary(now) : Promise.resolve({ todayTotal: 0, todayDone: 0, pendingNext7d: 0, items: [] }),
      canSee('shifts') ? Shift.findAll({
        where: { date: todayStr },
        order: [['id', 'ASC']],
        include: [
          { model: ShiftType, as: 'shiftType' },
          { model: User, as: 'employee', attributes: ['id', 'first_name', 'last_name', 'job_title', 'department'] }
        ]
      }) : Promise.resolve([]),

      canSee('operations') ? Operation.findAll({
        limit: 8,
        order: [['created_at', 'DESC']],
        include: [{ model: OperationType, as: 'type', attributes: ['id', 'name', 'color', 'icon'] }]
      }) : Promise.resolve([]),
      canSee('maintenance') ? MaintenanceRecord.findAll({
        limit: 8,
        order: [['created_at', 'DESC']],
        include: [
          { model: Asset, as: 'asset', attributes: ['id', 'name', 'status'] },
          { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code', 'name', 'code', 'station_kind'] },
          { model: User, as: 'technician', attributes: ['id', 'first_name', 'last_name'] }
        ]
      }) : Promise.resolve([]),
      canSee('tasks') ? Task.findAll({
        limit: 8,
        order: [['updated_at', 'DESC']],
        include: [{ model: User, as: 'assignee', attributes: ['id', 'first_name', 'last_name', 'avatar_url'] }]
      }) : Promise.resolve([]),
      canSee('warehouse') ? StockMovement.findAll({
        limit: 8,
        order: [['movement_date', 'DESC']],
        include: [
          { model: InventoryItem, as: 'item', attributes: ['id', 'name', 'sku', 'unit'] },
          { model: User, as: 'user', attributes: ['id', 'first_name', 'last_name'] }
        ]
      }) : Promise.resolve([]),
      canSee('simulators') ? Simulator.findAll({ order: [['bay_code', 'ASC'], ['code', 'ASC']] }) : Promise.resolve([]),
      canSee('simulators') ? Operation.findAll({
        where: {
          simulator_id: { [Op.ne]: null },
          status: { [Op.ne]: 'CANCELLED' },
          [Op.or]: [
            { status: 'IN_PROGRESS' },
            { start_date: { [Op.gte]: ninetyDaysAgo } }
          ]
        },
        attributes: ['id', 'simulator_id', 'sortie_code', 'title', 'mission_name', 'instructor_name', 'pilot_name', 'copilot_name', 'customer_operator', 'status', 'start_date', 'end_date', 'scheduled_hours', 'lost_training_minutes']
      }) : Promise.resolve([]),
      canSee('simulators') ? MaintenanceRecord.findAll({
        where: {
          simulator_id: { [Op.ne]: null },
          [Op.or]: [
            { status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'] } },
            { scheduled_date: { [Op.gte]: ninetyDaysAgo } }
          ]
        },
        attributes: ['id', 'simulator_id', 'status', 'severity', 'is_snag', 'mel_category', 'mel_expiry_date']
      }) : Promise.resolve([]),
      canSee('simulators') ? SimulatorQtgRecord.findAll({ attributes: ['id', 'simulator_id', 'status'] }) : Promise.resolve([]),
      canSee('simulators') ? SimulatorSubsystem.findAll({ attributes: ['id', 'simulator_id', 'subsystem_code', 'status'] }) : Promise.resolve([]),
      canSee('simulators') ? SimulatorDailyLog.findAll({
        where: { log_date: todayStr },
        include: [{
          model: SimulatorDailyShift,
          as: 'shifts',
          include: [{ model: SimulatorShiftEntry, as: 'entries' }]
        }]
      }) : Promise.resolve([])
    ]);

    const fleet = {
      ...computeFleetReadiness({ totalAssets, activeAssets, maintenanceAssets }),
      assetsInMaintenance
    };

    const warehouse = summarizeWarehouseHealth(
      activeInventoryItems.map((row) => row.toJSON()),
      movements7dCount
    );

    const trends = {
      ...buildContinuousDailySeries(
        window.startDateStr,
        window.endDateStr,
        opsTrendRows,
        maintTrendRows,
        taskTrendRows
      ),
      startDate: window.startDateStr,
      endDate: window.endDateStr,
      daysCount: window.daysCount
    };

    const urgentAlerts = {
      overdueOperations,
      criticalMaintenance,
      overdueTasks,
      outOfStock: outOfStockAlerts
    };
    const alertCounts = buildUrgentAlertCounts(urgentAlerts);

    const shiftsEnriched = todayShiftsRaw.map((s) => {
      const plain = s.toJSON();
      return {
        ...plain,
        is_live: isShiftActiveNow(plain, now, { useUtc: true })
      };
    });

    const shiftTypeBuckets = new Map();
    let liveNow = 0;
    let workShifts = 0;
    let leaveCount = 0;

    for (const s of shiftsEnriched) {
      if (s.is_live) liveNow += 1;
      if (s.entry_kind === 'LEAVE' || s.status === 'ON_LEAVE' || s.shiftType?.category === 'LEAVE') {
        leaveCount += 1;
      } else {
        workShifts += 1;
        const typeKey = s.shiftType?.name || 'Custom';
        const existing = shiftTypeBuckets.get(typeKey) || {
          name: typeKey,
          color: s.shiftType?.color || '#1565C0',
          count: 0
        };
        existing.count += 1;
        shiftTypeBuckets.set(typeKey, existing);
      }
    }

    const sortedTodayOps = [...activeAndTodayOps].sort((a, b) => {
      if (a.status === 'IN_PROGRESS' && b.status !== 'IN_PROGRESS') return -1;
      if (b.status === 'IN_PROGRESS' && a.status !== 'IN_PROGRESS') return 1;
      return new Date(a.start_date).getTime() - new Date(b.start_date).getTime();
    });

    const groupBySimId = (rows) => {
      const map = new Map();
      for (const r of rows) {
        const p = r.toJSON();
        const sid = Number(p.simulator_id);
        if (!map.has(sid)) map.set(sid, []);
        map.get(sid).push(p);
      }
      return map;
    };

    const sortiesBySim = groupBySimId(simSorties);
    const maintBySim = groupBySimId(simMaint);
    const qtgBySim = groupBySimId(simQtg);
    const subsBySim = groupBySimId(simSubsystems);

    const simulators = allSimulators.map((simRow) => {
      const plain = simRow.toJSON();
      const simId = Number(plain.id);
      return {
        ...plain,
        telemetry: computeSimulatorTelemetry(plain, {
          sorties: sortiesBySim.get(simId) || [],
          maintenance: maintBySim.get(simId) || [],
          qtgRecords: qtgBySim.get(simId) || [],
          subsystems: subsBySim.get(simId) || [],
          now
        })
      };
    });

    const ffsSimulators = simulators.filter(s => (s.station_kind || 'FFS_BAY') === 'FFS_BAY');
    const ffsMetricBase = ffsSimulators.length > 0 ? ffsSimulators : simulators;
    const ffsBaseCount = ffsMetricBase.length;

    const totalSimulators = simulators.length;
    const readyBays = ffsMetricBase.filter(s => s.status === 'READY' || s.status === 'PRE_FLIGHT').length;
    const inSortieBays = ffsMetricBase.filter(s => s.status === 'IN_SORTIE').length;
    const degradedBays = ffsMetricBase.filter(s => s.status === 'DEGRADED' || s.status === 'MAINTENANCE').length;
    const aogBays = ffsMetricBase.filter(s => s.status === 'AOG').length;
    const simTodayHours = Math.round(simulators.reduce((acc, s) => acc + (s.telemetry?.todayFlightHours || 0), 0) * 10) / 10;
    const simDispatchRel = ffsBaseCount > 0
      ? Math.round((ffsMetricBase.reduce((acc, s) => acc + (s.telemetry?.dispatchReliabilityPct ?? 100), 0) / ffsBaseCount) * 10) / 10
      : 100;
    const openSnagsCount = simulators.reduce((acc, s) => acc + (s.telemetry?.openSnagsCount || 0), 0);
    const qtgCompliancePct = ffsBaseCount > 0
      ? Math.round(ffsMetricBase.reduce((acc, s) => acc + (s.telemetry?.qtgSummary?.completionPct ?? 100), 0) / ffsBaseCount)
      : 100;

    const buildStationLiveSummary = (kind) => {
      const subset = simulators.filter(s => s.station_kind === kind && (kind !== 'FFS_BAY' || s.scheduling_mode === 'SHIFTS'));
      const log = todayStationLogs.find(l => l.station_kind === kind);
      let inUse = 0;
      let ready = 0;
      let na = 0;
      let totalMin = 0;
      if (log && Array.isArray(log.shifts) && log.shifts.length > 0) {
        const sortedShifts = [...log.shifts].sort((a, b) => (a.shift_number || 0) - (b.shift_number || 0));
        const effectiveBySim = new Map(subset.map(st => [Number(st.id), 'READY']));
        sortedShifts.forEach((sh) => {
          for (const e of (sh.entries || [])) {
            totalMin += computeTestingDurationMinutes(e.sim_testing_start, e.sim_testing_end, { usageStatus: e.usage_status });
            const sid = Number(e.simulator_id);
            if (!effectiveBySim.has(sid)) continue;
            if (e.usage_status === 'NA' || e.usage_status === 'IN_USE') {
              effectiveBySim.set(sid, e.usage_status);
            } else if (e.usage_status === 'READY' && effectiveBySim.get(sid) === 'NA') {
              effectiveBySim.set(sid, 'READY');
            }
          }
        });
        for (const st of effectiveBySim.values()) {
          if (st === 'IN_USE') inUse += 1;
          else if (st === 'NA') na += 1;
          else ready += 1;
        }
      } else {
        for (const st of subset) {
          if (st.status === 'AOG') na += 1;
          else if (st.status === 'IN_SORTIE') inUse += 1;
          else ready += 1;
        }
      }
      return {
        total: subset.length,
        inUse,
        ready,
        na,
        todayShiftHours: Number((totalMin / 60).toFixed(1))
      };
    };

    const testPlacesLive = buildStationLiveSummary('TEST_PLACE');
    const iosConsolesLive = buildStationLiveSummary('IOS_CONSOLE');
    const ffsShiftsLive = buildStationLiveSummary('FFS_BAY');

    const soonMs = now.getTime() + 7 * DAY_MS;
    let melActiveCount = 0;
    let melExpiringCount = 0;
    for (const m of simMaint) {
      if (['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'].includes(m.status) && m.mel_category && m.mel_category !== 'NONE') {
        melActiveCount += 1;
        if (m.mel_expiry_date) {
          const expMs = new Date(`${String(m.mel_expiry_date).slice(0, 10)}T23:59:59Z`).getTime();
          if (!Number.isNaN(expMs) && expMs <= soonMs) melExpiringCount += 1;
        }
      }
    }

    const aogSparesLowCount = activeInventoryItems.filter(
      (i) => Boolean(i.aog_critical) && (Number(i.quantity) || 0) <= Math.max(Number(i.reorder_point) || 0, Number(i.min_stock) || 0)
    ).length;

    const simulatorSummary = {
      totalSimulators,
      ffsTotal: ffsBaseCount,
      readyBays,
      inSortieBays,
      degradedBays,
      aogBays,
      todayFlightHours: simTodayHours,
      todayStationHours: Number((testPlacesLive.todayShiftHours + iosConsolesLive.todayShiftHours + ffsShiftsLive.todayShiftHours).toFixed(1)),
      dispatchReliabilityPct: simDispatchRel,
      openSnagsCount,
      qtgCompliancePct,
      melActiveCount,
      melExpiringCount,
      aogSparesLowCount,
      testPlaces: testPlacesLive,
      iosConsoles: iosConsolesLive
    };

    res.json({
      success: true,
      data: {
        generatedAt: now.toISOString(),
        trendDays,
        simulators,
        simulatorSummary,
        kpis: {
          totalOps,
          activeOps,
          overdueOps: overdueOpsCount,
          pendingMaint,
          criticalMaint: criticalMaintCount,
          overdueMaint: overdueMaintCount,
          lowStockCount: warehouse.lowStockCount,
          outOfStockCount: warehouse.outOfStockCount,
          totalSkus: warehouse.totalSkus,
          inventoryValue: warehouse.totalValue,
          openTasks,
          completedTasks,
          overdueTasks: overdueTasksCount,
          activeUsers,
          totalAssets: fleet.totalAssets,
          activeAssets: fleet.activeAssets,
          maintenanceAssets: fleet.maintenanceAssets,
          shiftsToday: shiftsEnriched.length,
          shiftsLiveNow: liveNow,
          plannedDueToday: Math.max(0, plannedDue.todayTotal - plannedDue.todayDone)
        },
        fleet,
        warehouse,
        trends,
        breakdowns: {
          taskByInterval,
          opsByStatus,
          maintByStatus,
          taskByStatus
        },
        urgentAlerts,
        alertCounts,
        todaySchedule: {
          operations: sortedTodayOps,
          upcomingWorkOrders,
          plannedDue
        },
        todayShifts: shiftsEnriched,
        shiftSummary: {
          totalToday: shiftsEnriched.length,
          liveNow,
          workShifts,
          leaveCount,
          byType: Array.from(shiftTypeBuckets.values())
        },
        recentActivity: {
          operations: recentOps,
          maintenance: recentMaint,
          tasks: recentTasks,
          movements: recentMovements
        }
      }
    });
  } catch (err) {
    next(err);
  }
});

// ── Backwards-Compatible Legacy Endpoints (Preserved & Fixed) ────────────────
router.get('/kpis', parseDateFilter, async (req, res, next) => {
  try {
    const now = new Date();
    const { from, to } = req.dateRange || {};
    const hiddenSections = await getHiddenSectionKeysForUser(req.user);
    const canSee = (key) => !hiddenSections.has(key);
    const where = {};
    if (from || to) {
      where.created_at = {};
      if (from) where.created_at[Op.gte] = from;
      if (to)   where.created_at[Op.lte] = to;
    }

    const [
      totalOps, activeOps, pendingMaint, lowStockCount, totalSkus, openTasks, activeUsers,
      totalAssets, activeAssets, maintenanceAssets, overdueTasks, criticalMaint,
      [opsTrend], [taskTrend], [maintenanceTrend], taskByInterval
    ] = await Promise.all([
      canSee('operations') ? Operation.count({ where }) : Promise.resolve(0),
      canSee('operations') ? Operation.count({ where: { ...where, status: 'IN_PROGRESS' } }) : Promise.resolve(0),
      canSee('maintenance') ? MaintenanceRecord.count({ where: { ...where, status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS'] } } }) : Promise.resolve(0),
      canSee('warehouse') ? InventoryItem.count({
        where: {
          is_active: true,
          [Op.and]: literal('quantity <= GREATEST(COALESCE(reorder_point, 0), COALESCE(min_stock, 0))')
        }
      }) : Promise.resolve(0),
      canSee('warehouse') ? InventoryItem.count({ where: { is_active: true } }) : Promise.resolve(0),
      canSee('tasks') ? Task.count({ where: { ...where, status: { [Op.in]: ['TODO', 'IN_PROGRESS'] } } }) : Promise.resolve(0),
      User.count({ where: { is_active: true } }),
      canSee('maintenance') ? Asset.count({ where: { status: { [Op.ne]: 'RETIRED' } } }) : Promise.resolve(0),
      canSee('maintenance') ? Asset.count({ where: { status: 'ACTIVE' } }) : Promise.resolve(0),
      canSee('maintenance') ? Asset.count({ where: { status: 'UNDER_MAINTENANCE' } }) : Promise.resolve(0),
      canSee('tasks') ? Task.count({
        where: {
          status: { [Op.in]: ['TODO', 'IN_PROGRESS'] },
          due_date: { [Op.lt]: now }
        }
      }) : Promise.resolve(0),
      canSee('maintenance') ? MaintenanceRecord.count({
        where: {
          status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS'] },
          priority: { [Op.in]: ['HIGH', 'CRITICAL'] }
        }
      }) : Promise.resolve(0),
      canSee('operations') ? sequelize.query(`
        SELECT DATE(start_date) as date, COUNT(*) as count, status
        FROM operations
        WHERE start_date >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        GROUP BY DATE(start_date), status
        ORDER BY date`) : Promise.resolve([[]]),
      canSee('tasks') ? sequelize.query(`
        SELECT DATE(due_date) as date, interval_type, COUNT(*) as count, status
        FROM tasks
        WHERE due_date >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        GROUP BY DATE(due_date), interval_type, status
        ORDER BY date`) : Promise.resolve([[]]),
      canSee('maintenance') ? sequelize.query(`
        SELECT DATE(scheduled_date) as date, COUNT(*) as count, status
        FROM maintenance_records
        WHERE deleted_at IS NULL AND scheduled_date >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        GROUP BY DATE(scheduled_date), status
        ORDER BY date`) : Promise.resolve([[]]),
      canSee('tasks') ? countGrouped(Task, 'interval_type', where) : Promise.resolve([])
    ]);

    res.json({
      success: true,
      data: {
        kpis: {
          totalOps,
          activeOps,
          pendingMaint,
          lowStockCount,
          totalSkus,
          openTasks,
          activeUsers,
          totalAssets,
          activeAssets,
          maintenanceAssets,
          overdueTasks,
          criticalMaint
        },
        opsTrend,
        taskTrend,
        maintenanceTrend,
        taskByInterval
      }
    });
  } catch (err) { next(err); }
});

router.get('/recent-activity', async (req, res, next) => {
  try {
    const hiddenSections = await getHiddenSectionKeysForUser(req.user);
    const canSee = (key) => !hiddenSections.has(key);
    const [ops, maint, tasks, movements] = await Promise.all([
      canSee('operations') ? Operation.findAll({
        limit: 8,
        order: [['created_at', 'DESC']],
        include: [{ model: OperationType, as: 'type' }]
      }) : Promise.resolve([]),
      canSee('maintenance') ? MaintenanceRecord.findAll({
        limit: 8,
        order: [['created_at', 'DESC']],
        include: [
          { model: Asset, as: 'asset', attributes: ['id', 'name', 'status'] },
          { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code', 'name', 'code', 'station_kind'] },
          { model: User, as: 'technician', attributes: ['id', 'first_name', 'last_name'] }
        ]
      }) : Promise.resolve([]),
      canSee('tasks') ? Task.findAll({
        limit: 8,
        order: [['updated_at', 'DESC']],
        include: [
          { model: User, as: 'assignee', attributes: ['id', 'first_name', 'last_name', 'avatar_url'] }
        ]
      }) : Promise.resolve([]),
      canSee('warehouse') ? StockMovement.findAll({
        limit: 8,
        order: [['movement_date', 'DESC']],
        include: [
          { model: InventoryItem, as: 'item', attributes: ['id', 'name', 'sku', 'unit'] },
          { model: User, as: 'user', attributes: ['id', 'first_name', 'last_name'] }
        ]
      }) : Promise.resolve([])
    ]);

    res.json({
      success: true,
      data: {
        operations: ops,
        maintenance: maint,
        tasks,
        movements
      }
    });
  } catch (err) { next(err); }
});

router.get('/urgent-alerts', async (req, res, next) => {
  try {
    const now = new Date();
    const hiddenSections = await getHiddenSectionKeysForUser(req.user);
    const canSee = (key) => !hiddenSections.has(key);
    const [overdueOperations, overdueTasks, criticalMaint, outOfStock] = await Promise.all([
      canSee('operations') ? Operation.findAll({
        where: {
          status: { [Op.in]: ['PLANNED', 'IN_PROGRESS', 'ON_HOLD'] },
          end_date: { [Op.lt]: now }
        },
        limit: 5,
        order: [['end_date', 'ASC']],
        include: [{ model: OperationType, as: 'type', attributes: ['id', 'name', 'color', 'icon'] }]
      }) : Promise.resolve([]),
      canSee('tasks') ? Task.findAll({
        where: {
          status: { [Op.in]: ['TODO', 'IN_PROGRESS', 'REVIEW', 'OVERDUE'] },
          [Op.or]: [
            { due_date: { [Op.lt]: now } },
            { priority: 'CRITICAL' }
          ]
        },
        limit: 5,
        order: [['due_date', 'ASC']],
        include: [{ model: User, as: 'assignee', attributes: ['id', 'first_name', 'last_name'] }]
      }) : Promise.resolve([]),
      canSee('maintenance') ? MaintenanceRecord.findAll({
        where: {
          status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS'] },
          priority: { [Op.in]: ['HIGH', 'CRITICAL'] }
        },
        limit: 5,
        order: [['scheduled_date', 'ASC']],
        include: [{ model: Asset, as: 'asset', attributes: ['id', 'name', 'serial_number'] }]
      }) : Promise.resolve([]),
      canSee('warehouse') ? InventoryItem.findAll({
        where: {
          is_active: true,
          quantity: { [Op.lte]: 0 }
        },
        limit: 5,
        order: [['quantity', 'ASC']]
      }) : Promise.resolve([])
    ]);

    res.json({
      success: true,
      data: {
        overdueOperations,
        overdueTasks,
        criticalMaintenance: criticalMaint,
        outOfStock
      }
    });
  } catch (err) { next(err); }
});

module.exports = router;
