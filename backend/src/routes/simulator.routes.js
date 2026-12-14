// =============================================================================
// routes/simulator.routes.js — CAE Flight Simulators, Subsystems & QTG API
// =============================================================================
'use strict';

const router = require('express').Router();
const { Op } = require('sequelize');
const {
  Simulator,
  SimulatorSubsystem,
  SimulatorQtgRecord,
  SimulatorDailyLog,
  SimulatorDailyShift,
  SimulatorShiftEntry,
  TestPlaceDailyPlan,
  Operation,
  OperationType,
  MaintenanceRecord,
  PlannedMaintenanceTask,
  Task,
  InventoryItem,
  StockMovement,
  WikiArticle,
  User,
  sequelize
} = require('../models');
const { validateIdParam } = require('../middleware/validation.middleware');
const { authorize } = require('../middleware/auth.middleware');
const { getHiddenSectionKeysForUser } = require('../middleware/section-access.middleware');
const { broadcastOperationalAlert } = require('../services/proactive-alerts.service');
const { emitDomainUpdate } = require('../config/socket');
const { parseTestPlaceScheduleBuffer, summarizePlanEntries } = require('../services/test-place-schedule-parser.service');
const {
  DEFAULT_SUBSYSTEM_TEMPLATES,
  VALID_SIM_STATUSES,
  VALID_STATION_KINDS,
  VALID_SCHEDULING_MODES,
  VALID_SHIFT_USAGE_STATUSES,
  VALID_QTG_STATUSES,
  sanitizeSimulatorPayload,
  sanitizeSubsystemPayload,
  sanitizeQtgPayload,
  computeSimulatorTelemetry,
  computeStationHoursSummary,
  aggregateFleetReplacedComponents,
  normalizeHhMm,
  computeTestingDurationMinutes,
  computeScheduledHoursForStationDay,
  deriveEntryUsageStatus,
  buildTimelineShiftBlocks,
  buildTimelineMaintenanceBlocks
} = require('../services/simulator-helpers.service');

