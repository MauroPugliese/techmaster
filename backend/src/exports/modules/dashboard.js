// =============================================================================
// exports/modules/dashboard.js — Executive Board Command Briefing (CAE-EXEC-01)
// Blueprint:
//   P1 Cover -> P2 Situational Command Center (3 Radial Gauges + Brief + 6-Pillar Scorecard)
//   -> P3 Priority Escalations & Actions (AOG Simulators, Critical Maint, AOG Stockouts, Overdue Tasks)
//   -> P4 Operational Pulse & Volumetric Scorecard (ChartPair + KPI Scorecard Table incl. FFS/TP/IOS)
// =============================================================================
const { Op, fn, col, literal } = require('sequelize');
const {
  Operation, MaintenanceRecord, Task, InventoryItem, Asset, Shift, User, WikiArticle,
  Simulator, SimulatorQtgRecord, SimulatorDailyLog, SimulatorDailyShift, SimulatorShiftEntry
} = require('../../models');
const { computeTestingDurationMinutes } = require('../../services/simulator-helpers.service');
const { getHiddenSectionKeysForUser } = require('../../middleware/section-access.middleware');
const {
  fmtDate, fmtDateTime, fmtNumber, fmtPercent, parseRange, rangeLabel, toNumber, pct, fullName
} = require('../core/helpers');
const { COLORS } = require('../core/branding');