async function loadShiftEntriesBySimulator(simulatorIds = []) {
  const ids = [...new Set((simulatorIds || []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
  const map = new Map();
  if (!ids.length) return map;

  const rows = await SimulatorShiftEntry.findAll({
    where: { simulator_id: { [Op.in]: ids } },
    attributes: ['simulator_id', 'usage_status', 'sim_testing_start', 'sim_testing_end'],
    include: [{
      model: SimulatorDailyShift,
      as: 'shift',
      attributes: ['id'],
      required: true,
      include: [{
        model: SimulatorDailyLog,
        as: 'dailyLog',
        attributes: ['log_date'],
        required: true
      }]
    }]
  });

  for (const r of rows) {
    const p = r.get({ plain: true });
    const simId = Number(p.simulator_id);
    const logDate = p.shift?.dailyLog?.log_date;
    if (!simId || !logDate) continue;
    if (!map.has(simId)) map.set(simId, []);
    map.get(simId).push({
      log_date: logDate,
      usage_status: p.usage_status,
      sim_testing_start: p.sim_testing_start,
      sim_testing_end: p.sim_testing_end
    });
  }
  return map;
}
const { expandOccurrencesInRange } = require('../services/planned-recurrence.service');

// ── Shared Daily-Sheet Orchestrator ──────────────────────────────────────────
function resolveSheetDate(raw) {
  const s = String(raw || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return new Date().toISOString().slice(0, 10);
}

function resolveStationKind(raw, fallback = 'TEST_PLACE') {
  const up = String(raw || fallback).trim().toUpperCase();
  return VALID_STATION_KINDS.has(up) ? up : fallback;
}

const DEVICE_CLASS_RANK = { TEST_PLACE: 0, IOS_CONSOLE: 1, PROC_DEVICE: 2, FFS_BAY: 3 };

function sortSimulatorsByDeviceClass(rows) {
  return [...(rows || [])].sort((a, b) => {
    const ka = DEVICE_CLASS_RANK[a?.station_kind || 'TEST_PLACE'] ?? 99;
    const kb = DEVICE_CLASS_RANK[b?.station_kind || 'TEST_PLACE'] ?? 99;
    if (ka !== kb) return ka - kb;
    const sa = Number(a?.sort_order) || 0;
    const sb = Number(b?.sort_order) || 0;
    if (sa !== sb) return sa - sb;
    const labelA = String(a?.bay_code || a?.code || a?.name || '');
    const labelB = String(b?.bay_code || b?.code || b?.name || '');
    const cmp = labelA.localeCompare(labelB, undefined, { numeric: true, sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return String(a?.name || '').localeCompare(String(b?.name || ''), undefined, { numeric: true, sensitivity: 'base' });
  });
}

function summarizeEffectiveStationStatuses(shifts, stationIds) {
  const ordered = [...(shifts || [])].sort(
    (a, b) => (Number(a.shift_number) || 0) - (Number(b.shift_number) || 0) || (Number(a.id) || 0) - (Number(b.id) || 0)
  );
  const effectiveByStation = new Map();
  for (const sid of stationIds) {
    effectiveByStation.set(Number(sid), 'READY');
  }

  for (const sh of ordered) {
    for (const e of (sh.entries || [])) {
      const sid = Number(e.simulator_id);
      if (!effectiveByStation.has(sid)) continue;
      if (e.usage_status === 'NA' || e.usage_status === 'IN_USE') {
        effectiveByStation.set(sid, e.usage_status);
      } else if (e.usage_status === 'READY' && effectiveByStation.get(sid) === 'NA') {
        // Station recovered on a later shift
        effectiveByStation.set(sid, 'READY');
      }
    }
  }

  let inUseCount = 0;
  let readyCount = 0;
  let naCount = 0;
  for (const status of effectiveByStation.values()) {
    if (status === 'IN_USE') inUseCount += 1;
    else if (status === 'NA') naCount += 1;
    else readyCount += 1;
  }
  return { inUseCount, readyCount, naCount };
}

function groupBySimulatorId(rows) {
  const map = new Map();
  for (const r of rows) {
    const plain = typeof r.get === 'function' ? r.get({ plain: true }) : r;
    const simId = Number(plain.simulator_id);
    if (!map.has(simId)) map.set(simId, []);
    map.get(simId).push(plain);
  }
  return map;
}

function prevDateIso(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return dt.toISOString().slice(0, 10);
}

function cleanEntryText(val, maxLen) {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const s = String(val).trim();
  return s ? s.slice(0, maxLen) : null;
}

function resolveShiftPreset(stations, shiftIndexZeroBased) {
  for (const st of stations || []) {
    const presets = st?.schedule_config?.shift_presets;
    if (Array.isArray(presets) && presets[shiftIndexZeroBased]) {
      return presets[shiftIndexZeroBased];
    }
  }
  return null;
}

async function ensureDailySheetData(dateStr, stationKind, userId = null, { readOnly = false } = {}) {
  const [stations, activeStaff, schedulePlanRow] = await Promise.all([
    Simulator.findAll({
      where: { station_kind: stationKind, scheduling_mode: 'SHIFTS' },
      order: [['sort_order', 'ASC'], ['bay_code', 'ASC'], ['id', 'ASC']]
    }),
    User.findAll({
      where: { is_active: true },
      attributes: ['id', 'first_name', 'last_name', 'username', 'job_title'],
      order: [['first_name', 'ASC'], ['last_name', 'ASC']]
    }),
    stationKind === 'TEST_PLACE'
      ? TestPlaceDailyPlan.findOne({ where: { plan_date: dateStr } }).catch(() => null)
      : Promise.resolve(null)
  ]);
  const schedulePlan = schedulePlanRow ? schedulePlanRow.get({ plain: true }) : null;

  const firstCfg = stations.find(s => s.schedule_config)?.schedule_config || null;
  const defaultReadiness = normalizeHhMm(firstCfg?.operating_start, '06:30');
  const defaultLogout = normalizeHhMm(firstCfg?.operating_end, '18:00');
  const defaultPostTest = defaultLogout;

  const SHIFT_USER_INCLUDES = [
    { model: User, as: 'lead', attributes: ['id', 'first_name', 'last_name', 'username'], required: false },
    { model: User, as: 'signer', attributes: ['id', 'first_name', 'last_name', 'username'], required: false }
  ];

  const stationIds = stations.map(s => Number(s.id));
  const stationMap = new Map(stations.map(s => [Number(s.id), s.get({ plain: true })]));
  const toStationSummary = (station) => (station ? {
    id: station.id,
    code: station.code,
    name: station.name,
    bay_code: station.bay_code,
    station_kind: station.station_kind,
    scheduling_mode: station.scheduling_mode,
    schedule_config: station.schedule_config || null,
    status: station.status,
    aircraft_type: station.aircraft_type,
    limitations_mel: station.limitations_mel,
    sort_order: station.sort_order
  } : null);

  let dailyLog = await SimulatorDailyLog.findOne({ where: { log_date: dateStr, station_kind: stationKind } });
  if (!dailyLog && !readOnly) {
    try {
      [dailyLog] = await SimulatorDailyLog.findOrCreate({
        where: { log_date: dateStr, station_kind: stationKind },
        defaults: {
          log_date: dateStr,
          station_kind: stationKind,
          system_readiness_time: defaultReadiness,
          post_testing_time: defaultPostTest,
          logout_time: defaultLogout,
          updated_by: userId || null
        }
      });
    } catch (err) {
      if (err.name !== 'SequelizeUniqueConstraintError') throw err;
      dailyLog = await SimulatorDailyLog.findOne({ where: { log_date: dateStr, station_kind: stationKind } });
    }
  }

  // Read-only virtual sheet when no log exists yet (prevents GET requests from polluting DB)
  if (!dailyLog) {
    const preset1 = resolveShiftPreset(stations, 0);
    const virtualLog = {
      id: null,
      log_date: dateStr,
      station_kind: stationKind,
      system_readiness_time: defaultReadiness,
      post_testing_time: defaultPostTest,
      logout_time: defaultLogout,
      general_notes: null,
      updated_by: null
    };
    const virtualEntries = stations.map((st, idx) => {
      const plainSt = st.get({ plain: true });
      return {
        id: -(idx + 1),
        shift_id: -1,
        simulator_id: plainSt.id,
        usage_status: plainSt.status === 'AOG' ? 'NA' : 'READY',
        sim_testing_start: '00:00',
        sim_testing_end: '00:00',
        test_program: null,
        test_leader_name: null,
        mission_name: null,
        instructor_name: null,
        pilot_name: null,
        copilot_name: null,
        weather_profile: null,
        scenario_code: null,
        notes: null,
        duration_minutes: 0,
        station: toStationSummary(plainSt)
      };
    });
    const virtualShifts = [{
      id: -1,
      daily_log_id: null,
      shift_number: 1,
      shift_name: preset1?.name || 'SHIFT 1',
      pre_flight_test_time: normalizeHhMm(preset1?.pre_flight, '06:40'),
      lead_user_id: null,
      signed_off_at: null,
      signed_off_by: null,
      lead: null,
      signer: null,
      entries: virtualEntries
    }];
    const { inUseCount, readyCount, naCount } = summarizeEffectiveStationStatuses(virtualShifts, stationIds);
    return {
      log: virtualLog,
      shifts: virtualShifts,
      stations: stations.map(s => s.get({ plain: true })),
      staff: activeStaff.map(u => u.get({ plain: true })),
      schedule_plan: schedulePlan,
      summary: {
        total_stations: stations.length,
        in_use_count: inUseCount,
        ready_count: readyCount,
        na_count: naCount,
        total_session_minutes: 0
      }
    };
  }

  let shifts = await SimulatorDailyShift.findAll({
    where: { daily_log_id: dailyLog.id },
    include: SHIFT_USER_INCLUDES,
    order: [['shift_number', 'ASC'], ['id', 'ASC']]
  });

  if (shifts.length === 0 && !readOnly) {
    const preset1 = resolveShiftPreset(stations, 0);
    try {
      const [s1] = await SimulatorDailyShift.findOrCreate({
        where: { daily_log_id: dailyLog.id, shift_number: 1 },
        defaults: {
          daily_log_id: dailyLog.id,
          shift_number: 1,
          shift_name: preset1?.name || 'SHIFT 1',
          pre_flight_test_time: normalizeHhMm(preset1?.pre_flight, '06:40'),
          lead_user_id: null
        }
      });
      const hydratedS1 = await SimulatorDailyShift.findByPk(s1.id, { include: SHIFT_USER_INCLUDES });
      shifts = [hydratedS1 || s1];
    } catch (err) {
      if (err.name !== 'SequelizeUniqueConstraintError') throw err;
      shifts = await SimulatorDailyShift.findAll({
        where: { daily_log_id: dailyLog.id },
        include: SHIFT_USER_INCLUDES,
        order: [['shift_number', 'ASC'], ['id', 'ASC']]
      });
    }
  }

  // Batch-load all shift entries in one query (eliminates N+1)
  const shiftIds = shifts.map(s => Number(s.id));
  const allEntries = shiftIds.length
    ? await SimulatorShiftEntry.findAll({ where: { shift_id: { [Op.in]: shiftIds } } })
    : [];
  const entriesByShift = new Map();
  for (const e of allEntries) {
    const sid = Number(e.shift_id);
    if (!entriesByShift.has(sid)) entriesByShift.set(sid, []);
    entriesByShift.get(sid).push(e);
  }

  const hydratedShifts = [];
  let totalSessionMinutes = 0;

  for (let idx = 0; idx < shifts.length; idx++) {
    const shiftPlain = shifts[idx].get({ plain: true });
    let entries = entriesByShift.get(Number(shiftPlain.id)) || [];

    const existingSimIds = new Set(entries.map(e => Number(e.simulator_id)));
    const missingStations = stations.filter(st => !existingSimIds.has(Number(st.id)));
    if (missingStations.length > 0 && !readOnly) {
      await SimulatorShiftEntry.bulkCreate(
        missingStations.map(st => ({
          shift_id: shiftPlain.id,
          simulator_id: st.id,
          usage_status: st.status === 'AOG' ? 'NA' : 'READY',
          sim_testing_start: '00:00',
          sim_testing_end: '00:00',
          notes: null,
          updated_by: userId || null
        })),
        { ignoreDuplicates: true }
      );
      entries = await SimulatorShiftEntry.findAll({ where: { shift_id: shiftPlain.id } });
    }

    const plainEntries = entries.map(e => e.get({ plain: true }));
    if (missingStations.length > 0 && readOnly) {
      missingStations.forEach((st, mIdx) => {
        plainEntries.push({
          id: -(shiftPlain.id * 1000 + mIdx + 1),
          shift_id: shiftPlain.id,
          simulator_id: st.id,
          usage_status: st.status === 'AOG' ? 'NA' : 'READY',
          sim_testing_start: '00:00',
          sim_testing_end: '00:00',
          test_program: null,
          test_leader_name: null,
          mission_name: null,
          instructor_name: null,
          pilot_name: null,
          copilot_name: null,
          weather_profile: null,
          scenario_code: null,
          notes: null
        });
      });
    }

    const enrichedEntries = plainEntries
      .filter(e => stationIds.includes(Number(e.simulator_id)))
      .map(plain => {
        const station = stationMap.get(Number(plain.simulator_id)) || null;
        const durMin = computeTestingDurationMinutes(plain.sim_testing_start, plain.sim_testing_end, { usageStatus: plain.usage_status });
        totalSessionMinutes += durMin;
        return {
          ...plain,
          duration_minutes: durMin,
          station: toStationSummary(station)
        };
      })
      .sort((a, b) => {
        const sa = a.station?.sort_order ?? 999;
        const sb = b.station?.sort_order ?? 999;
        if (sa !== sb) return sa - sb;
        return String(a.station?.bay_code || '').localeCompare(String(b.station?.bay_code || ''));
      });

    hydratedShifts.push({
      ...shiftPlain,
      entries: enrichedEntries
    });
  }

  const { inUseCount, readyCount, naCount } = summarizeEffectiveStationStatuses(hydratedShifts, stationIds);

  return {
    log: dailyLog.get({ plain: true }),
    shifts: hydratedShifts,
    stations: stations.map(s => s.get({ plain: true })),
    staff: activeStaff.map(u => u.get({ plain: true })),
    schedule_plan: schedulePlan,
    summary: {
      total_stations: stations.length,
      in_use_count: inUseCount,
      ready_count: readyCount,
      na_count: naCount,
      total_session_minutes: totalSessionMinutes
    }
  };
}

// ── Static routes MUST stay before /:id ──────────────────────────────────────

// GET /simulators/crew-suggestions — distinct recent external instructor/pilot/mission/scenario/customer names
router.get('/crew-suggestions', async (req, res, next) => {
  try {
    const hiddenSections = await getHiddenSectionKeysForUser(req.user);
    const canReadOps = !hiddenSections.has('operations');
    const [recentOps, recentShifts] = await Promise.all([
      canReadOps ? Operation.findAll({
        attributes: ['mission_name', 'instructor_name', 'pilot_name', 'copilot_name', 'scenario_code', 'customer_operator', 'weather_profile'],
        order: [['id', 'DESC']],
        limit: 250
      }) : Promise.resolve([]),
      SimulatorShiftEntry.findAll({
        attributes: ['test_program', 'test_leader_name', 'mission_name', 'instructor_name', 'pilot_name', 'copilot_name', 'scenario_code', 'weather_profile'],
        order: [['id', 'DESC']],
        limit: 250
      })
    ]);

    const addUnique = (set, val) => {
      const s = String(val || '').trim();
      if (s && set.size < 40) set.add(s);
    };

    const instructors = new Set();
    const pilots = new Set();
    const missions = new Set();
    const scenarios = new Set();
    const customers = new Set();

    const testProgramsMap = new Map([
      ['full', 'Full'],
      ['jtac', 'JTAC'],
      ['pmt', 'PMT'],
      ['smt', 'SMT']
    ]);
    const testLeadersMap = new Map();

    for (const row of [...recentOps, ...recentShifts]) {
      addUnique(instructors, row.instructor_name);
      addUnique(pilots, row.pilot_name);
      addUnique(pilots, row.copilot_name);
      addUnique(missions, row.mission_name);
      addUnique(scenarios, row.scenario_code);
      if (row.customer_operator) addUnique(customers, row.customer_operator);
      if (row.test_program) {
        const prog = String(row.test_program).trim();
        if (prog && !testProgramsMap.has(prog.toLowerCase()) && testProgramsMap.size < 40) {
          testProgramsMap.set(prog.toLowerCase(), prog);
        }
      }
      if (row.test_leader_name) {
        const leader = String(row.test_leader_name).trim();
        if (leader && !testLeadersMap.has(leader.toLowerCase()) && testLeadersMap.size < 60) {
          testLeadersMap.set(leader.toLowerCase(), leader);
        }
      }
    }

    res.json({
      success: true,
      data: {
        instructors: [...instructors],
        pilots: [...pilots],
        missions: [...missions],
        scenarios: [...scenarios],
        customers: [...customers],
        test_programs: [...testProgramsMap.values()],
        test_leaders: [...testLeadersMap.values()]
      }
    });
  } catch (err) { next(err); }
});

// GET /simulators/daily-sheet — unified daily shifts & usage sheet for SHIFTS-mode stations
router.get('/daily-sheet', async (req, res, next) => {
  try {
    const dateStr = resolveSheetDate(req.query.date);
    const stationKind = resolveStationKind(req.query.station_kind, 'TEST_PLACE');
    const isViewer = req.user?.role?.name === 'viewer';
    const data = await ensureDailySheetData(dateStr, stationKind, req.user?.id || null, { readOnly: isViewer });
    res.json({ success: true, data });
  } catch (err) { next(err); }
});

// GET /simulators/daily-sheet/timeline — aggregated 24h timeline blocks (shifts + maintenance) for Test Shift Schedule
router.get('/daily-sheet/timeline', async (req, res, next) => {
  try {
    const dateStr = resolveSheetDate(req.query.date);
    const prevDateStr = prevDateIso(dateStr);
    const rawKindFilter = String(req.query.station_kind || '').trim().toUpperCase();
    const kindFilter = (rawKindFilter && VALID_STATION_KINDS.has(rawKindFilter) && rawKindFilter !== 'FFS_BAY')
      ? rawKindFilter
      : null;
    // Widen maintenance window by ±14h so local-time client days never clip near midnight
    const dayStartBuffered = new Date(new Date(`${dateStr}T00:00:00.000Z`).getTime() - 14 * 3600000);
    const dayEndBuffered = new Date(new Date(`${dateStr}T23:59:59.999Z`).getTime() + 14 * 3600000);

    const [allSims, dayMaint, plannedOccs, prevLogs, dailyPlanRow] = await Promise.all([
      Simulator.findAll({
        where: kindFilter ? { station_kind: kindFilter } : { station_kind: { [Op.ne]: 'FFS_BAY' } },
        attributes: ['id', 'bay_code', 'code', 'name', 'station_kind', 'scheduling_mode', 'status', 'daily_available_hours', 'schedule_config', 'sort_order']
      }),
      MaintenanceRecord.findAll({
        where: {
          simulator_id: { [Op.ne]: null },
          status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'] },
          scheduled_date: { [Op.between]: [dayStartBuffered, dayEndBuffered] }
        },
        attributes: ['id', 'simulator_id', 'title', 'scheduled_date', 'downtime_hours', 'status', 'severity']
      }),
      expandOccurrencesInRange(dateStr, dateStr, 1).catch(() => []),
      SimulatorDailyLog.findAll({
        where: { log_date: prevDateStr },
        include: [{
          model: SimulatorDailyShift,
          as: 'shifts',
          include: [{ model: SimulatorShiftEntry, as: 'entries' }]
        }]
      }).catch(() => []),
      TestPlaceDailyPlan.findOne({ where: { plan_date: dateStr } }).catch(() => null)
    ]);

    const plainSims = sortSimulatorsByDeviceClass(allSims.map(s => s.get({ plain: true })));
    const shiftSimIds = new Set(plainSims.map(s => Number(s.id)));
    const activeShiftKinds = [...new Set(
      plainSims.map(s => s.station_kind || 'TEST_PLACE')
    )];

    const sheets = await Promise.all(
      activeShiftKinds.map(kind => ensureDailySheetData(dateStr, kind, req.user?.id || null, { readOnly: true }))
    );

    const prevDaySheets = prevLogs.map(l => {
      const plain = l.get({ plain: true });
      return {
        log: plain,
        shifts: (plain.shifts || []).map(sh => ({
          ...sh,
          entries: (sh.entries || []).filter(e => shiftSimIds.has(Number(e.simulator_id)))
        }))
      };
    });

    const rawTimeline = buildTimelineShiftBlocks(sheets, { prevDaySheets });
    const blocks = rawTimeline.blocks.filter(b => shiftSimIds.has(Number(b.simulator_id)));
    const statusBySimulator = rawTimeline.statusBySimulator;
    const scopedMaint = dayMaint
      .map(m => m.get({ plain: true }))
      .filter(m => shiftSimIds.has(Number(m.simulator_id)));
    const scopedOccs = kindFilter
      ? (plannedOccs || []).filter(o => o?.simulator_id && shiftSimIds.has(Number(o.simulator_id)))
      : (plannedOccs || []);
    const maintenanceBlocks = buildTimelineMaintenanceBlocks(
      dateStr,
      scopedMaint,
      scopedOccs,
      plainSims
    );

    const operatingHours = {};
    const shiftsByKind = {};
    for (const sh of sheets) {
      const k = sh.log?.station_kind || 'TEST_PLACE';
      operatingHours[k] = sh.log;
      shiftsByKind[k] = (sh.shifts || []).map(s => ({
        id: s.id,
        shift_number: s.shift_number,
        shift_name: s.shift_name,
        pre_flight_test_time: s.pre_flight_test_time
      }));
    }

    const actualMinBySim = new Map();
    let activeSessionsCount = 0;
    let readySlotsCount = 0;
    for (const b of blocks) {
      const sid = Number(b.simulator_id);
      if (b.block_kind === 'SHIFT_IN_USE') {
        activeSessionsCount += 1;
        actualMinBySim.set(sid, (actualMinBySim.get(sid) || 0) + (Number(b.duration_minutes) || 0));
      } else if (b.block_kind === 'SHIFT_READY') {
        readySlotsCount += 1;
      }
    }

    const bySimulatorHours = {};
    let totalScheduledHours = 0;
    let totalActualHours = 0;
    let naCount = 0;
    let operationalDevicesCount = 0;

    for (const sim of plainSims) {
      const sid = Number(sim.id);
      const kind = sim.station_kind || 'TEST_PLACE';
      const shiftCountForKind = (shiftsByKind[kind] || []).length || 2;
      const actualH = Math.round(((actualMinBySim.get(sid) || 0) / 60) * 10) / 10;
      const liveSt = statusBySimulator[sid] || (sim.status === 'AOG' ? 'NA' : 'READY');
      const isDown = liveSt === 'NA' || sim.status === 'AOG';
      if (isDown && actualH === 0) {
        naCount += 1;
      } else {
        operationalDevicesCount += 1;
      }
      const schedH = (isDown && actualH === 0)
        ? 0
        : Math.max(actualH, computeScheduledHoursForStationDay(sim, shiftCountForKind));
      const utilPct = schedH > 0 ? Math.min(100, Math.round((actualH / schedH) * 100)) : 0;

      totalScheduledHours += schedH;
      totalActualHours += actualH;
      bySimulatorHours[sid] = {
        scheduledHours: Math.round(schedH * 10) / 10,
        actualHours: actualH,
        utilizationPct: utilPct
      };
    }

    totalScheduledHours = Math.round(totalScheduledHours * 10) / 10;
    totalActualHours = Math.round(totalActualHours * 10) / 10;
    const dailyPlan = dailyPlanRow ? dailyPlanRow.get({ plain: true }) : null;

    const hoursSummary = {
      scheduledHours: totalScheduledHours,
      actualHours: totalActualHours,
      utilizationPct: totalScheduledHours > 0 ? Math.min(100, Math.round((totalActualHours / totalScheduledHours) * 100)) : 0,
      activeSessionsCount,
      readySlotsCount,
      naCount,
      operationalDevicesCount,
      totalDevicesCount: plainSims.length,
      plannedSubjectsFlgDst: Number(dailyPlan?.flgdst_subjects) || 0,
      plannedSubjectsJtac: Number(dailyPlan?.jtac_subjects) || 0,
      dailyPlanNote: dailyPlan?.notes || dailyPlan?.raw_code || null,
      bySimulator: bySimulatorHours
    };

    res.json({
      success: true,
      data: {
        date: dateStr,
        blocks,
        maintenanceBlocks,
        statusBySimulator,
        operatingHours,
        shiftsByKind,
        hoursSummary,
        dailyPlan
      }
    });
  } catch (err) { next(err); }
});

// POST /simulators/daily-sheet/quick-entry — direct shift entry create/update from 24h Timeline
router.post('/daily-sheet/quick-entry', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  try {
    const simId = Number(req.body?.simulator_id);
    if (!Number.isInteger(simId) || simId < 1) {
      return res.status(400).json({ success: false, message: 'Valid simulator_id is required.' });
    }
    const sim = await Simulator.findByPk(simId);
    if (!sim) return res.status(404).json({ success: false, message: 'Simulator not found.' });
    if (String(sim.scheduling_mode || '').toUpperCase() !== 'SHIFTS') {
      return res.status(400).json({
        success: false,
        message: 'Quick shift entries can only be recorded on stations configured in SHIFTS scheduling mode.'
      });
    }

    const dateStr = resolveSheetDate(req.body?.date);
    const stationKind = sim.station_kind || 'TEST_PLACE';
    const sheet = await ensureDailySheetData(dateStr, stationKind, req.user?.id || null);

    let targetShift = null;
    if (req.body?.create_new_shift) {
      const existingNums = sheet.shifts.map(s => Number(s.shift_number) || 0);
      const nextNum = (existingNums.length ? Math.max(...existingNums) : 0) + 1;
      const preset = resolveShiftPreset([sim], nextNum - 1);
      const shiftName = String(req.body?.shift_name || preset?.name || `SHIFT ${nextNum}`).trim().toUpperCase().slice(0, 40);
      const preFlight = normalizeHhMm(req.body?.pre_flight_test_time || preset?.pre_flight, nextNum === 2 ? '13:00' : '06:40');
      const created = await SimulatorDailyShift.create({
        daily_log_id: sheet.log.id,
        shift_number: nextNum,
        shift_name: shiftName,
        pre_flight_test_time: preFlight,
        lead_user_id: null
      });
      if (sheet.stations.length > 0) {
        await SimulatorShiftEntry.bulkCreate(
          sheet.stations.map(st => ({
            shift_id: created.id,
            simulator_id: st.id,
            usage_status: st.status === 'AOG' ? 'NA' : 'READY',
            sim_testing_start: '00:00',
            sim_testing_end: '00:00',
            notes: null,
            updated_by: req.user?.id || null
          })),
          { ignoreDuplicates: true }
        );
      }
      targetShift = created;
    } else if (req.body?.shift_id) {
      targetShift = await SimulatorDailyShift.findOne({
        where: { id: Number(req.body.shift_id), daily_log_id: sheet.log.id }
      });
      if (!targetShift) {
        return res.status(400).json({ success: false, message: 'Selected shift does not belong to this daily log.' });
      }
    } else if (req.body?.shift_number) {
      const num = Number(req.body.shift_number);
      targetShift = await SimulatorDailyShift.findOne({ where: { daily_log_id: sheet.log.id, shift_number: num } });
    }
    if (!targetShift && sheet.shifts.length > 0) {
      targetShift = await SimulatorDailyShift.findByPk(sheet.shifts[0].id);
    }
    if (!targetShift) {
      return res.status(400).json({ success: false, message: 'Unable to resolve target daily shift.' });
    }
    if (targetShift.signed_off_at) {
      return res.status(409).json({
        success: false,
        message: `${targetShift.shift_name} has already been signed off and is locked. Ask a manager or admin to unlock it first.`
      });
    }

    let [entry] = await SimulatorShiftEntry.findOrCreate({
      where: { shift_id: targetShift.id, simulator_id: sim.id },
      defaults: {
        shift_id: targetShift.id,
        simulator_id: sim.id,
        usage_status: 'READY',
        sim_testing_start: '00:00',
        sim_testing_end: '00:00',
        updated_by: req.user?.id || null
      }
    });

    const targetStart = req.body?.sim_testing_start !== undefined
      ? normalizeHhMm(req.body.sim_testing_start, '00:00')
      : entry.sim_testing_start;
    const targetEnd = req.body?.sim_testing_end !== undefined
      ? normalizeHhMm(req.body.sim_testing_end, '00:00')
      : entry.sim_testing_end;

    const requestedStatus = req.body?.usage_status !== undefined
      ? String(req.body.usage_status).trim().toUpperCase()
      : undefined;

    if (requestedStatus !== undefined && !VALID_SHIFT_USAGE_STATUSES.has(requestedStatus)) {
      return res.status(400).json({ success: false, message: 'usage_status must be READY, IN_USE, or NA.' });
    }

    const nextStatus = deriveEntryUsageStatus({
      currentStatus: entry.usage_status,
      requestedStatus,
      startHhMm: targetStart,
      endHhMm: targetEnd
    });

    const updates = {
      sim_testing_start: nextStatus === 'NA' || nextStatus === 'READY' ? '00:00' : targetStart,
      sim_testing_end: nextStatus === 'NA' || nextStatus === 'READY' ? '00:00' : targetEnd,
      usage_status: nextStatus,
      updated_by: req.user?.id || null
    };

    const optionalFields = [
      ['test_program', 80],
      ['test_leader_name', 120],
      ['mission_name', 160],
      ['instructor_name', 120],
      ['pilot_name', 120],
      ['copilot_name', 120],
      ['weather_profile', 80],
      ['scenario_code', 120],
      ['notes', 2000]
    ];
    for (const [k, len] of optionalFields) {
      if (req.body?.[k] !== undefined) {
        updates[k] = cleanEntryText(req.body[k], len);
      }
    }

    const prevStatus = entry.usage_status;
    await entry.update(updates);

    if (nextStatus !== prevStatus) {
      if (nextStatus === 'NA') {
        if (sim.status !== 'AOG') await sim.update({ status: 'AOG' });
        await broadcastOperationalAlert({
          req,
          type: 'STATION_NA',
          title: `Station Marked NA: ${sim.bay_code} (${sim.name})`,
          body: updates.notes || entry.notes || `${sim.name} was marked Not Available (NA) on the daily shift sheet.`,
          link: `/simulators?simulatorId=${sim.id}`,
          excludeUserId: req.user?.id || null
        });
      } else if (prevStatus === 'NA' && sim.status === 'AOG') {
        const openAogCount = await MaintenanceRecord.count({
          where: {
            simulator_id: sim.id,
            severity: 'AOG',
            status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'] }
          }
        });
        if (openAogCount === 0) await sim.update({ status: 'READY' });
      }
    }

    const plain = entry.get({ plain: true });
    emitDomainUpdate({ domain: 'daily-ops', action: 'quick-entry', simulatorId: sim.id, date: dateStr, stationKind, actorId: req.user?.id || null });
    res.json({
      success: true,
      data: {
        ...plain,
        shift_name: targetShift.shift_name,
        duration_minutes: computeTestingDurationMinutes(plain.sim_testing_start, plain.sim_testing_end, { usageStatus: plain.usage_status })
      }
    });
  } catch (err) { next(err); }
});

// PUT /simulators/daily-sheet — update Operating Hours (System Readiness, Post-Testing, Logout)
router.put('/daily-sheet', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  try {
    const dateStr = resolveSheetDate(req.body?.date || req.query?.date);
    const stationKind = resolveStationKind(req.body?.station_kind || req.query?.station_kind, 'TEST_PLACE');
    const [dailyLog] = await SimulatorDailyLog.findOrCreate({
      where: { log_date: dateStr, station_kind: stationKind },
      defaults: {
        log_date: dateStr,
        station_kind: stationKind,
        system_readiness_time: '06:30',
        post_testing_time: '17:00',
        logout_time: '18:00',
        updated_by: req.user?.id || null
      }
    });

    const updates = { updated_by: req.user?.id || null };
    if (req.body?.system_readiness_time !== undefined) {
      updates.system_readiness_time = normalizeHhMm(req.body.system_readiness_time, '06:30');
    }
    if (req.body?.post_testing_time !== undefined) {
      updates.post_testing_time = normalizeHhMm(req.body.post_testing_time, '17:00');
    }
    if (req.body?.logout_time !== undefined) {
      updates.logout_time = normalizeHhMm(req.body.logout_time, '18:00');
    }
    if (req.body?.general_notes !== undefined) {
      updates.general_notes = String(req.body.general_notes || '').trim() || null;
    }

    await dailyLog.update(updates);
    emitDomainUpdate({ domain: 'daily-ops', action: 'log-updated', date: dateStr, stationKind, actorId: req.user?.id || null });
    res.json({ success: true, data: dailyLog });
  } catch (err) { next(err); }
});

// POST /simulators/daily-sheet/shifts — add SHIFT 2 / SHIFT 3 for the selected day & station kind
router.post('/daily-sheet/shifts', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  try {
    const dateStr = resolveSheetDate(req.body?.date);
    const stationKind = resolveStationKind(req.body?.station_kind, 'TEST_PLACE');
    const sheet = await ensureDailySheetData(dateStr, stationKind, req.user?.id || null);

    const existingNums = sheet.shifts.map(s => Number(s.shift_number) || 0);
    const nextNum = (existingNums.length ? Math.max(...existingNums) : 0) + 1;
    const existingNames = new Set(sheet.shifts.map(s => String(s.shift_name || '').trim().toUpperCase()));
    const customName = String(req.body?.shift_name || '').trim().slice(0, 40);

    let stdIndex = 1;
    while (existingNames.has(`SHIFT ${stdIndex}`)) {
      stdIndex += 1;
    }
    const preset = resolveShiftPreset(sheet.stations, stdIndex - 1);
    const presetName = preset?.name ? String(preset.name).trim().toUpperCase() : '';
    const defaultName = (presetName && !existingNames.has(presetName)) ? presetName : `SHIFT ${stdIndex}`;

    const defaultPreFlight = preset?.pre_flight || (stdIndex === 2 ? '13:00' : (stdIndex === 3 ? '21:00' : '06:40'));
    const preFlight = normalizeHhMm(req.body?.pre_flight_test_time, defaultPreFlight);
    const shiftName = customName ? customName.toUpperCase() : defaultName;

    const createdShift = await SimulatorDailyShift.create({
      daily_log_id: sheet.log.id,
      shift_number: nextNum,
      shift_name: shiftName,
      pre_flight_test_time: preFlight,
      lead_user_id: null
    });

    if (sheet.stations.length > 0) {
      await SimulatorShiftEntry.bulkCreate(
        sheet.stations.map(st => ({
          shift_id: createdShift.id,
          simulator_id: st.id,
          usage_status: st.status === 'AOG' ? 'NA' : 'READY',
          sim_testing_start: '00:00',
          sim_testing_end: '00:00',
          notes: null,
          updated_by: req.user?.id || null
        }))
      );
    }

    const updated = await ensureDailySheetData(dateStr, stationKind, req.user?.id || null);
    emitDomainUpdate({ domain: 'daily-ops', action: 'shift-added', date: dateStr, stationKind, shiftId: createdShift.id, actorId: req.user?.id || null });
    res.status(201).json({ success: true, data: updated, createdShiftId: createdShift.id });
  } catch (err) { next(err); }
});

// POST /simulators/daily-sheet/copy-previous — copy operating hours, shifts & carry over unresolved NA faults
router.post('/daily-sheet/copy-previous', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const dateStr = resolveSheetDate(req.body?.date || req.query?.date);
    const stationKind = resolveStationKind(req.body?.station_kind || req.query?.station_kind, 'TEST_PLACE');

    const prevLog = await SimulatorDailyLog.findOne({
      where: {
        station_kind: stationKind,
        log_date: { [Op.lt]: dateStr }
      },
      include: [{
        model: SimulatorDailyShift,
        as: 'shifts',
        include: [{ model: SimulatorShiftEntry, as: 'entries' }]
      }],
      order: [['log_date', 'DESC']],
      transaction
    });

    if (!prevLog) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'No previous operating sheet found to copy from.' });
    }

    const [targetLog] = await SimulatorDailyLog.findOrCreate({
      where: { log_date: dateStr, station_kind: stationKind },
      defaults: {
        log_date: dateStr,
        station_kind: stationKind,
        system_readiness_time: prevLog.system_readiness_time || '06:30',
        post_testing_time: prevLog.post_testing_time || '17:00',
        logout_time: prevLog.logout_time || '18:00',
        general_notes: prevLog.general_notes || null,
        updated_by: req.user?.id || null
      },
      transaction
    });

    await targetLog.update({
      system_readiness_time: prevLog.system_readiness_time || targetLog.system_readiness_time,
      post_testing_time: prevLog.post_testing_time || targetLog.post_testing_time,
      logout_time: prevLog.logout_time || targetLog.logout_time,
      updated_by: req.user?.id || null
    }, { transaction });

    const prevShifts = [...(prevLog.shifts || [])].sort(
      (a, b) => (a.shift_number || 0) - (b.shift_number || 0) || (a.id || 0) - (b.id || 0)
    );
    const latestPrevShift = prevShifts[prevShifts.length - 1];
    const carryNaMap = new Map();
    if (latestPrevShift) {
      for (const e of (latestPrevShift.entries || [])) {
        if (e.usage_status === 'NA') {
          const noteTxt = String(e.notes || '').trim();
          carryNaMap.set(
            Number(e.simulator_id),
            noteTxt
              ? (noteTxt.startsWith('[Carry-Over]') ? noteTxt : `[Carry-Over ${prevLog.log_date}] ${noteTxt}`)
              : `[Carry-Over ${prevLog.log_date}] Station remained NA from previous shift.`
          );
        }
      }
    }

    const stations = await Simulator.findAll({
      where: { station_kind: stationKind, scheduling_mode: 'SHIFTS' },
      order: [['sort_order', 'ASC'], ['bay_code', 'ASC'], ['id', 'ASC']],
      transaction
    });

    const existingTargetShifts = await SimulatorDailyShift.findAll({
      where: { daily_log_id: targetLog.id },
      order: [['shift_number', 'ASC']],
      transaction
    });

    const shiftsToMirror = prevShifts.length > 0 ? prevShifts : [{
      shift_number: 1,
      shift_name: 'SHIFT 1',
      pre_flight_test_time: '06:40',
      lead_user_id: null
    }];

    for (const pShift of shiftsToMirror) {
      let targetShift = existingTargetShifts.find(s => Number(s.shift_number) === Number(pShift.shift_number));
      if (!targetShift) {
        targetShift = await SimulatorDailyShift.create({
          daily_log_id: targetLog.id,
          shift_number: pShift.shift_number,
          shift_name: pShift.shift_name || `SHIFT ${pShift.shift_number}`,
          pre_flight_test_time: pShift.pre_flight_test_time || '06:40',
          lead_user_id: null
        }, { transaction });
      } else {
        await targetShift.update({
          pre_flight_test_time: pShift.pre_flight_test_time || targetShift.pre_flight_test_time
        }, { transaction });
      }

      const existingEntries = await SimulatorShiftEntry.findAll({
        where: { shift_id: targetShift.id },
        transaction
      });
      const entryBySim = new Map(existingEntries.map(e => [Number(e.simulator_id), e]));

      for (const st of stations) {
        const simId = Number(st.id);
        const carryNote = carryNaMap.get(simId);
        const isNa = Boolean(carryNote) || st.status === 'AOG';
        const ex = entryBySim.get(simId);
        if (!ex) {
          await SimulatorShiftEntry.create({
            shift_id: targetShift.id,
            simulator_id: simId,
            usage_status: isNa ? 'NA' : 'READY',
            sim_testing_start: '00:00',
            sim_testing_end: '00:00',
            notes: carryNote || null,
            updated_by: req.user?.id || null
          }, { transaction });
        } else if (isNa && ex.usage_status !== 'IN_USE') {
          await ex.update({
            usage_status: 'NA',
            sim_testing_start: '00:00',
            sim_testing_end: '00:00',
            notes: ex.notes || carryNote || null,
            updated_by: req.user?.id || null
          }, { transaction });
        }
      }
    }

    await transaction.commit();
    const updatedSheet = await ensureDailySheetData(dateStr, stationKind, req.user?.id || null);
    emitDomainUpdate({ domain: 'daily-ops', action: 'copy-previous', date: dateStr, stationKind, actorId: req.user?.id || null });
    res.json({
      success: true,
      data: updatedSheet,
      meta: {
        copiedFromDate: prevLog.log_date,
        carriedOverNaCount: carryNaMap.size
      }
    });
  } catch (err) {
    await transaction.rollback();
    next(err);
  }
});

// PUT /simulators/daily-sheet/shifts/:shiftId — update pre-flight test time, label, or Test Leader
router.put('/daily-sheet/shifts/:shiftId', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  try {
    const shiftId = parseInt(req.params.shiftId, 10);
    if (Number.isNaN(shiftId)) return res.status(400).json({ success: false, message: 'Invalid shiftId' });

    const shift = await SimulatorDailyShift.findByPk(shiftId);
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });
    if (shift.signed_off_at) {
      return res.status(409).json({ success: false, message: 'This shift is locked. Unlock it first to make changes.' });
    }

    const updates = {};
    if (req.body?.pre_flight_test_time !== undefined) {
      updates.pre_flight_test_time = normalizeHhMm(req.body.pre_flight_test_time, shift.pre_flight_test_time || '06:40');
    }
    if (req.body?.shift_name !== undefined && String(req.body.shift_name).trim()) {
      updates.shift_name = String(req.body.shift_name).trim().toUpperCase().slice(0, 40);
    }
    if (req.body?.lead_user_id !== undefined) {
      if (req.body.lead_user_id === null || req.body.lead_user_id === '') {
        updates.lead_user_id = null;
      } else {
        const uid = Number(req.body.lead_user_id);
        if (!Number.isInteger(uid) || uid < 1) {
          return res.status(400).json({ success: false, message: 'Invalid lead_user_id.' });
        }
        updates.lead_user_id = uid;
      }
    }

    await shift.update(updates);
    emitDomainUpdate({ domain: 'daily-ops', action: 'shift-updated', shiftId: shift.id, actorId: req.user?.id || null });
    const full = await SimulatorDailyShift.findByPk(shift.id, {
      include: [
        { model: User, as: 'lead', attributes: ['id', 'first_name', 'last_name', 'username'], required: false },
        { model: User, as: 'signer', attributes: ['id', 'first_name', 'last_name', 'username'], required: false }
      ]
    });
    res.json({ success: true, data: full || shift });
  } catch (err) { next(err); }
});