module.exports = {
  key: 'dashboard',
  docCode: 'CAE-EXEC-01',
  theme: 'dashboard',
  title: 'Executive Dashboard Snapshot',
  subtitle: 'Cross-domain Test Devices readiness, testing hours, maintenance & stock risk radar',
  category: 'EXECUTIVE OVERVIEW',
  orientation: 'portrait',

  async build(req) {
    const range = parseRange(req.query);
    const todayStr = new Date().toISOString().slice(0, 10);
    const hiddenSections = await getHiddenSectionKeysForUser(req.user);
    const canSee = (key) => !hiddenSections.has(key);

    const validKinds = new Set(['TEST_PLACE', 'IOS_CONSOLE', 'PROC_DEVICE']);
    const rawKind = String(req.query.station_kind || '').trim().toUpperCase();
    const stationKind = validKinds.has(rawKind) ? rawKind : null;
    const KIND_RANK = { TEST_PLACE: 0, IOS_CONSOLE: 1, PROC_DEVICE: 2, FFS_BAY: 3 };
    let kindSimIds = null;
    if (stationKind && (canSee('simulators') || canSee('maintenance'))) {
      const kindSims = await Simulator.findAll({
        where: { station_kind: stationKind },
        attributes: ['id'],
        raw: true
      });
      kindSimIds = kindSims.map((s) => Number(s.id));
    }
    const kindSimFilter = kindSimIds !== null
      ? (kindSimIds.length ? { [Op.in]: kindSimIds } : -1)
      : null;

    const opsWhere = {};
    const maintWhere = {};
    const taskWhere = { is_private: false };
    if (kindSimFilter !== null) maintWhere.simulator_id = kindSimFilter;
    if (range.from || range.to) {
      opsWhere.start_date = {};
      maintWhere.scheduled_date = {};
      taskWhere.created_at = {};
      if (range.from) {
        opsWhere.start_date[Op.gte] = range.from;
        maintWhere.scheduled_date[Op.gte] = range.from;
        taskWhere.created_at[Op.gte] = range.from;
      }
      if (range.to) {
        opsWhere.start_date[Op.lte] = range.to;
        maintWhere.scheduled_date[Op.lte] = range.to;
        taskWhere.created_at[Op.lte] = range.to;
      }
    }

    const countGrouped = (Model, column, where = {}) =>
      Model.findAll({
        where,
        attributes: [[col(column), 'label'], [fn('COUNT', literal('*')), 'count']],
        group: [col(column)],
        raw: true
      });

    const lowStockLiteral = literal('quantity <= GREATEST(COALESCE(reorder_point, 0), COALESCE(min_stock, 0))');

    const [
      opsByStatus,
      maintByStatus,
      tasksByStatus,
      totalAssets,
      activeAssets,
      maintAssets,
      itemsTotal,
      lowStock,
      outOfStockCount,
      aogLowSparesCount,
      shiftsToday,
      usersActive,
      wikiPublished,
      overdueTasks,
      criticalMaint,
      outOfStockItems,
      allSimulators,
      allQtg,
      todayLogs
    ] = await Promise.all([
      canSee('operations') ? countGrouped(Operation, 'status', opsWhere) : Promise.resolve([]),
      canSee('maintenance') ? countGrouped(MaintenanceRecord, 'status', maintWhere) : Promise.resolve([]),
      canSee('tasks') ? countGrouped(Task, 'status', taskWhere) : Promise.resolve([]),
      canSee('maintenance') ? Asset.count({ where: { status: { [Op.ne]: 'RETIRED' } } }) : Promise.resolve(0),
      canSee('maintenance') ? Asset.count({ where: { status: 'ACTIVE' } }) : Promise.resolve(0),
      canSee('maintenance') ? Asset.count({ where: { status: 'UNDER_MAINTENANCE' } }) : Promise.resolve(0),
      canSee('warehouse') ? InventoryItem.count({ where: { is_active: true } }) : Promise.resolve(0),
      canSee('warehouse') ? InventoryItem.count({ where: { is_active: true, [Op.and]: lowStockLiteral } }) : Promise.resolve(0),
      canSee('warehouse') ? InventoryItem.count({ where: { is_active: true, quantity: { [Op.lte]: 0 } } }) : Promise.resolve(0),
      canSee('warehouse') ? InventoryItem.count({ where: { is_active: true, aog_critical: true, [Op.and]: lowStockLiteral } }) : Promise.resolve(0),
      canSee('shifts') ? Shift.count({ where: { date: todayStr } }) : Promise.resolve(0),
      canSee('users') ? User.count({ where: { is_active: true } }) : Promise.resolve(0),
      canSee('wiki') ? WikiArticle.count({ where: { status: 'PUBLISHED' } }) : Promise.resolve(0),
      canSee('tasks') ? Task.findAll({
        where: {
          is_private: false,
          status: { [Op.in]: ['TODO', 'IN_PROGRESS', 'REVIEW', 'OVERDUE'] },
          [Op.or]: [{ due_date: { [Op.lt]: new Date() } }, { priority: 'CRITICAL' }]
        },
        limit: 8,
        order: [['due_date', 'ASC']],
        include: [{ model: User, as: 'assignee', attributes: ['first_name', 'last_name'] }]
      }) : Promise.resolve([]),
      canSee('maintenance') ? MaintenanceRecord.findAll({
        where: {
          status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'FAILED', 'DEFERRED'] },
          [Op.or]: [
            { priority: { [Op.in]: ['HIGH', 'CRITICAL'] } },
            { severity: 'AOG' }
          ],
          ...(kindSimFilter !== null ? { simulator_id: kindSimFilter } : {})
        },
        limit: 8,
        order: [['scheduled_date', 'ASC']],
        include: [
          { model: Asset, as: 'asset', attributes: ['name', 'serial_number'], required: false },
          { model: Simulator, as: 'simulator', attributes: ['bay_code', 'name', 'station_kind'], required: false }
        ]
      }) : Promise.resolve([]),
      canSee('warehouse') ? InventoryItem.findAll({
        where: { is_active: true, quantity: { [Op.lte]: 0 } },
        limit: 8,
        order: [['aog_critical', 'DESC'], ['name', 'ASC']]
      }) : Promise.resolve([]),
      canSee('simulators') ? Simulator.findAll({
        where: stationKind ? { station_kind: stationKind } : { station_kind: { [Op.ne]: 'FFS_BAY' } },
        order: [['sort_order', 'ASC'], ['bay_code', 'ASC']]
      }).then((rows) => [...rows].sort((a, b) => {
        const ra = KIND_RANK[a.station_kind] ?? 99;
        const rb = KIND_RANK[b.station_kind] ?? 99;
        if (ra !== rb) return ra - rb;
        const sa = Number(a.sort_order) || 0;
        const sb = Number(b.sort_order) || 0;
        if (sa !== sb) return sa - sb;
        return String(a.bay_code || a.code || '').localeCompare(String(b.bay_code || b.code || ''), undefined, { numeric: true });
      })) : Promise.resolve([]),
      canSee('simulators') ? SimulatorQtgRecord.findAll({
        attributes: ['id', 'simulator_id', 'status'],
        ...(kindSimFilter !== null ? { where: { simulator_id: kindSimFilter } } : {})
      }) : Promise.resolve([]),
      canSee('simulators') ? SimulatorDailyLog.findAll({
        where: {
          log_date: todayStr,
          station_kind: stationKind ? stationKind : { [Op.ne]: 'FFS_BAY' }
        },
        include: [{
          model: SimulatorDailyShift,
          as: 'shifts',
          include: [{ model: SimulatorShiftEntry, as: 'entries' }]
        }]
      }) : Promise.resolve([])
    ]);

    const sumRows = (arr) => arr.reduce((a, r) => a + toNumber(r.count, 0), 0);
    const getCount = (arr, label) => toNumber(arr.find((r) => r.label === label)?.count, 0);

    const opsTotal = sumRows(opsByStatus);
    const opsActive = getCount(opsByStatus, 'IN_PROGRESS');
    const opsPlanned = getCount(opsByStatus, 'PLANNED');
    const opsCompleted = getCount(opsByStatus, 'COMPLETED');
    const maintTotal = sumRows(maintByStatus);
    const maintCompleted = getCount(maintByStatus, 'COMPLETED');
    const maintOpen = getCount(maintByStatus, 'SCHEDULED') + getCount(maintByStatus, 'IN_PROGRESS') + getCount(maintByStatus, 'DEFERRED');
    const maintFailed = getCount(maintByStatus, 'FAILED');
    const tasksTotal = sumRows(tasksByStatus);
    const tasksCompleted = getCount(tasksByStatus, 'DONE');
    const tasksOpen = getCount(tasksByStatus, 'TODO') + getCount(tasksByStatus, 'IN_PROGRESS') + getCount(tasksByStatus, 'REVIEW');
    const readiness = totalAssets > 0 ? pct(activeAssets, totalAssets) : 100;
    const healthyItems = Math.max(0, itemsTotal - lowStock);

    // Simulator Fleet Split: FFS Bays vs Test Places vs IOS Consoles vs Proc. Devices
    const ffsList = allSimulators.filter(s => (s.station_kind || 'FFS_BAY') === 'FFS_BAY');
    const tpList = allSimulators.filter(s => s.station_kind === 'TEST_PLACE');
    const iosList = allSimulators.filter(s => s.station_kind === 'IOS_CONSOLE');
    const procList = allSimulators.filter(s => s.station_kind === 'PROC_DEVICE');
    const ffsMetric = ffsList.length > 0 ? ffsList : allSimulators;
    const ffsOperational = ffsMetric.filter(s => ['READY', 'IN_SORTIE', 'PRE_FLIGHT'].includes(s.status)).length;
    const ffsAog = allSimulators.filter(s => s.status === 'AOG');
    const simReadinessPct = ffsMetric.length > 0 ? pct(ffsOperational, ffsMetric.length) : 100;

    const qtgPass = allQtg.filter(q => q.status === 'PASSED' || q.status === 'TOLERANCE_WARN').length;
    const qtgCompliancePct = allQtg.length > 0 ? pct(qtgPass, allQtg.length) : 100;

    let tpShiftMin = 0;
    let iosShiftMin = 0;
    let procShiftMin = 0;
    let ffsShiftMin = 0;
    let tpNa = 0;
    let iosNa = 0;
    let procNa = 0;
    const tpStatusBySim = new Map(tpList.map(s => [Number(s.id), 'READY']));
    const iosStatusBySim = new Map(iosList.map(s => [Number(s.id), 'READY']));
    const procStatusBySim = new Map(procList.map(s => [Number(s.id), 'READY']));
    for (const log of todayLogs) {
      const sorted = [...(log.shifts || [])].sort((a, b) => (a.shift_number || 0) - (b.shift_number || 0));
      sorted.forEach((sh) => {
        for (const e of (sh.entries || [])) {
          const m = computeTestingDurationMinutes(e.sim_testing_start, e.sim_testing_end);
          const sid = Number(e.simulator_id);
          if (log.station_kind === 'TEST_PLACE') {
            tpShiftMin += m;
            if (tpStatusBySim.has(sid)) {
              if (e.usage_status === 'NA' || e.usage_status === 'IN_USE') tpStatusBySim.set(sid, e.usage_status);
              else if (e.usage_status === 'READY' && tpStatusBySim.get(sid) === 'NA') tpStatusBySim.set(sid, 'READY');
            }
          } else if (log.station_kind === 'IOS_CONSOLE') {
            iosShiftMin += m;
            if (iosStatusBySim.has(sid)) {
              if (e.usage_status === 'NA' || e.usage_status === 'IN_USE') iosStatusBySim.set(sid, e.usage_status);
              else if (e.usage_status === 'READY' && iosStatusBySim.get(sid) === 'NA') iosStatusBySim.set(sid, 'READY');
            }
          } else if (log.station_kind === 'PROC_DEVICE') {
            procShiftMin += m;
            if (procStatusBySim.has(sid)) {
              if (e.usage_status === 'NA' || e.usage_status === 'IN_USE') procStatusBySim.set(sid, e.usage_status);
              else if (e.usage_status === 'READY' && procStatusBySim.get(sid) === 'NA') procStatusBySim.set(sid, 'READY');
            }
          } else if (log.station_kind === 'FFS_BAY') {
            ffsShiftMin += m;
          }
        }
      });
    }
    for (const st of tpStatusBySim.values()) if (st === 'NA') tpNa += 1;
    for (const st of iosStatusBySim.values()) if (st === 'NA') iosNa += 1;
    for (const st of procStatusBySim.values()) if (st === 'NA') procNa += 1;
    const tpShiftHrs = Number((tpShiftMin / 60).toFixed(1));
    const iosShiftHrs = Number((iosShiftMin / 60).toFixed(1));
    const procShiftHrs = Number((procShiftMin / 60).toFixed(1));
    const ffsShiftHrs = Number((ffsShiftMin / 60).toFixed(1));
    const totalStationShiftHrs = Number((tpShiftHrs + iosShiftHrs + procShiftHrs + ffsShiftHrs).toFixed(1));

    const urgentTotal = ffsAog.length + overdueTasks.length + criticalMaint.length + outOfStockItems.length;
    const opsCompPct = opsTotal > 0 ? pct(opsCompleted, opsTotal) : 100;
    const maintCompPct = maintTotal > 0 ? pct(maintCompleted, maintTotal) : 100;
    const stockHealthyPct = itemsTotal > 0 ? pct(healthyItems, itemsTotal) : 100;
    const taskCompPct = tasksTotal > 0 ? pct(tasksCompleted, tasksTotal) : 100;

    const briefParts = [`Command briefing for ${rangeLabel(range)}:`];
    if (canSee('simulators')) {
      const ffsShiftNote = ffsShiftHrs > 0 ? ` and ${ffsShiftHrs} h on Shift-mode FFS bays` : '';
      briefParts.push(`FFS fleet readiness stands at ${fmtPercent(simReadinessPct, 1)} (${ffsOperational}/${ffsMetric.length} bays operational · ${ffsAog.length} AOG · QTG ${fmtPercent(qtgCompliancePct, 0)}). Today's daily stations logged ${tpShiftHrs} h on Test Places (${tpList.length} total, ${tpNa} NA), ${iosShiftHrs} h on IOS Consoles (${iosList.length} total, ${iosNa} NA), ${procShiftHrs} h on Proc. Devices (${procList.length} total, ${procNa} NA)${ffsShiftNote}.`);
    }
    const supportParts = [
      canSee('operations') ? `${opsActive} active sorties` : null,
      canSee('maintenance') ? `${maintOpen} open work orders` : null,
      canSee('warehouse') ? `${aogLowSparesCount} AOG-critical low spares` : null,
      canSee('tasks') ? `${overdueTasks.length} overdue tasks` : null
    ].filter(Boolean);
    if (supportParts.length) {
      briefParts.push(`Across authorized support operations: ${supportParts.join(', ')}.`);
    }
    const brief = briefParts.join(' ');

    const insights = [];
    if ((canSee('simulators') && ffsAog.length > 0) || (canSee('warehouse') && aogLowSparesCount > 0)) {
      insights.push({
        severity: 'danger',
        title: `AOG Exposure: ${canSee('simulators') ? `${ffsAog.length} Grounded Bay(s)` : 'Warehouse Alert'}${canSee('warehouse') ? ` · ${aogLowSparesCount} AOG-Critical Low Spares` : ''}`,
        detail: canSee('simulators') && ffsAog.length > 0
          ? `Grounded units: ${ffsAog.map(s => `${s.bay_code} (${s.name})`).join(', ')}. Immediate maintenance triage required.`
          : 'Replenish AOG-critical warehouse buffers to prevent simulator grounding.'
      });
    }
    if (urgentTotal > 0) {
      const escParts = [
        canSee('maintenance') ? `${criticalMaint.length} Critical/AOG WOs` : null,
        canSee('tasks') ? `${overdueTasks.length} Overdue Tasks` : null,
        canSee('warehouse') ? `${outOfStockItems.length} Stockouts` : null
      ].filter(Boolean);
      if (escParts.length) {
        insights.push({
          severity: 'warning',
          title: `Immediate Escalations: ${escParts.join(' · ')}`,
          detail: 'High-priority interventions listed below for same-day supervisor triage.'
        });
      }
    }
    if (canSee('simulators') || canSee('maintenance') || canSee('shifts')) {
      const readyTitle = [
        canSee('simulators') ? `Simulator Readiness ${fmtPercent(simReadinessPct, 1)} · QTG ${fmtPercent(qtgCompliancePct, 1)}` : null,
        canSee('maintenance') ? `Facility Assets ${fmtPercent(readiness, 1)}` : null
      ].filter(Boolean).join(' · ') || 'Authorized Shift Status';
      const readyDetail = [
        canSee('simulators') ? `Test Places: ${tpList.length - tpNa}/${tpList.length} OK (${tpShiftHrs}h today) · IOS Consoles: ${iosList.length - iosNa}/${iosList.length} OK (${iosShiftHrs}h today) · Proc. Devices: ${procList.length - procNa}/${procList.length} OK (${procShiftHrs}h today)` : null,
        canSee('shifts') ? `${shiftsToday} staff shifts today.` : null
      ].filter(Boolean).join(' · ') || 'Authorized modules monitored.';
      insights.push({
        severity: (!canSee('simulators') || simReadinessPct >= 85) ? 'success' : 'warning',
        title: readyTitle,
        detail: readyDetail
      });
    }
    if (!insights.length) {
      insights.push({
        severity: 'info',
        title: 'Authorized Domain Snapshot Ready',
        detail: `Filtered to ${rangeLabel(range)} based on active role and section permissions.`
      });
    }

    const urgentRows = [
      ...(canSee('simulators') ? ffsAog.map((s) => ({
        domain: 'SIM AOG',
        item: `${s.bay_code} · ${s.name} (${s.aircraft_type})`,
        priority: 'AOG',
        dueOrQty: s.station_kind || 'FFS_BAY',
        ownerOrAsset: s.limitations_mel || 'Grounded — troubleshooting',
        status: 'AOG',
        _badgeTone: 'danger',
        _flag: 'danger'
      })) : []),
      ...(canSee('maintenance') ? criticalMaint.map((m) => ({
        domain: 'MAINT',
        item: m.part_number ? `${m.title} [P/N ${m.part_number}]` : m.title,
        priority: m.severity === 'AOG' ? 'AOG' : m.priority,
        dueOrQty: fmtDateTime(m.scheduled_date),
        ownerOrAsset: m.simulator ? `${m.simulator.bay_code} · ${m.simulator.name}` : (m.asset?.name || 'Facility'),
        status: m.status,
        _badgeTone: m.severity === 'AOG' || m.status === 'FAILED' ? 'danger' : 'warning',
        _flag: m.severity === 'AOG' || m.status === 'FAILED' ? 'danger' : 'warning'
      })) : []),
      ...(canSee('warehouse') ? outOfStockItems.map((i) => ({
        domain: i.aog_critical ? 'AOG STK' : 'STOCK',
        item: `${i.name} (${i.sku})`,
        priority: i.aog_critical ? 'AOG CRIT' : 'CRITICAL',
        dueOrQty: `Qty: ${i.quantity} (Min ${i.min_stock})`,
        ownerOrAsset: i.supplier || '—',
        status: 'OUT OF STOCK',
        _badgeTone: 'danger',
        _flag: 'danger'
      })) : []),
      ...(canSee('tasks') ? overdueTasks.map((t) => ({
        domain: 'TASK',
        item: t.title,
        priority: t.priority,
        dueOrQty: fmtDateTime(t.due_date),
        ownerOrAsset: fullName(t.assignee, 'Unassigned'),
        status: t.status,
        _badgeTone: 'danger',
        _flag: 'danger'
      })) : [])
    ];

    const urgentTable = {
      name: 'Priority Urgent Action Items',
      priority: 'high',
      note: 'Cross-module escalations filtered to authorized sections.',
      columns: [
        { header: 'Domain', key: 'domain', width: 12, type: 'badge' },
        { header: 'Item / Title', key: 'item', width: 32 },
        { header: 'Priority', key: 'priority', width: 11 },
        { header: 'Due / Level', key: 'dueOrQty', width: 16, printHidden: true },
        { header: 'Bay / Owner / Asset', key: 'ownerOrAsset', width: 22 },
        { header: 'Status', key: 'status', width: 14, type: 'badge' }
      ],
      rows: urgentRows
    };

    const kpiRow = (domain, metric, value, flag) => ({ domain, metric, value, _badgeTone: flag || 'info', _flag: flag });
    const scorecardTable = {
      name: 'Platform KPI Scorecard',
      note: 'Consolidated cross-module volumetric telemetry for authorized sections.',
      columns: [
        { header: 'Module', key: 'domain', width: 18, type: 'badge' },
        { header: 'Metric', key: 'metric', width: 52 },
        { header: 'Value', key: 'value', width: 16, type: 'number', align: 'right' }
      ],
      rows: [
        ...(canSee('simulators') ? [
          kpiRow('SIMULATORS', 'FFS Bays — Operational / Ready', ffsOperational, ffsAog.length > 0 ? 'warning' : 'success'),
          kpiRow('SIMULATORS', 'Test Places — Total / NA Today', tpList.length, tpNa > 0 ? 'warning' : 'info'),
          kpiRow('SIMULATORS', 'IOS Consoles — Total / NA Today', iosList.length, iosNa > 0 ? 'warning' : 'info'),
          kpiRow('SIMULATORS', 'Proc. Devices — Total / NA Today', procList.length, procNa > 0 ? 'warning' : 'info')
        ] : []),
        ...(canSee('operations') ? [
          kpiRow('OPERATIONS', 'Sorties & Operations — Total in period', opsTotal, 'info'),
          kpiRow('OPERATIONS', 'Sorties & Operations — In Progress', opsActive, 'primary')
        ] : []),
        ...(canSee('maintenance') ? [
          kpiRow('MAINTENANCE', 'Maintenance & Snags — Open / Pending', maintOpen, maintOpen > 0 ? 'warning' : 'success'),
          kpiRow('ASSETS', 'Facility Assets — Active units', activeAssets, readiness >= 85 ? 'success' : 'warning')
        ] : []),
        ...(canSee('warehouse') ? [
          kpiRow('WAREHOUSE', 'Warehouse — AOG Critical Low Spares', aogLowSparesCount, aogLowSparesCount > 0 ? 'danger' : 'success'),
          kpiRow('WAREHOUSE', 'Warehouse — Out of Stock SKUs', outOfStockCount, outOfStockCount > 0 ? 'danger' : 'success')
        ] : []),
        ...(canSee('tasks') ? [
          kpiRow('TASKS', 'Tasks — Open (TODO / In Progress / Review)', tasksOpen, 'primary')
        ] : []),
        ...(canSee('shifts') ? [
          kpiRow('SHIFTS', 'Workforce Shifts — Scheduled today', shiftsToday, 'info')
        ] : []),
        ...(canSee('users') ? [
          kpiRow('USERS', 'Users — Active accounts', usersActive, 'success')
        ] : []),
        ...(canSee('wiki') ? [
          kpiRow('WIKI', 'Wiki — Published SOP articles', wikiPublished, 'info')
        ] : [])
      ]
    };

    const kpiCards = [
      ...(canSee('simulators') ? [
        { label: 'FFS Ready', value: `${ffsOperational}/${ffsMetric.length}`, rawValue: ffsOperational, sublabel: `${ffsAog.length} AOG · QTG ${fmtPercent(qtgCompliancePct, 0)}`, tone: ffsAog.length > 0 ? 'danger' : 'success' },
        { label: 'TP / IOS Hrs', value: `${totalStationShiftHrs.toFixed(1)} h`, rawValue: totalStationShiftHrs, sublabel: `TP ${tpNa} NA · IOS ${iosNa} NA`, tone: (tpNa + iosNa) > 0 ? 'warning' : 'info' }
      ] : []),
      ...(canSee('maintenance') ? [
        { label: 'Open Maint.', value: fmtNumber(maintOpen), rawValue: maintOpen, numFmt: '#,##0', sublabel: `${criticalMaint.length} critical/AOG`, tone: criticalMaint.length > 0 ? 'warning' : 'success' }
      ] : []),
      ...(canSee('warehouse') ? [
        { label: 'Stock Alerts', value: fmtNumber(lowStock), rawValue: lowStock, numFmt: '#,##0', sublabel: `${aogLowSparesCount} AOG critical low`, tone: aogLowSparesCount > 0 || outOfStockCount > 0 ? 'danger' : (lowStock > 0 ? 'warning' : 'success') }
      ] : []),
      ...(canSee('operations') ? [
        { label: 'Sorties', value: fmtNumber(opsTotal), rawValue: opsTotal, numFmt: '#,##0', sublabel: `${opsActive} active · ${opsCompleted} done`, tone: 'info' }
      ] : []),
      ...(canSee('tasks') ? [
        { label: 'Open Tasks', value: fmtNumber(tasksOpen), rawValue: tasksOpen, numFmt: '#,##0', sublabel: `${overdueTasks.length} overdue`, tone: overdueTasks.length > 0 ? 'danger' : 'primary' }
      ] : [])
    ].slice(0, 4);

    const gaugeItems = [
      ...(canSee('simulators') ? [
        { label: 'FFS Readiness', valueLabel: fmtPercent(simReadinessPct, 0), percent: simReadinessPct, sublabel: `${ffsOperational}/${ffsMetric.length} bays ready`, tone: simReadinessPct >= 85 ? 'success' : 'danger' },
        { label: 'QTG Compliance', valueLabel: fmtPercent(qtgCompliancePct, 0), percent: qtgCompliancePct, sublabel: `${qtgPass}/${allQtg.length} tests passed`, tone: qtgCompliancePct >= 85 ? 'info' : 'warning' }
      ] : []),
      ...(canSee('warehouse') ? [
        { label: 'Warehouse Health', valueLabel: fmtPercent(stockHealthyPct, 0), percent: stockHealthyPct, sublabel: `${aogLowSparesCount} AOG spares low`, tone: aogLowSparesCount > 0 ? 'danger' : (stockHealthyPct >= 85 ? 'success' : 'warning') }
      ] : []),
      ...(canSee('operations') ? [
        { label: 'Ops Closure', valueLabel: fmtPercent(opsCompPct, 0), percent: opsCompPct, sublabel: `${opsCompleted}/${opsTotal} sorties closed`, tone: opsCompPct >= 75 ? 'info' : 'warning' }
      ] : []),
      ...(canSee('maintenance') ? [
        { label: 'Maint. Closure', valueLabel: fmtPercent(maintCompPct, 0), percent: maintCompPct, sublabel: `${maintCompleted}/${maintTotal} WOs closed`, tone: maintCompPct >= 80 ? 'success' : 'warning' }
      ] : []),
      ...(canSee('tasks') ? [
        { label: 'Tasks SLA', valueLabel: fmtPercent(taskCompPct, 0), percent: taskCompPct, sublabel: `${tasksCompleted}/${tasksTotal} tasks done`, tone: taskCompPct >= 75 ? 'success' : 'warning' }
      ] : [])
    ].slice(0, 3);

    const pillarItems = [
      ...(canSee('simulators') ? [
        { label: 'FFS Simulator Fleet Availability', valueLabel: fmtPercent(simReadinessPct, 1), percent: simReadinessPct, tone: simReadinessPct >= 90 ? 'success' : 'warning', detail: `${ffsOperational}/${ffsMetric.length} operational · ${ffsAog.length} AOG` },
        { label: 'Test Places & IOS Consoles Readiness', valueLabel: fmtPercent(pct((tpList.length + iosList.length) - (tpNa + iosNa), Math.max(1, tpList.length + iosList.length)), 1), percent: pct((tpList.length + iosList.length) - (tpNa + iosNa), Math.max(1, tpList.length + iosList.length)), tone: (tpNa + iosNa) === 0 ? 'success' : 'warning', detail: `TP ${tpList.length - tpNa}/${tpList.length} (${tpShiftHrs}h) · IOS ${iosList.length - iosNa}/${iosList.length} (${iosShiftHrs}h)` },
        { label: 'FSTD Quarterly QTG Compliance', valueLabel: fmtPercent(qtgCompliancePct, 1), percent: qtgCompliancePct, tone: qtgCompliancePct >= 85 ? 'info' : 'warning', detail: `${qtgPass}/${allQtg.length} QTG test records passed` }
      ] : []),
      ...(canSee('warehouse') ? [
        { label: 'Warehouse Spare Parts Buffers', valueLabel: fmtPercent(stockHealthyPct, 1), percent: stockHealthyPct, tone: aogLowSparesCount > 0 ? 'danger' : (stockHealthyPct >= 85 ? 'success' : 'warning'), detail: `${healthyItems}/${itemsTotal} SKUs healthy · ${aogLowSparesCount} AOG-critical low` }
      ] : []),
      ...(canSee('maintenance') ? [
        { label: 'Maintenance Closure Rate', valueLabel: fmtPercent(maintCompPct, 1), percent: maintCompPct, tone: maintCompPct >= 80 ? 'success' : 'warning', detail: `${maintCompleted} closed · ${maintFailed} failed` }
      ] : []),
      ...((canSee('operations') || canSee('tasks')) ? [
        {
          label: 'Sorties & Task Deliverable SLA',
          valueLabel: fmtPercent(canSee('operations') && canSee('tasks') ? (opsCompPct + taskCompPct) / 2 : (canSee('operations') ? opsCompPct : taskCompPct), 1),
          percent: canSee('operations') && canSee('tasks') ? (opsCompPct + taskCompPct) / 2 : (canSee('operations') ? opsCompPct : taskCompPct),
          tone: opsCompPct >= 75 ? 'info' : 'warning',
          detail: [
            canSee('operations') ? `${opsCompleted}/${opsTotal} sorties` : null,
            canSee('tasks') ? `${tasksCompleted}/${tasksTotal} tasks` : null
          ].filter(Boolean).join(' · ')
        }
      ] : [])
    ];

    const workloadLabels = [];
    const workloadDone = [];
    const workloadOpen = [];
    if (canSee('operations')) { workloadLabels.push('Operations'); workloadDone.push(opsCompleted); workloadOpen.push(opsActive + opsPlanned); }
    if (canSee('maintenance')) { workloadLabels.push('Maint.'); workloadDone.push(maintCompleted); workloadOpen.push(maintOpen); }
    if (canSee('tasks')) { workloadLabels.push('Tasks'); workloadDone.push(tasksCompleted); workloadOpen.push(tasksOpen); }

    const pulseBlocks = [];
    if (canSee('operations') && workloadLabels.length) {
      pulseBlocks.push({
        type: 'chartPair',
        height: 196,
        left: {
          type: 'donut',
          title: 'Operations Status Mix',
          labels: opsByStatus.map((r) => r.label),
          values: opsByStatus.map((r) => toNumber(r.count, 0))
        },
        right: {
          type: 'groupedBar',
          title: 'Completed vs Active Workload',
          labels: workloadLabels,
          series: [
            { name: 'Done', data: workloadDone, color: COLORS.teal },
            { name: 'Open', data: workloadOpen, color: COLORS.accent }
          ]
        }
      });
    } else if (workloadLabels.length) {
      pulseBlocks.push({
        type: 'chart',
        height: 196,
        chart: {
          type: 'groupedBar',
          title: 'Completed vs Active Workload',
          labels: workloadLabels,
          series: [
            { name: 'Done', data: workloadDone, color: COLORS.teal },
            { name: 'Open', data: workloadOpen, color: COLORS.accent }
          ]
        }
      });
    }
    if (scorecardTable.rows.length) {
      pulseBlocks.push({ type: 'table', table: scorecardTable });
    }

    const pages = [
      {
        eyebrow: 'SECTION 01 · COMMAND CENTER',
        title: 'Situational Command Center',
        subtitle: 'Authorized domain readiness, compliance, warehouse buffers & strategic scorecard',
        blocks: [
          ...(gaugeItems.length ? [{ type: 'gaugeBand', items: gaugeItems }] : []),
          { type: 'brief', title: 'Executive Situation Brief', text: brief },
          ...(pillarItems.length ? [{
            type: 'scorecard',
            title: 'Domain Health Scorecard',
            subtitle: 'Normalized operational completion and availability benchmarks',
            items: pillarItems
          }] : [])
        ]
      },
      {
        eyebrow: 'SECTION 02 · RISK & ESCALATION',
        title: 'Priority Escalations & Immediate Actions',
        subtitle: 'Escalations filtered by role & section permissions',
        blocks: [
          { type: 'alerts', items: insights },
          ...(kpiCards.length ? [{ type: 'kpis', variant: 'compact-row', items: kpiCards }] : []),
          ...(urgentRows.length ? [{ type: 'table', table: urgentTable }] : [])
        ]
      },
      ...(pulseBlocks.length ? [{
        eyebrow: 'SECTION 03 · TELEMETRY & VOLUMES',
        title: 'Operational Pulse & Volumetric Scorecard',
        subtitle: 'Execution balance and authorized module activity ledger',
        blocks: pulseBlocks
      }] : [])
    ];

    const coverHighlights = [
      canSee('simulators') ? { label: 'FFS Readiness / QTG', value: `${fmtPercent(simReadinessPct, 0)} / ${fmtPercent(qtgCompliancePct, 0)}` } : null,
      { label: 'Urgent Escalations', value: fmtNumber(urgentTotal) },
      canSee('simulators') ? { label: 'Station Shift Hrs', value: `${totalStationShiftHrs.toFixed(1)} h` } : (canSee('operations') ? { label: 'Active Sorties', value: fmtNumber(opsActive) } : null)
    ].filter(Boolean).slice(0, 3);

    return {
      moduleKey: 'dashboard',
      docCode: 'CAE-EXEC-01',
      theme: 'dashboard',
      orientation: 'portrait',
      coverHighlights,
      filters: [
        { label: 'Snapshot Date', value: fmtDate(new Date()) },
        { label: 'Period Scope', value: rangeLabel(range) },
        ...(stationKind ? [{ label: 'Device Class', value: stationKind === 'TEST_PLACE' ? 'Test Places' : (stationKind === 'IOS_CONSOLE' ? 'IOS Consoles' : 'Proc. Devices') }] : [])
      ],
      pages
    };
  }
};