// POST /simulators/daily-sheet/shifts/:shiftId/sign-off — official Test Leader shift handover sign-off
router.post('/daily-sheet/shifts/:shiftId/sign-off', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const shiftId = parseInt(req.params.shiftId, 10);
    if (Number.isNaN(shiftId)) return res.status(400).json({ success: false, message: 'Invalid shiftId' });

    const shift = await SimulatorDailyShift.findByPk(shiftId);
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });

    await shift.update({
      signed_off_at: new Date(),
      signed_off_by: req.user?.id || null
    });
    emitDomainUpdate({ domain: 'daily-ops', action: 'sign-off', shiftId: shift.id, actorId: req.user?.id || null });

    const full = await SimulatorDailyShift.findByPk(shift.id, {
      include: [
        { model: User, as: 'lead', attributes: ['id', 'first_name', 'last_name', 'username'], required: false },
        { model: User, as: 'signer', attributes: ['id', 'first_name', 'last_name', 'username'], required: false }
      ]
    });
    res.json({ success: true, data: full || shift });
  } catch (err) { next(err); }
});

// POST /simulators/daily-sheet/shifts/:shiftId/unlock — reopen a signed-off shift (admin/manager only)
router.post('/daily-sheet/shifts/:shiftId/unlock', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const shiftId = parseInt(req.params.shiftId, 10);
    if (Number.isNaN(shiftId)) return res.status(400).json({ success: false, message: 'Invalid shiftId' });

    const shift = await SimulatorDailyShift.findByPk(shiftId);
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });

    await shift.update({ signed_off_at: null, signed_off_by: null });
    emitDomainUpdate({ domain: 'daily-ops', action: 'unlock', shiftId: shift.id, actorId: req.user?.id || null });
    const full = await SimulatorDailyShift.findByPk(shift.id, {
      include: [
        { model: User, as: 'lead', attributes: ['id', 'first_name', 'last_name', 'username'], required: false },
        { model: User, as: 'signer', attributes: ['id', 'first_name', 'last_name', 'username'], required: false }
      ]
    });
    res.json({ success: true, data: full || shift });
  } catch (err) { next(err); }
});

// DELETE /simulators/daily-sheet/shifts/:shiftId — remove extra shift (keeps at least 1)
router.delete('/daily-sheet/shifts/:shiftId', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const shiftId = parseInt(req.params.shiftId, 10);
    if (Number.isNaN(shiftId)) return res.status(400).json({ success: false, message: 'Invalid shiftId' });

    const shift = await SimulatorDailyShift.findByPk(shiftId);
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });
    if (shift.signed_off_at) {
      return res.status(409).json({ success: false, message: 'Cannot delete a locked shift. Unlock it first.' });
    }

    const count = await SimulatorDailyShift.count({ where: { daily_log_id: shift.daily_log_id } });
    if (count <= 1) {
      return res.status(400).json({ success: false, message: 'At least SHIFT 1 must remain on the daily sheet.' });
    }

    await shift.destroy();
    res.json({ success: true });
  } catch (err) { next(err); }
});

// POST /simulators/daily-sheet/shifts/:shiftId/bulk-time — One-Click Bulk Sim Testing Start/End
router.post('/daily-sheet/shifts/:shiftId/bulk-time', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const shiftId = parseInt(req.params.shiftId, 10);
    if (Number.isNaN(shiftId)) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Invalid shiftId' });
    }

    const shift = await SimulatorDailyShift.findByPk(shiftId, { transaction });
    if (!shift) {
      await transaction.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Shift not found' });
    }
    if (shift.signed_off_at) {
      await transaction.rollback().catch(() => {});
      return res.status(409).json({ success: false, message: 'This shift is locked. Unlock it first to update times.' });
    }

    const mode = String(req.body?.mode || 'start').toLowerCase();
    const simIds = Array.isArray(req.body?.simulator_ids)
      ? req.body.simulator_ids.map(Number).filter(n => Number.isInteger(n) && n > 0)
      : [];

    if (!simIds.length) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Select at least one Test Place / station.' });
    }

    const entries = await SimulatorShiftEntry.findAll({
      where: { shift_id: shift.id, simulator_id: { [Op.in]: simIds } },
      transaction
    });

    const newStart = (mode === 'start' || mode === 'both') ? normalizeHhMm(req.body?.start_time ?? req.body?.time, null) : null;
    const newEnd = (mode === 'end' || mode === 'both') ? normalizeHhMm(req.body?.end_time ?? req.body?.time, null) : null;

    if ((mode === 'start' || mode === 'both') && !newStart) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Valid HH:MM start time is required.' });
    }
    if ((mode === 'end' || mode === 'both') && !newEnd) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Valid HH:MM end time is required.' });
    }

    for (const entry of entries) {
      const targetStart = newStart !== null ? newStart : entry.sim_testing_start;
      const targetEnd = newEnd !== null ? newEnd : entry.sim_testing_end;
      const nextStatus = deriveEntryUsageStatus({
        currentStatus: entry.usage_status,
        requestedStatus: req.body?.override_status,
        startHhMm: targetStart,
        endHhMm: targetEnd
      });
      await entry.update({
        sim_testing_start: targetStart,
        sim_testing_end: targetEnd,
        usage_status: nextStatus,
        updated_by: req.user?.id || null
      }, { transaction });
    }

    await transaction.commit();
    emitDomainUpdate({ domain: 'daily-ops', action: 'bulk-time', shiftId: shift.id, actorId: req.user?.id || null });
    res.json({ success: true, data: { updatedCount: entries.length } });
  } catch (err) {
    await transaction.rollback().catch(() => {});
    next(err);
  }
});

// POST /simulators/daily-sheet/shifts/:shiftId/bulk-program — Apply uniform or cleared Test Program across stations
router.post('/daily-sheet/shifts/:shiftId/bulk-program', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const shiftId = parseInt(req.params.shiftId, 10);
    if (Number.isNaN(shiftId)) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Invalid shiftId' });
    }

    const shift = await SimulatorDailyShift.findByPk(shiftId, { transaction });
    if (!shift) {
      await transaction.rollback().catch(() => {});
      return res.status(404).json({ success: false, message: 'Shift not found' });
    }
    if (shift.signed_off_at) {
      await transaction.rollback().catch(() => {});
      return res.status(409).json({ success: false, message: 'This shift is locked. Unlock it first to update Test Programs.' });
    }

    const simIds = Array.isArray(req.body?.simulator_ids)
      ? req.body.simulator_ids.map(Number).filter(n => Number.isInteger(n) && n > 0)
      : [];

    if (!simIds.length) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Select at least one Test Place / device.' });
    }

    const cleanedProgram = cleanEntryText(req.body?.test_program ?? null, 80);

    const entries = await SimulatorShiftEntry.findAll({
      where: { shift_id: shift.id, simulator_id: { [Op.in]: simIds } },
      transaction
    });

    for (const entry of entries) {
      await entry.update({
        test_program: cleanedProgram === undefined ? null : cleanedProgram,
        updated_by: req.user?.id || null
      }, { transaction });
    }

    await transaction.commit();
    emitDomainUpdate({ domain: 'daily-ops', action: 'bulk-program', shiftId: shift.id, actorId: req.user?.id || null });
    res.json({ success: true, data: { updatedCount: entries.length, test_program: cleanedProgram ?? null } });
  } catch (err) {
    await transaction.rollback().catch(() => {});
    next(err);
  }
});

// PATCH /simulators/daily-sheet/entries/:entryId — quick inline status, time, program, leader or note update
router.patch('/daily-sheet/entries/:entryId', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  try {
    const entryId = parseInt(req.params.entryId, 10);
    if (Number.isNaN(entryId)) return res.status(400).json({ success: false, message: 'Invalid entryId' });

    const entry = await SimulatorShiftEntry.findByPk(entryId);
    if (!entry) return res.status(404).json({ success: false, message: 'Shift entry not found' });
    const parentShift = await SimulatorDailyShift.findByPk(entry.shift_id);
    if (parentShift?.signed_off_at) {
      return res.status(409).json({ success: false, message: 'This shift is locked. Unlock it first to modify entries.' });
    }

    const hasTimeOrStatusUpdate =
      req.body?.sim_testing_start !== undefined ||
      req.body?.sim_testing_end !== undefined ||
      req.body?.usage_status !== undefined;

    const targetStart = req.body?.sim_testing_start !== undefined
      ? normalizeHhMm(req.body.sim_testing_start, '00:00')
      : entry.sim_testing_start;
    const targetEnd = req.body?.sim_testing_end !== undefined
      ? normalizeHhMm(req.body.sim_testing_end, '00:00')
      : entry.sim_testing_end;

    const requestedStatus = req.body?.usage_status !== undefined
      ? String(req.body.usage_status).trim().toUpperCase()
      : undefined;

    if (requestedStatus !== undefined && !VALID_SHIFT_USAGE_STATUSES.has(requestedStatus)) {
      return res.status(400).json({ success: false, message: 'usage_status must be READY, IN_USE, or NA.' });
    }

    const nextStatus = hasTimeOrStatusUpdate
      ? deriveEntryUsageStatus({
          currentStatus: entry.usage_status,
          requestedStatus,
          startHhMm: targetStart,
          endHhMm: targetEnd
        })
      : entry.usage_status;

    const updates = {
      sim_testing_start: hasTimeOrStatusUpdate ? (nextStatus === 'NA' ? '00:00' : targetStart) : entry.sim_testing_start,
      sim_testing_end: hasTimeOrStatusUpdate ? (nextStatus === 'NA' ? '00:00' : targetEnd) : entry.sim_testing_end,
      usage_status: nextStatus,
      updated_by: req.user?.id || null
    };

    if (req.body?.notes !== undefined) {
      updates.notes = String(req.body.notes || '').trim() || null;
    }
    for (const [k, len] of [
      ['test_program', 80],
      ['test_leader_name', 120],
      ['mission_name', 160],
      ['instructor_name', 120],
      ['pilot_name', 120],
      ['copilot_name', 120],
      ['weather_profile', 80],
      ['scenario_code', 120]
    ]) {
      if (req.body?.[k] !== undefined) {
        updates[k] = cleanEntryText(req.body[k], len);
      }
    }

    const prevStatus = entry.usage_status;
    await entry.update(updates);

    // Sync NA <-> Simulator status and trigger proactive alert on newly marked NA
    if (nextStatus !== prevStatus && entry.simulator_id) {
      const sim = await Simulator.findByPk(entry.simulator_id);
      if (sim) {
        if (nextStatus === 'NA') {
          if (sim.status !== 'AOG') {
            await sim.update({ status: 'AOG' });
          }
          await broadcastOperationalAlert({
            req,
            type: 'STATION_NA',
            title: `Station Marked NA: ${sim.bay_code} (${sim.name})`,
            body: updates.notes || entry.notes || `${sim.name} was marked Not Available (NA) on the daily shift sheet.`,
            link: `/simulators?simulatorId=${sim.id}`,
            excludeUserId: req.user?.id || null
          });
        } else if (prevStatus === 'NA' && sim.status === 'AOG') {
          const openAogCount = await MaintenanceRecord.count({
            where: {
              simulator_id: sim.id,
              severity: 'AOG',
              status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'] }
            }
          });
          if (openAogCount === 0) {
            await sim.update({ status: 'READY' });
          }
        }
      }
    }

    const plain = entry.get({ plain: true });
    emitDomainUpdate({ domain: 'daily-ops', action: 'entry-updated', simulatorId: entry.simulator_id, entryId: entry.id, actorId: req.user?.id || null });
    res.json({
      success: true,
      data: {
        ...plain,
        duration_minutes: computeTestingDurationMinutes(plain.sim_testing_start, plain.sim_testing_end, { usageStatus: plain.usage_status })
      }
    });
  } catch (err) { next(err); }
});

// ── Test Place Excel / CSV Schedule Import & Storage ─────────────────────────
function buildDailyLogScheduleNote(plan) {
  const parts = [];
  if (plan.calendar_week) parts.push(`Week ${plan.calendar_week}`);
  if (plan.notes) parts.push(plan.notes);
  return parts.join(' · ').slice(0, 500) || null;
}

// GET /simulators/test-place-schedule — list stored imported Test Place schedule rows
router.get('/test-place-schedule', async (req, res, next) => {
  try {
    const where = {};
    const yearParam = req.query.year ? parseInt(String(req.query.year), 10) : null;
    const fromParam = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : null;
    const toParam = typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : null;

    if (yearParam && yearParam >= 1990 && yearParam <= 2100) {
      where.plan_date = { [Op.between]: [`${yearParam}-01-01`, `${yearParam}-12-31`] };
    } else if (fromParam || toParam) {
      where.plan_date = {};
      if (fromParam) where.plan_date[Op.gte] = fromParam;
      if (toParam) where.plan_date[Op.lte] = toParam;
    }

    if (String(req.query.only_active).toLowerCase() === 'true') {
      where[Op.or] = [
        { full_test_subjects: { [Op.gt]: 0 } },
        { jtac_subjects: { [Op.gt]: 0 } },
        { day_status: { [Op.in]: ['VACATION', 'ABSENT', 'HOLIDAY'] } }
      ];
    }

    const [rows, allDatesRows, configuredTestPlaces] = await Promise.all([
      TestPlaceDailyPlan.findAll({
        where,
        include: [{ model: User, as: 'importer', attributes: ['id', 'first_name', 'last_name', 'username'], required: false }],
        order: [['plan_date', 'ASC']]
      }),
      TestPlaceDailyPlan.findAll({ attributes: ['plan_date'], order: [['plan_date', 'ASC']] }),
      Simulator.count({ where: { station_kind: 'TEST_PLACE', scheduling_mode: 'SHIFTS' } })
    ]);

    const items = rows.map(r => r.get({ plain: true }));
    const yearsSet = new Set();
    for (const d of allDatesRows) {
      const y = Number(String(d.plan_date || '').slice(0, 4));
      if (y) yearsSet.add(y);
    }

    res.json({
      success: true,
      data: {
        items,
        summary: summarizePlanEntries(items),
        years: [...yearsSet].sort((a, b) => a - b),
        configured_test_places: configuredTestPlaces
      }
    });
  } catch (err) { next(err); }
});

// POST /simulators/test-place-schedule/import — parse (.xlsx / .csv) & optionally save + sync to Test Places daily sheet
router.post('/test-place-schedule/import', authorize('admin', 'manager', 'tech'), async (req, res, next) => {
  try {
    const filename = String(req.body?.filename || 'schedule.xlsx').trim().slice(0, 255) || 'schedule.xlsx';
    const rawB64 = req.body?.content_base64;
    if (typeof rawB64 !== 'string' || !rawB64.trim()) {
      return res.status(400).json({ success: false, message: 'File payload (content_base64) is required.' });
    }

    // Strip optional Data URL prefix
    const cleanB64 = rawB64.includes(',') ? rawB64.split(',').pop() : rawB64;
    const buffer = Buffer.from(cleanB64, 'base64');
    if (buffer.length > 8 * 1024 * 1024) {
      return res.status(400).json({ success: false, message: 'Uploaded file exceeds the 8 MB limit.' });
    }

    const dryRun = Boolean(req.body?.dry_run);
    const applyToDailyOps = req.body?.apply_to_daily_ops !== false;
    const overwriteExisting = req.body?.overwrite_existing !== false;
    const autoFixYearTypos = req.body?.auto_fix_year_typos !== false;

    const parsed = await parseTestPlaceScheduleBuffer(buffer, filename, { autoFixYearTypos });
    if (parsed.error) {
      return res.status(400).json({ success: false, message: parsed.error });
    }

    const configuredTestPlaces = await Simulator.count({
      where: { station_kind: 'TEST_PLACE', scheduling_mode: 'SHIFTS' }
    });

    const warnings = [...parsed.warnings];
    if (configuredTestPlaces === 0) {
      warnings.push('No Test Places are currently registered in the fleet. Imported counts can still be stored, and you can add Test Places afterwards.');
    } else if (parsed.summary.max_subjects_per_day > configuredTestPlaces) {
      warnings.push(
        `Peak planned demand is ${parsed.summary.max_subjects_per_day} subjects/day, exceeding the ${configuredTestPlaces} configured Test Place(s). At most ${configuredTestPlaces} station(s) per day will be assigned automatically.`
      );
    }

    if (dryRun) {
      return res.json({
        success: true,
        data: {
          dry_run: true,
          filename,
          configured_test_places: configuredTestPlaces,
          summary: parsed.summary,
          warnings,
          entries: parsed.entries
        }
      });
    }

    const actorId = req.user?.id || null;
    let syncedDays = 0;
    let skippedLockedShifts = 0;

    const transaction = await sequelize.transaction();
    try {
      const dbRecords = parsed.entries.map(e => ({
        plan_date: e.plan_date,
        calendar_week: e.calendar_week ?? null,
        full_test_subjects: e.full_test_subjects,
        jtac_subjects: e.jtac_subjects,
        ffd_subjects: e.ffd_subjects,
        rpa_subjects: e.rpa_subjects,
        wsop_subjects: e.wsop_subjects,
        day_status: e.day_status,
        notes: e.notes,
        source_file: filename,
        imported_by: actorId
      }));

      await TestPlaceDailyPlan.bulkCreate(dbRecords, {
        updateOnDuplicate: [
          'calendar_week',
          'full_test_subjects',
          'jtac_subjects',
          'ffd_subjects',
          'rpa_subjects',
          'wsop_subjects',
          'day_status',
          'notes',
          'source_file',
          'imported_by',
          'updated_at'
        ],
        transaction
      });

      if (applyToDailyOps) {
        const stations = await Simulator.findAll({
          where: { station_kind: 'TEST_PLACE', scheduling_mode: 'SHIFTS' },
          order: [['sort_order', 'ASC'], ['bay_code', 'ASC'], ['id', 'ASC']],
          transaction
        });

        const allPlanDates = parsed.entries.map(e => e.plan_date);
        const existingLogs = await SimulatorDailyLog.findAll({
          where: { station_kind: 'TEST_PLACE', log_date: { [Op.in]: allPlanDates } },
          attributes: ['log_date'],
          transaction
        });
        const existingLogDateSet = new Set(existingLogs.map(l => String(l.log_date)));

        const firstCfg = stations.find(s => s.schedule_config)?.schedule_config || null;
        const defaultReadiness = normalizeHhMm(firstCfg?.operating_start, '06:30');
        const defaultLogout = normalizeHhMm(firstCfg?.operating_end, '18:00');
        const preset1 = resolveShiftPreset(stations, 0);

        for (const plan of parsed.entries) {
          const hasActivity = plan.total_subjects > 0;
          const hasExplicitStatus = ['VACATION', 'ABSENT', 'HOLIDAY'].includes(plan.day_status);
          const hasExistingSheet = existingLogDateSet.has(plan.plan_date);
          if (!hasActivity && !hasExplicitStatus && !hasExistingSheet) continue;

          const scheduleNote = buildDailyLogScheduleNote(plan);
          const [dailyLog] = await SimulatorDailyLog.findOrCreate({
            where: { log_date: plan.plan_date, station_kind: 'TEST_PLACE' },
            defaults: {
              log_date: plan.plan_date,
              station_kind: 'TEST_PLACE',
              system_readiness_time: defaultReadiness,
              post_testing_time: defaultLogout,
              logout_time: defaultLogout,
              general_notes: scheduleNote,
              updated_by: actorId
            },
            transaction
          });

          if (scheduleNote && (overwriteExisting || !dailyLog.general_notes)) {
            await dailyLog.update({ general_notes: scheduleNote, updated_by: actorId }, { transaction });
          }

          if (stations.length === 0) {
            syncedDays++;
            continue;
          }

          const [shift1] = await SimulatorDailyShift.findOrCreate({
            where: { daily_log_id: dailyLog.id, shift_number: 1 },
            defaults: {
              daily_log_id: dailyLog.id,
              shift_number: 1,
              shift_name: preset1?.name || 'SHIFT 1',
              pre_flight_test_time: normalizeHhMm(preset1?.pre_flight, '06:40'),
              lead_user_id: null
            },
            transaction
          });

          if (shift1.signed_off_at) {
            skippedLockedShifts++;
            continue;
          }

          const existingEntries = await SimulatorShiftEntry.findAll({
            where: { shift_id: shift1.id },
            transaction
          });
          const entryBySim = new Map(existingEntries.map(en => [Number(en.simulator_id), en]));

          const missingStations = stations.filter(st => !entryBySim.has(Number(st.id)));
          if (missingStations.length > 0) {
            await SimulatorShiftEntry.bulkCreate(
              missingStations.map(st => ({
                shift_id: shift1.id,
                simulator_id: st.id,
                usage_status: st.status === 'AOG' ? 'NA' : 'READY',
                sim_testing_start: '00:00',
                sim_testing_end: '00:00',
                notes: null,
                updated_by: actorId
              })),
              { ignoreDuplicates: true, transaction }
            );
            const refreshedEntries = await SimulatorShiftEntry.findAll({
              where: { shift_id: shift1.id },
              transaction
            });
            refreshedEntries.forEach(en => entryBySim.set(Number(en.simulator_id), en));
          }

          // Assign Test Places sequentially: first N = Full Test ('Full'), next M = JTAC ('JTAC')
          let fullRemaining = Number(plan.full_test_subjects) || 0;
          let jtacRemaining = Number(plan.jtac_subjects) || 0;

          for (const st of stations) {
            const entry = entryBySim.get(Number(st.id));
            if (!entry) continue;
            if (st.status === 'AOG' || entry.usage_status === 'NA') continue;

            if (!overwriteExisting && (entry.usage_status === 'IN_USE' || entry.test_program)) {
              continue;
            }

            if (fullRemaining > 0) {
              fullRemaining--;
              await entry.update({
                usage_status: 'IN_USE',
                test_program: 'Full',
                updated_by: actorId
              }, { transaction });
            } else if (jtacRemaining > 0) {
              jtacRemaining--;
              await entry.update({
                usage_status: 'IN_USE',
                test_program: 'JTAC',
                updated_by: actorId
              }, { transaction });
            } else if (overwriteExisting) {
              const hasLoggedTimes = entry.sim_testing_start !== '00:00' && entry.sim_testing_end !== '00:00';
              if (!hasLoggedTimes && (entry.usage_status !== 'READY' || entry.test_program !== null)) {
                await entry.update({
                  usage_status: 'READY',
                  test_program: null,
                  updated_by: actorId
                }, { transaction });
              }
            }
          }

          syncedDays++;
        }
      }

      await transaction.commit();
    } catch (err) {
      await transaction.rollback().catch(() => {});
      throw err;
    }

    emitDomainUpdate({ domain: 'daily-ops', action: 'schedule-imported', actorId });
    res.status(201).json({
      success: true,
      data: {
        dry_run: false,
        filename,
        imported_days: parsed.entries.length,
        synced_days: syncedDays,
        skipped_locked_shifts: skippedLockedShifts,
        configured_test_places: configuredTestPlaces,
        summary: parsed.summary,
        warnings
      }
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /simulators/test-place-schedule — remove imported schedule entries by date or year
router.delete('/test-place-schedule', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const dateParam = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : null;
    const yearParam = req.query.year ? parseInt(String(req.query.year), 10) : null;

    const where = {};
    if (dateParam) {
      where.plan_date = dateParam;
    } else if (yearParam && yearParam >= 1990 && yearParam <= 2100) {
      where.plan_date = { [Op.between]: [`${yearParam}-01-01`, `${yearParam}-12-31`] };
    } else {
      return res.status(400).json({ success: false, message: 'Specify either date (YYYY-MM-DD) or year (YYYY).' });
    }

    const deletedCount = await TestPlaceDailyPlan.destroy({ where });
    emitDomainUpdate({ domain: 'daily-ops', action: 'schedule-deleted', actorId: req.user?.id || null });
    res.json({ success: true, data: { deletedCount } });
  } catch (err) { next(err); }
});

// GET /simulators/summary — fleet readiness & QTG summary cleanly separated by FFS_BAY, TEST_PLACE, IOS_CONSOLE
router.get('/summary', async (req, res, next) => {
  try {
    const requestedKind = req.query.station_kind && VALID_STATION_KINDS.has(String(req.query.station_kind).trim().toUpperCase())
      ? String(req.query.station_kind).trim().toUpperCase()
      : null;
    const simWhere = requestedKind ? { station_kind: requestedKind } : {};
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const ninetyDaysAgo = new Date(now.getTime() - 90 * 86400000);

    const [sims, sorties, maint, qtg, subs, todayLogs] = await Promise.all([
      Simulator.findAll({ where: simWhere, order: [['sort_order', 'ASC'], ['bay_code', 'ASC']] }),
      Operation.findAll({
        where: {
          simulator_id: { [Op.ne]: null },
          status: { [Op.ne]: 'CANCELLED' },
          [Op.or]: [
            { status: 'IN_PROGRESS' },
            { start_date: { [Op.gte]: ninetyDaysAgo } }
          ]
        },
        attributes: ['id', 'simulator_id', 'sortie_code', 'title', 'mission_name', 'instructor_name', 'pilot_name', 'copilot_name', 'customer_operator', 'status', 'start_date', 'end_date', 'scheduled_hours', 'lost_training_minutes']
      }),
      MaintenanceRecord.findAll({
        where: { simulator_id: { [Op.ne]: null }, status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'] } },
        attributes: ['id', 'simulator_id', 'status', 'severity', 'mel_category', 'mel_expiry_date']
      }),
      SimulatorQtgRecord.findAll({
        attributes: ['id', 'simulator_id', 'status', 'quarter', 'year']
      }),
      SimulatorSubsystem.findAll({
        attributes: ['id', 'simulator_id', 'status']
      }),
      SimulatorDailyLog.findAll({
        where: { log_date: todayStr },
        include: [{
          model: SimulatorDailyShift,
          as: 'shifts',
          include: [{ model: SimulatorShiftEntry, as: 'entries' }]
        }]
      })
    ]);

    const soonMs = now.getTime() + 7 * 86400000;
    const ffsList = requestedKind ? sims : sims.filter(s => (s.station_kind || 'FFS_BAY') === 'FFS_BAY');
    const metricBase = ffsList.length > 0 ? ffsList : sims;
    const metricBaseIds = new Set(metricBase.map(s => Number(s.id)));

    let readyCount = 0;
    let inSortieCount = 0;
    let degradedCount = 0;
    let aogOrMaintCount = 0;
    let totalFlightHoursToday = 0;
    let reliabilitySum = 0;
    let qtgTotal = 0;
    let qtgPassed = 0;
    let certExpiringSoon = 0;

    const sortiesBySim = groupBySimulatorId(sorties);
    const maintBySim = groupBySimulatorId(maint);
    const qtgBySim = groupBySimulatorId(qtg);
    const subsBySim = groupBySimulatorId(subs);

    for (const s of sims) {
      const plain = s.get({ plain: true });
      const simId = Number(plain.id);
      const isMetricBase = metricBaseIds.has(simId);
      if (isMetricBase) {
        if (plain.status === 'READY' || plain.status === 'PRE_FLIGHT') readyCount += 1;
        else if (plain.status === 'IN_SORTIE') inSortieCount += 1;
        else if (plain.status === 'DEGRADED') degradedCount += 1;
        else if (plain.status === 'AOG' || plain.status === 'MAINTENANCE') aogOrMaintCount += 1;
      }

      const t = computeSimulatorTelemetry(plain, {
        sorties: sortiesBySim.get(simId) || [],
        maintenance: maintBySim.get(simId) || [],
        qtgRecords: qtgBySim.get(simId) || [],
        subsystems: subsBySim.get(simId) || [],
        now
      });

      totalFlightHoursToday += t.todayFlightHours;
      if (isMetricBase) {
        reliabilitySum += t.dispatchReliabilityPct;
        qtgTotal += t.qtgSummary.total;
        qtgPassed += t.qtgSummary.passed + t.qtgSummary.warn;
        if (t.certificate.status === 'EXPIRING_SOON' || t.certificate.status === 'EXPIRED') {
          certExpiringSoon += 1;
        }
      }
    }

    const summarizeKindLive = (kind) => {
      const kindSims = sims.filter(s => s.station_kind === kind && (kind !== 'FFS_BAY' || s.scheduling_mode === 'SHIFTS'));
      const kindSimIds = kindSims.map(s => Number(s.id));
      const log = todayLogs.find(l => l.station_kind === kind);
      let inUse = 0;
      let ready = 0;
      let na = 0;
      let totalMin = 0;

      if (log && Array.isArray(log.shifts) && log.shifts.length > 0) {
        const sortedShifts = [...log.shifts].sort((a, b) => (a.shift_number || 0) - (b.shift_number || 0));
        sortedShifts.forEach((sh) => {
          for (const e of (sh.entries || [])) {
            totalMin += computeTestingDurationMinutes(e.sim_testing_start, e.sim_testing_end, { usageStatus: e.usage_status });
          }
        });
        const eff = summarizeEffectiveStationStatuses(sortedShifts, kindSimIds);
        inUse = eff.inUseCount;
        ready = eff.readyCount;
        na = eff.naCount;
      } else {
        for (const st of kindSims) {
          if (st.status === 'AOG') na += 1;
          else if (st.status === 'IN_SORTIE') inUse += 1;
          else ready += 1;
        }
      }

      return {
        total: kindSims.length,
        in_use: inUse,
        ready,
        na,
        today_shift_hours: Number((totalMin / 60).toFixed(1))
      };
    };

    const testPlacesLive = summarizeKindLive('TEST_PLACE');
    const iosConsolesLive = summarizeKindLive('IOS_CONSOLE');
    const procDevicesLive = summarizeKindLive('PROC_DEVICE');
    const ffsShiftsLive = summarizeKindLive('FFS_BAY');

    let melActiveCount = 0;
    let melExpiringCount = 0;
    for (const m of maint) {
      if (m.mel_category && m.mel_category !== 'NONE') {
        melActiveCount += 1;
        if (m.mel_expiry_date) {
          const expMs = new Date(`${String(m.mel_expiry_date).slice(0, 10)}T23:59:59Z`).getTime();
          if (!Number.isNaN(expMs) && expMs <= soonMs) melExpiringCount += 1;
        }
      }
    }

    const baseCount = metricBase.length;
    const avgDispatchRel = baseCount > 0 ? Math.round((reliabilitySum / baseCount) * 10) / 10 : 100;
    const qtgPct = qtgTotal > 0 ? Math.round((qtgPassed / qtgTotal) * 100) : 100;
    const todayStationHours = Number((
      testPlacesLive.today_shift_hours +
      iosConsolesLive.today_shift_hours +
      procDevicesLive.today_shift_hours +
      ffsShiftsLive.today_shift_hours
    ).toFixed(1));

    res.json({
      success: true,
      data: {
        total_simulators: sims.length,
        ready_count: readyCount,
        in_sortie_count: inSortieCount,
        degraded_count: degradedCount,
        aog_or_maint_count: aogOrMaintCount,
        today_flight_hours: Math.round(totalFlightHoursToday * 10) / 10,
        today_station_hours: todayStationHours,
        avg_dispatch_reliability_pct: avgDispatchRel,
        qtg_compliance_pct: qtgPct,
        cert_expiring_count: certExpiringSoon,
        open_snags_count: maint.length,
        mel_active_count: melActiveCount,
        mel_expiring_count: melExpiringCount,
        ffs_fleet: {
          total: baseCount,
          ready: readyCount,
          in_sortie: inSortieCount,
          degraded: degradedCount,
          aog_or_maint: aogOrMaintCount,
          today_flight_hours: Math.round(totalFlightHoursToday * 10) / 10,
          avg_dispatch_reliability_pct: avgDispatchRel,
          qtg_compliance_pct: qtgPct,
          cert_expiring_count: certExpiringSoon
        },
        test_places_live: testPlacesLive,
        ios_consoles_live: iosConsolesLive,
        proc_devices_live: procDevicesLive
      }
    });
  } catch (err) { next(err); }
});

// GET /simulators/replaced-components/summary — cross-fleet tracker for replaced components & operating hours
router.get('/replaced-components/summary', async (req, res, next) => {
  try {
    const rawKind = String(req.query.station_kind || '').trim().toUpperCase();
    const simWhere = (rawKind && VALID_STATION_KINDS.has(rawKind))
      ? { station_kind: rawKind }
      : { station_kind: { [Op.ne]: 'FFS_BAY' } };

    const stations = await Simulator.findAll({
      where: simWhere,
      order: [['sort_order', 'ASC'], ['bay_code', 'ASC'], ['code', 'ASC']]
    });
    const plainStations = sortSimulatorsByDeviceClass(stations.map(s => s.get({ plain: true })));
    const stationIds = plainStations.map(s => Number(s.id));

    const [subsystems, shiftEntriesBySim] = await Promise.all([
      stationIds.length
        ? SimulatorSubsystem.findAll({
            where: { simulator_id: { [Op.in]: stationIds }, is_replaced: true },
            order: [['installed_at', 'DESC'], ['id', 'DESC']]
          })
        : Promise.resolve([]),
      loadShiftEntriesBySimulator(stationIds)
    ]);

    const summary = aggregateFleetReplacedComponents(
      plainStations,
      subsystems.map(s => s.get({ plain: true })),
      shiftEntriesBySim,
      new Date()
    );

    res.json({ success: true, data: summary });
  } catch (err) { next(err); }
});

// GET /simulators/qtg/all — cross-fleet QTG compliance view
router.get('/qtg/all', async (req, res, next) => {
  try {
    const { simulator_id, quarter, year, status } = req.query;
    const where = {};
    if (simulator_id && Number(simulator_id) > 0) where.simulator_id = Number(simulator_id);
    if (quarter && String(quarter).trim()) where.quarter = String(quarter).trim().toUpperCase();
    if (year && Number(year) > 0) where.year = Number(year);
    if (status && String(status).trim()) where.status = String(status).trim().toUpperCase();

    const rows = await SimulatorQtgRecord.findAll({
      where,
      include: [
        { model: Simulator, as: 'simulator', attributes: ['id', 'code', 'name', 'bay_code', 'aircraft_type', 'qualification_level'] },
        { model: User, as: 'executor', attributes: ['id', 'first_name', 'last_name', 'username'] }
      ],
      order: [['year', 'DESC'], ['quarter', 'ASC'], ['test_code', 'ASC']]
    });

    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
});

// GET /simulators — full fleet list enriched with live bay telemetry
router.get('/', async (req, res, next) => {
  try {
    const { search, platform_category, status, station_kind, scheduling_mode } = req.query;
    const where = {};

    if (station_kind && VALID_STATION_KINDS.has(String(station_kind).trim().toUpperCase())) {
      where.station_kind = String(station_kind).trim().toUpperCase();
    }
    if (scheduling_mode && VALID_SCHEDULING_MODES.has(String(scheduling_mode).trim().toUpperCase())) {
      where.scheduling_mode = String(scheduling_mode).trim().toUpperCase();
    }
    if (platform_category && String(platform_category).trim()) {
      where.platform_category = String(platform_category).trim().toUpperCase();
    }
    if (status && String(status).trim()) {
      where.status = String(status).trim().toUpperCase();
    }
    if (search && String(search).trim()) {
      const like = `%${String(search).trim()}%`;
      where[Op.or] = [
        { code: { [Op.like]: like } },
        { name: { [Op.like]: like } },
        { bay_code: { [Op.like]: like } },
        { aircraft_type: { [Op.like]: like } },
        { certificate_code: { [Op.like]: like } }
      ];
    }

    const now = new Date();
    const ninetyDaysAgo = new Date(now.getTime() - 90 * 86400000);
    const [sims, sorties, maint, qtg, subs] = await Promise.all([
      Simulator.findAll({ where, order: [['sort_order', 'ASC'], ['bay_code', 'ASC'], ['code', 'ASC']] }),
      Operation.findAll({
        where: {
          simulator_id: { [Op.ne]: null },
          status: { [Op.ne]: 'CANCELLED' },
          [Op.or]: [
            { status: 'IN_PROGRESS' },
            { start_date: { [Op.gte]: ninetyDaysAgo } }
          ]
        },
        attributes: ['id', 'simulator_id', 'sortie_code', 'title', 'mission_name', 'instructor_name', 'pilot_name', 'copilot_name', 'customer_operator', 'status', 'start_date', 'end_date', 'scheduled_hours', 'lost_training_minutes']
      }),
      MaintenanceRecord.findAll({
        where: {
          simulator_id: { [Op.ne]: null },
          [Op.or]: [
            { status: { [Op.in]: ['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'] } },
            { scheduled_date: { [Op.gte]: ninetyDaysAgo } }
          ]
        },
        attributes: ['id', 'simulator_id', 'status', 'severity', 'is_snag']
      }),
      SimulatorQtgRecord.findAll({
        attributes: ['id', 'simulator_id', 'status', 'quarter', 'year']
      }),
      SimulatorSubsystem.findAll({
        attributes: ['id', 'simulator_id', 'subsystem_code', 'status', 'is_replaced']
      })
    ]);

    const shiftEntriesBySim = await loadShiftEntriesBySimulator(sims.map(s => s.id));
    const sortiesBySim = groupBySimulatorId(sorties);
    const maintBySim = groupBySimulatorId(maint);
    const qtgBySim = groupBySimulatorId(qtg);
    const subsBySim = groupBySimulatorId(subs);

    const enriched = sims.map(s => {
      const plain = s.get({ plain: true });
      const simId = Number(plain.id);
      const simSubs = subsBySim.get(simId) || [];
      const hoursSummary = computeStationHoursSummary(plain, shiftEntriesBySim.get(simId) || [], { now });
      return {
        ...plain,
        hours_summary: hoursSummary,
        replaced_components_count: simSubs.filter(sub => sub.is_replaced !== false).length,
        telemetry: computeSimulatorTelemetry(plain, {
          sorties: sortiesBySim.get(simId) || [],
          maintenance: maintBySim.get(simId) || [],
          qtgRecords: qtgBySim.get(simId) || [],
          subsystems: simSubs,
          now
        })
      };
    });

    res.json({ success: true, data: sortSimulatorsByDeviceClass(enriched) });
  } catch (err) { next(err); }
});

// GET /simulators/:id/mnt-records — rapid MNT Records modal + hours & replaced components overview
router.get('/:id/mnt-records', validateIdParam, async (req, res, next) => {
  try {
    const sim = await Simulator.findByPk(req.params.id, {
      attributes: ['id', 'code', 'name', 'bay_code', 'station_kind', 'aircraft_type', 'status', 'schedule_config', 'created_at']
    });
    if (!sim) return res.status(404).json({ success: false, message: 'Simulator / Station not found' });

    const plainSim = sim.get({ plain: true });
    const yearFilter = req.query.year && /^\d{4}$/.test(String(req.query.year)) ? Number(req.query.year) : null;
    const [allRows, subRows, shiftEntriesMap, fleetCompRows] = await Promise.all([
      MaintenanceRecord.findAll({
        where: { simulator_id: sim.id },
        include: [{ model: User, as: 'technician', attributes: ['id', 'first_name', 'last_name', 'username'] }],
        order: [['scheduled_date', 'DESC'], ['id', 'DESC']]
      }),
      SimulatorSubsystem.findAll({
        where: { simulator_id: sim.id, is_replaced: true },
        include: [{ model: MaintenanceRecord, as: 'lastMaintenance', attributes: ['id', 'title', 'type', 'scheduled_date', 'status'], required: false }],
        order: [['installed_at', 'DESC'], ['id', 'DESC']]
      }),
      loadShiftEntriesBySimulator([sim.id]),
      SimulatorSubsystem.findAll({
        where: { is_replaced: true },
        attributes: ['name'],
        order: [['name', 'ASC']]
      })
    ]);

    const now = new Date();
    const simShiftEntries = shiftEntriesMap.get(Number(sim.id)) || [];
    const hoursSummary = computeStationHoursSummary(plainSim, simShiftEntries, { now });

    const enrichedReplacedComponents = subRows.map(sr => {
      const sp = sr.get({ plain: true });
      const instAt = sp.installed_at || sp.created_at || null;
      const compHours = computeStationHoursSummary(plainSim, simShiftEntries, { fromDate: instAt, now });
      return {
        ...sp,
        component_hours: compHours,
        days_since_install: compHours.days_since_start,
        is_recent: compHours.days_since_start <= 30
      };
    });

    const knownNamesSet = new Set();
    for (const r of fleetCompRows) {
      const n = String(r.name || '').trim();
      if (n) knownNamesSet.add(n);
    }

    const yearsSet = new Set();
    const mapped = allRows.map(r => {
      const p = r.get({ plain: true });
      const sched = p.scheduled_date ? new Date(p.scheduled_date) : null;
      const comp = p.completed_date ? new Date(p.completed_date) : null;
      const yr = sched && !Number.isNaN(sched.getTime()) ? sched.getUTCFullYear() : new Date().getUTCFullYear();
      yearsSet.add(yr);

      const isCorrective = p.type === 'CORRECTIVE' || Boolean(p.is_snag) || p.severity === 'AOG';
      const fmtTime = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
      let timeWindow = '';
      if (sched && !Number.isNaN(sched.getTime())) {
        if (comp && !Number.isNaN(comp.getTime())) {
          timeWindow = `${fmtTime(sched)}–${fmtTime(comp)}`;
        } else if (p.downtime_hours && Number(p.downtime_hours) > 0) {
          const endEst = new Date(sched.getTime() + Number(p.downtime_hours) * 3600000);
          timeWindow = `${fmtTime(sched)}–${fmtTime(endEst)}`;
        } else {
          timeWindow = fmtTime(sched);
        }
      }

      return {
        ...p,
        record_year: yr,
        is_corrective: isCorrective,
        time_window: timeWindow
      };
    });

    const availableYears = [...yearsSet].sort((a, b) => b - a);
    const filtered = yearFilter ? mapped.filter(m => m.record_year === yearFilter) : mapped;
    const preventiveCount = filtered.filter(m => !m.is_corrective).length;
    const correctiveCount = filtered.filter(m => m.is_corrective).length;
    const totalDowntime = Math.round(
      filtered.reduce((acc, m) => acc + (Number(m.downtime_hours) || 0), 0) * 10
    ) / 10;

    res.json({
      success: true,
      data: {
        simulator: plainSim,
        selectedYear: yearFilter || 'ALL',
        availableYears,
        counts: {
          total: filtered.length,
          preventive: preventiveCount,
          corrective: correctiveCount,
          total_downtime_hours: totalDowntime
        },
        hours_summary: hoursSummary,
        replaced_components: enrichedReplacedComponents,
        known_component_names: [...knownNamesSet].sort((a, b) => a.localeCompare(b)),
        records: filtered
      }
    });
  } catch (err) { next(err); }
});

// GET /simulators/:id — complete simulator dossier + all sub-sections
router.get('/:id', validateIdParam, async (req, res, next) => {
  try {
    const sim = await Simulator.findByPk(req.params.id);
    if (!sim) return res.status(404).json({ success: false, message: 'Simulator not found' });

    const [subsystems, qtgRecords, sorties, maintenanceRecords, allItems, recentStockMovements, peerStations] = await Promise.all([
      SimulatorSubsystem.findAll({
        where: { simulator_id: sim.id },
        include: [{ model: MaintenanceRecord, as: 'lastMaintenance', attributes: ['id', 'title', 'type', 'scheduled_date', 'status'], required: false }],
        order: [['installed_at', 'DESC'], ['subsystem_code', 'ASC'], ['name', 'ASC']]
      }),
      SimulatorQtgRecord.findAll({
        where: { simulator_id: sim.id },
        include: [{ model: User, as: 'executor', attributes: ['id', 'first_name', 'last_name', 'username'] }],
        order: [['year', 'DESC'], ['quarter', 'ASC'], ['test_code', 'ASC']]
      }),
      Operation.findAll({
        where: { simulator_id: sim.id },
        include: [
          { model: OperationType, as: 'type' },
          { model: User, as: 'creator', attributes: ['id', 'first_name', 'last_name', 'username'] }
        ],
        order: [['start_date', 'DESC']],
        limit: 40
      }),
      MaintenanceRecord.findAll({
        where: { simulator_id: sim.id },
        include: [
          { model: User, as: 'technician', attributes: ['id', 'first_name', 'last_name', 'username'] },
          { model: WikiArticle, as: 'wikiArticle', attributes: ['id', 'title', 'slug'], required: false }
        ],
        order: [['scheduled_date', 'DESC'], ['id', 'DESC']],
        limit: 200
      }),
      InventoryItem.findAll({
        where: { is_active: true },
        attributes: ['id', 'sku', 'part_number', 'serial_number', 'subsystem_code', 'installed_simulator_id', 'name', 'unit', 'quantity', 'reorder_point', 'unit_cost', 'supplier', 'part_classification', 'aog_critical', 'compatible_models', 'lru_status', 'on_order_qty', 'expected_delivery_date'],
        order: [['name', 'ASC']]
      }),
      StockMovement.findAll({
        where: { simulator_id: sim.id },
        include: [
          { model: InventoryItem, as: 'item', attributes: ['id', 'sku', 'name', 'unit'] },
          { model: User, as: 'user', attributes: ['id', 'first_name', 'last_name'] }
        ],
        order: [['movement_date', 'DESC']],
        limit: 15
      }),
      Simulator.findAll({
        where: { station_kind: sim.station_kind || 'TEST_PLACE' },
        order: [['sort_order', 'ASC'], ['bay_code', 'ASC']]
      })
    ]);

    const plainSim = sim.get({ plain: true });
    const peerPlain = peerStations.map(p => p.get({ plain: true }));
    const peerIds = peerPlain.map(p => Number(p.id));
    const [peerSubs, shiftEntriesBySim] = await Promise.all([
      peerIds.length
        ? SimulatorSubsystem.findAll({
            where: { simulator_id: { [Op.in]: peerIds }, is_replaced: true }
          })
        : Promise.resolve([]),
      loadShiftEntriesBySimulator(peerIds.length ? peerIds : [sim.id])
    ]);

    const now = new Date();
    const simShiftEntries = shiftEntriesBySim.get(Number(sim.id)) || [];
    const hoursSummary = computeStationHoursSummary(plainSim, simShiftEntries, { now });
    const plainMaint = maintenanceRecords.map(x => x.get({ plain: true }));
    const rawSubsPlain = subsystems.map(s => s.get({ plain: true }));
    const pnCounts = new Map();
    for (const row of rawSubsPlain) {
      const pn = String(row.part_number || '').trim().toLowerCase();
      if (pn) pnCounts.set(pn, (pnCounts.get(pn) || 0) + 1);
    }

    const enrichedSubsystems = rawSubsPlain.map(sp => {
      const instAt = sp.installed_at || sp.created_at || null;
      const compHours = computeStationHoursSummary(plainSim, simShiftEntries, { fromDate: instAt, now });

      const subNameLow = String(sp.name || '').trim().toLowerCase();
      const subPnLow = String(sp.part_number || '').trim().toLowerCase();
      const uniquePnOnDevice = Boolean(subPnLow) && (pnCounts.get(subPnLow) || 0) === 1;

      const matched = plainMaint
        .filter(m => {
          if (sp.last_maintenance_id && Number(m.id) === Number(sp.last_maintenance_id)) return true;
          const mcLow = String(m.component_name || '').trim().toLowerCase();
          if (subNameLow && mcLow === subNameLow) return true;
          if (subNameLow && Array.isArray(m.parts_used) && m.parts_used.some(p => String(p?.name || '').trim().toLowerCase() === subNameLow)) {
            return true;
          }
          if (!mcLow && uniquePnOnDevice && String(m.part_number || '').trim().toLowerCase() === subPnLow) {
            return true;
          }
          return false;
        })
        .sort((a, b) => {
          const tb = new Date(b.completed_date || b.scheduled_date || 0).getTime();
          const ta = new Date(a.completed_date || a.scheduled_date || 0).getTime();
          if (tb !== ta) return tb - ta;
          return Number(b.id) - Number(a.id);
        });

      const history = matched.map((m, idx) => {
        const replacedAt = m.completed_date || m.scheduled_date || null;
        const matchedPart = Array.isArray(m.parts_used)
          ? (m.parts_used.find(p => String(p?.name || '').trim().toLowerCase() === subNameLow) || m.parts_used[0] || null)
          : null;
        const nextNewerRecord = idx > 0 ? matched[idx - 1] : null;
        const endDateObj = nextNewerRecord
          ? new Date(nextNewerRecord.completed_date || nextNewerRecord.scheduled_date || now)
          : now;
        const runtimeHours = idx === 0
          ? compHours.effective_power_on_hours
          : computeStationHoursSummary(plainSim, simShiftEntries, {
              fromDate: replacedAt,
              now: Number.isNaN(endDateObj.getTime()) ? now : endDateObj
            }).effective_power_on_hours;
        const techName = m.technician
          ? ([m.technician.first_name, m.technician.last_name].filter(Boolean).join(' ').trim() || m.technician.username || null)
          : null;

        return {
          maintenance_id: Number(m.id),
          replaced_at: replacedAt,
          title: m.title,
          part_number: m.part_number || matchedPart?.part_number || matchedPart?.sku || sp.part_number || null,
          previous_serial_number: m.broken_serial_number || matchedPart?.broken_serial_number || null,
          serial_number: m.new_serial_number || matchedPart?.new_serial_number || null,
          status: m.status,
          notes: m.findings || m.description || null,
          technician_name: techName,
          runtime_hours: runtimeHours,
          is_current: idx === 0
        };
      });

      return {
        ...sp,
        component_hours: compHours,
        days_since_install: compHours.days_since_start,
        is_recent: compHours.days_since_start <= 30,
        history
      };
    });

    const fleetStats = aggregateFleetReplacedComponents(
      peerPlain,
      peerSubs.map(ps => ps.get({ plain: true })),
      shiftEntriesBySim,
      now
    );

    const allItemsPlain = allItems.map(i => i.get({ plain: true }));
    const simCodeUpper = String(plainSim.code || '').toUpperCase();
    const acTokens = String(plainSim.aircraft_type || '').toUpperCase().split(/[\s\/,]+/).filter(t => t.length >= 3);
    const compatibleSpares = allItemsPlain
      .filter(item => {
        const models = Array.isArray(item.compatible_models) ? item.compatible_models : [];
        return models.some(m => {
          const mu = String(m || '').toUpperCase();
          return mu === simCodeUpper || mu === 'ALL' || acTokens.some(tok => mu.includes(tok));
        });
      });

    const nowMs = Date.now();
    const melRecords = plainMaint
      .filter(m => ['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'].includes(m.status) && m.mel_category && m.mel_category !== 'NONE')
      .map(m => {
        let daysRemaining = null;
        if (m.mel_expiry_date) {
          const expMs = new Date(`${String(m.mel_expiry_date).slice(0, 10)}T23:59:59Z`).getTime();
          if (!Number.isNaN(expMs)) daysRemaining = Math.ceil((expMs - nowMs) / 86400000);
        }
        return { ...m, days_remaining: daysRemaining };
      });

    const telemetry = computeSimulatorTelemetry(plainSim, {
      sorties: sorties.map(x => x.get({ plain: true })),
      maintenance: plainMaint,
      qtgRecords: qtgRecords.map(x => x.get({ plain: true })),
      subsystems: rawSubsPlain
    });

    res.json({
      success: true,
      data: {
        ...plainSim,
        hours_summary: hoursSummary,
        telemetry,
        subsystems: enrichedSubsystems,
        fleet_component_stats: fleetStats.items,
        known_component_names: fleetStats.known_component_names,
        warehouse_items: allItemsPlain,
        qtgRecords,
        sorties,
        maintenanceRecords,
        melRecords,
        recentStockMovements,
        compatibleSpares
      }
    });
  } catch (err) { next(err); }
});

// POST /simulators — register new simulator (no FSTD subsystem/QTG scaffold for non-FFS stations by default)
router.post('/', authorize('admin', 'manager'), async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const { data, error } = sanitizeSimulatorPayload(req.body, { isCreate: true });
    if (error) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: error });
    }

    const dup = await Simulator.findOne({ where: { code: data.code }, transaction });
    if (dup) {
      await transaction.rollback();
      return res.status(409).json({ success: false, message: `Simulator code "${data.code}" already exists.` });
    }

    const created = await Simulator.create(data, { transaction });
    const isFfsStation = (data.station_kind || 'FFS_BAY') === 'FFS_BAY';
    const shouldScaffoldSubs = isFfsStation ? req.body?.scaffold_subsystems !== false : req.body?.scaffold_subsystems === true;
    const shouldScaffoldQtg = isFfsStation ? req.body?.scaffold_qtg !== false : req.body?.scaffold_qtg === true;

    if (shouldScaffoldSubs) {
      const isFixedBase = data.platform_category === 'FTD_FNPT' || /fixed-base/i.test(data.motion_system || '');
      await SimulatorSubsystem.bulkCreate(
        DEFAULT_SUBSYSTEM_TEMPLATES.map(tpl => ({
          simulator_id: created.id,
          subsystem_code: tpl.subsystem_code,
          name: tpl.subsystem_code === 'MOTION' && isFixedBase ? 'Fixed-Base / G-Seat Interface' : tpl.name,
          status: 'NOMINAL',
          operating_hours: 0,
          is_replaced: false
        })),
        { transaction }
      );
    }

    if (shouldScaffoldQtg) {
      const yr = new Date().getUTCFullYear();
      await SimulatorQtgRecord.bulkCreate([
        { simulator_id: created.id, test_code: 'QTG-1.B.1', title: 'Performance & Acceleration Validation', category: 'PERFORMANCE', quarter: 'Q1', year: yr, mode: 'AUTO', status: 'PENDING', due_date: `${yr}-03-31` },
        { simulator_id: created.id, test_code: 'QTG-2.C.1', title: 'Handling Qualities & Primary Control Feel', category: 'HANDLING', quarter: 'Q2', year: yr, mode: 'AUTO', status: 'PENDING', due_date: `${yr}-06-30` },
        { simulator_id: created.id, test_code: 'QTG-3.A.1', title: 'Motion Cueing & Latency Compliance', category: 'MOTION_CUEING', quarter: 'Q3', year: yr, mode: 'AUTO', status: 'PENDING', due_date: `${yr}-09-30` },
        { simulator_id: created.id, test_code: 'QTG-4.D.1', title: 'Visual Collimation, Alignment & Luminance', category: 'VISUAL_SYSTEM', quarter: 'Q4', year: yr, mode: 'MANUAL', status: 'PENDING', due_date: `${yr}-12-15` }
      ], { transaction });
    }

    await transaction.commit();
    emitDomainUpdate({ domain: 'simulators', action: 'created', id: created.id, actorId: req.user?.id || null });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    await transaction.rollback();
    next(err);
  }
});

// PUT /simulators/:id — update simulator configuration & qualification
router.put('/:id', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const sim = await Simulator.findByPk(req.params.id);
    if (!sim) return res.status(404).json({ success: false, message: 'Simulator not found' });

    const { data, error } = sanitizeSimulatorPayload(req.body, { isCreate: false });
    if (error) return res.status(400).json({ success: false, message: error });

    if (data.code && data.code !== sim.code) {
      const dup = await Simulator.findOne({ where: { code: data.code, id: { [Op.ne]: sim.id } } });
      if (dup) return res.status(409).json({ success: false, message: `Simulator code "${data.code}" already exists.` });
    }

    await sim.update(data);
    emitDomainUpdate({ domain: 'simulators', action: 'updated', id: sim.id, actorId: req.user?.id || null });
    res.json({ success: true, data: sim });
  } catch (err) { next(err); }
});

// PATCH /simulators/:id/status — quick bay status + MEL limitation switch
router.patch('/:id/status', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const sim = await Simulator.findByPk(req.params.id);
    if (!sim) return res.status(404).json({ success: false, message: 'Simulator not found' });

    const status = String(req.body?.status || '').trim().toUpperCase();
    if (!VALID_SIM_STATUSES.has(status)) {
      return res.status(400).json({ success: false, message: 'Invalid simulator status.' });
    }

    const prevStatus = sim.status;
    const updates = { status };
    if (req.body?.limitations_mel !== undefined) {
      updates.limitations_mel = String(req.body.limitations_mel || '').trim() || null;
    }

    await sim.update(updates);
    emitDomainUpdate({ domain: 'simulators', action: 'status-changed', id: sim.id, status, actorId: req.user?.id || null });

    if (status !== prevStatus && (status === 'AOG' || status === 'DEGRADED')) {
      await broadcastOperationalAlert({
        req,
        type: status === 'AOG' ? 'SIMULATOR_AOG' : 'SIMULATOR_DEGRADED',
        title: `Simulator ${status}: ${sim.bay_code || sim.code} (${sim.name})`,
        body: updates.limitations_mel || sim.limitations_mel || `Status changed from ${prevStatus} to ${status}.`,
        link: `/simulators?simulatorId=${sim.id}`,
        excludeUserId: req.user?.id || null
      });
    }

    res.json({ success: true, data: sim });
  } catch (err) { next(err); }
});

// DELETE /simulators/:id
router.delete('/:id', authorize('admin', 'manager'), validateIdParam, async (req, res, next) => {
  const transaction = await sequelize.transaction();
  try {
    const sim = await Simulator.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!sim) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Simulator not found' });
    }

    await Operation.update({ simulator_id: null }, { where: { simulator_id: sim.id }, transaction });
    await MaintenanceRecord.update({ simulator_id: null }, { where: { simulator_id: sim.id }, paranoid: false, transaction });
    await PlannedMaintenanceTask.update({ simulator_id: null }, { where: { simulator_id: sim.id }, paranoid: false, transaction });
    await Task.update({ simulator_id: null }, { where: { simulator_id: sim.id }, transaction });
    await StockMovement.update({ simulator_id: null }, { where: { simulator_id: sim.id }, transaction });
    await InventoryItem.update({ installed_simulator_id: null }, { where: { installed_simulator_id: sim.id }, paranoid: false, transaction });

    await SimulatorShiftEntry.destroy({ where: { simulator_id: sim.id }, transaction });
    await SimulatorSubsystem.destroy({ where: { simulator_id: sim.id }, transaction });
    await SimulatorQtgRecord.destroy({ where: { simulator_id: sim.id }, transaction });

    await sim.destroy({ transaction });
    await transaction.commit();

    emitDomainUpdate({ domain: 'simulators', action: 'deleted', id: sim.id, actorId: req.user?.id || null });
    res.json({ success: true, message: 'Simulator deleted' });
  } catch (err) {
    await transaction.rollback().catch(() => {});
    next(err);
  }
});

// ── Simulator Subsystems Sub-section CRUD ────────────────────────────────────

router.get('/:id/subsystems', validateIdParam, async (req, res, next) => {
  try {
    const subs = await SimulatorSubsystem.findAll({
      where: { simulator_id: req.params.id },
      order: [['subsystem_code', 'ASC'], ['name', 'ASC']]
    });
    res.json({ success: true, data: subs });
  } catch (err) { next(err); }
});

router.post('/:id/subsystems', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const sim = await Simulator.findByPk(req.params.id, { attributes: ['id'] });
    if (!sim) return res.status(404).json({ success: false, message: 'Simulator not found' });

    const { data, error } = sanitizeSubsystemPayload(req.body, { isCreate: true });
    if (error) return res.status(400).json({ success: false, message: error });

    const created = await SimulatorSubsystem.create({
      ...data,
      simulator_id: sim.id,
      last_checked_at: new Date(),
      updated_by: req.user?.id || null
    });
    emitDomainUpdate({ domain: 'simulators', action: 'subsystem-created', simulatorId: sim.id, subsystemId: created.id, actorId: req.user?.id || null });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

router.put('/:id/subsystems/:subId', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const subId = parseInt(req.params.subId, 10);
    if (Number.isNaN(subId)) return res.status(400).json({ success: false, message: 'Invalid subsystem ID' });

    const sub = await SimulatorSubsystem.findOne({ where: { id: subId, simulator_id: req.params.id } });
    if (!sub) return res.status(404).json({ success: false, message: 'Subsystem not found' });

    const { data, error } = sanitizeSubsystemPayload(req.body, { isCreate: false });
    if (error) return res.status(400).json({ success: false, message: error });

    const prevStatus = sub.status;
    await sub.update({
      ...data,
      last_checked_at: new Date(),
      updated_by: req.user?.id || null
    });
    emitDomainUpdate({ domain: 'simulators', action: 'subsystem-updated', simulatorId: sub.simulator_id, subsystemId: sub.id, actorId: req.user?.id || null });

    if (data.status && data.status !== prevStatus && data.status === 'FAULT') {
      const sim = await Simulator.findByPk(sub.simulator_id, { attributes: ['id', 'code', 'bay_code', 'name'] });
      await broadcastOperationalAlert({
        req,
        type: 'SUBSYSTEM_FAULT',
        title: `Subsystem Fault: ${sim?.bay_code || sim?.code || `Bay #${sub.simulator_id}`} — ${sub.name}`,
        body: data.notes || sub.notes || `${sub.subsystem_code} reported FAULT.`,
        link: `/simulators?simulatorId=${sub.simulator_id}`,
        excludeUserId: req.user?.id || null
      });
    }

    res.json({ success: true, data: sub });
  } catch (err) { next(err); }
});

router.delete('/:id/subsystems/:subId', authorize('admin', 'manager'), validateIdParam, async (req, res, next) => {
  try {
    const subId = parseInt(req.params.subId, 10);
    if (Number.isNaN(subId)) return res.status(400).json({ success: false, message: 'Invalid subsystem ID' });

    const deleted = await SimulatorSubsystem.destroy({ where: { id: subId, simulator_id: req.params.id } });
    if (!deleted) return res.status(404).json({ success: false, message: 'Subsystem not found' });
    emitDomainUpdate({ domain: 'simulators', action: 'subsystem-deleted', simulatorId: Number(req.params.id), subsystemId: subId, actorId: req.user?.id || null });
    res.json({ success: true });
  } catch (err) { next(err); }
});

// ── Simulator QTG Records Sub-section CRUD ───────────────────────────────────

router.get('/:id/qtg', validateIdParam, async (req, res, next) => {
  try {
    const qtg = await SimulatorQtgRecord.findAll({
      where: { simulator_id: req.params.id },
      include: [{ model: User, as: 'executor', attributes: ['id', 'first_name', 'last_name', 'username'] }],
      order: [['year', 'DESC'], ['quarter', 'ASC'], ['test_code', 'ASC']]
    });
    res.json({ success: true, data: qtg });
  } catch (err) { next(err); }
});

router.post('/:id/qtg', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const sim = await Simulator.findByPk(req.params.id, { attributes: ['id'] });
    if (!sim) return res.status(404).json({ success: false, message: 'Simulator not found' });

    const { data, error } = sanitizeQtgPayload(req.body, { isCreate: true });
    if (error) return res.status(400).json({ success: false, message: error });

    const created = await SimulatorQtgRecord.create({
      ...data,
      simulator_id: sim.id,
      executed_by: data.executed_at ? req.user.id : null
    });
    emitDomainUpdate({ domain: 'simulators', action: 'qtg-created', simulatorId: sim.id, qtgId: created.id, actorId: req.user?.id || null });
    const full = await SimulatorQtgRecord.findByPk(created.id, {
      include: [{ model: User, as: 'executor', attributes: ['id', 'first_name', 'last_name', 'username'] }]
    });
    res.status(201).json({ success: true, data: full || created });
  } catch (err) { next(err); }
});

router.put('/:id/qtg/:qtgId', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const qtgId = parseInt(req.params.qtgId, 10);
    if (Number.isNaN(qtgId)) return res.status(400).json({ success: false, message: 'Invalid QTG ID' });

    const record = await SimulatorQtgRecord.findOne({ where: { id: qtgId, simulator_id: req.params.id } });
    if (!record) return res.status(404).json({ success: false, message: 'QTG record not found' });

    const { data, error } = sanitizeQtgPayload(req.body, { isCreate: false });
    if (error) return res.status(400).json({ success: false, message: error });

    const prevStatus = record.status;
    if (data.status && VALID_QTG_STATUSES.has(data.status) && data.status !== 'PENDING') {
      data.executed_by = req.user.id;
    }

    await record.update(data);
    emitDomainUpdate({ domain: 'simulators', action: 'qtg-updated', simulatorId: record.simulator_id, qtgId: record.id, actorId: req.user?.id || null });

    if (data.status && data.status !== prevStatus && data.status === 'FAILED') {
      const sim = await Simulator.findByPk(record.simulator_id, { attributes: ['id', 'code', 'bay_code', 'name'] });
      await broadcastOperationalAlert({
        req,
        type: 'QTG_FAILED',
        title: `QTG Failed: ${sim?.bay_code || sim?.code || `Bay #${record.simulator_id}`} — ${record.test_code}`,
        body: data.notes || record.notes || `${record.title} (${record.quarter} ${record.year}) marked FAILED.`,
        link: `/simulators?simulatorId=${record.simulator_id}`,
        excludeUserId: req.user?.id || null
      });
    }

    const full = await SimulatorQtgRecord.findByPk(record.id, {
      include: [{ model: User, as: 'executor', attributes: ['id', 'first_name', 'last_name', 'username'] }]
    });
    res.json({ success: true, data: full || record });
  } catch (err) { next(err); }
});

// POST /simulators/:id/qtg/clone-year — clone previous/source year's QTG schedule into target year as PENDING
router.post('/:id/qtg/clone-year', authorize('admin', 'manager', 'tech'), validateIdParam, async (req, res, next) => {
  try {
    const sim = await Simulator.findByPk(req.params.id, { attributes: ['id'] });
    if (!sim) return res.status(404).json({ success: false, message: 'Simulator not found' });

    const targetYear = Number(req.body?.target_year) || (new Date().getUTCFullYear() + 1);
    if (!Number.isInteger(targetYear) || targetYear < 2020 || targetYear > 2050) {
      return res.status(400).json({ success: false, message: 'Valid target_year (2020–2050) is required.' });
    }

    let sourceYear = Number(req.body?.source_year) || (targetYear - 1);
    let sourceRows = await SimulatorQtgRecord.findAll({
      where: { simulator_id: sim.id, year: sourceYear },
      order: [['quarter', 'ASC'], ['test_code', 'ASC']]
    });

    if (!sourceRows.length) {
      const latest = await SimulatorQtgRecord.findOne({
        where: { simulator_id: sim.id, year: { [Op.ne]: targetYear } },
        order: [['year', 'DESC']]
      });
      if (latest) {
        sourceYear = latest.year;
        sourceRows = await SimulatorQtgRecord.findAll({
          where: { simulator_id: sim.id, year: sourceYear },
          order: [['quarter', 'ASC'], ['test_code', 'ASC']]
        });
      }
    }

    if (!sourceRows.length) {
      return res.status(400).json({ success: false, message: 'No existing QTG records found to clone.' });
    }

    const existingTarget = await SimulatorQtgRecord.findAll({
      where: { simulator_id: sim.id, year: targetYear },
      attributes: ['quarter', 'test_code']
    });
    const existingKeys = new Set(existingTarget.map(r => `${r.quarter}::${r.test_code}`));

    const quarterDueDefault = { Q1: '03-31', Q2: '06-30', Q3: '09-30', Q4: '12-15' };
    const isTargetLeapYear = (targetYear % 4 === 0 && targetYear % 100 !== 0) || (targetYear % 400 === 0);
    const toInsert = [];
    for (const row of sourceRows) {
      const key = `${row.quarter}::${row.test_code}`;
      if (existingKeys.has(key)) continue;
      let dueSuffix = row.due_date ? String(row.due_date).slice(5, 10) : (quarterDueDefault[row.quarter] || '12-15');
      if (dueSuffix === '02-29' && !isTargetLeapYear) {
        dueSuffix = '02-28';
      }
      toInsert.push({
        simulator_id: sim.id,
        test_code: row.test_code,
        title: row.title,
        category: row.category,
        quarter: row.quarter,
        year: targetYear,
        mode: row.mode || 'AUTO',
        status: 'PENDING',
        due_date: `${targetYear}-${dueSuffix}`,
        notes: null
      });
    }

    if (toInsert.length > 0) {
      await SimulatorQtgRecord.bulkCreate(toInsert);
      emitDomainUpdate({ domain: 'simulators', action: 'qtg-cloned', simulatorId: sim.id, targetYear, actorId: req.user?.id || null });
    }

    res.status(201).json({
      success: true,
      data: {
        source_year: sourceYear,
        target_year: targetYear,
        created_count: toInsert.length,
        skipped_count: sourceRows.length - toInsert.length
      }
    });
  } catch (err) { next(err); }
});

router.delete('/:id/qtg/:qtgId', authorize('admin', 'manager'), validateIdParam, async (req, res, next) => {
  try {
    const qtgId = parseInt(req.params.qtgId, 10);
    if (Number.isNaN(qtgId)) return res.status(400).json({ success: false, message: 'Invalid QTG ID' });

    const deleted = await SimulatorQtgRecord.destroy({ where: { id: qtgId, simulator_id: req.params.id } });
    if (!deleted) return res.status(404).json({ success: false, message: 'QTG record not found' });
    emitDomainUpdate({ domain: 'simulators', action: 'qtg-deleted', simulatorId: Number(req.params.id), qtgId, actorId: req.user?.id || null });
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
