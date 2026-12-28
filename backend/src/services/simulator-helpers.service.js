// =============================================================================
// services/simulator-helpers.service.js — Pure Flight Simulator Fleet Helpers
// =============================================================================
'use strict';

const VALID_SIM_CATEGORIES = new Set(['COMMERCIAL_FIXED_WING', 'ROTORCRAFT', 'DEFENSE_FMS', 'FTD_FNPT']);
const VALID_SIM_STATUSES = new Set(['READY', 'IN_SORTIE', 'PRE_FLIGHT', 'MAINTENANCE', 'DEGRADED', 'AOG']);
const VALID_STATION_KINDS = new Set(['FFS_BAY', 'TEST_PLACE', 'IOS_CONSOLE', 'PROC_DEVICE']);
const VALID_SCHEDULING_MODES = new Set(['SORTIES', 'SHIFTS']);
const VALID_SHIFT_USAGE_STATUSES = new Set(['READY', 'IN_USE', 'NA']);
const VALID_SUBSYSTEM_CODES = new Set([
  'VISUAL', 'MOTION', 'CONTROL_LOADING', 'AVIONICS_COCKPIT', 'IOS', 'HOST_COMPUTE', 'SOUND', 'HVAC_POWER',
  'POWER_POE', 'CAMERA', 'NETWORK', 'DISPLAY', 'PERIPHERALS', 'COMPONENT'
]);
const VALID_SUBSYSTEM_STATUSES = new Set(['NOMINAL', 'DEGRADED', 'FAULT', 'MAINTENANCE']);
const VALID_QTG_CATEGORIES = new Set(['PERFORMANCE', 'HANDLING', 'MOTION_CUEING', 'VISUAL_SYSTEM', 'SOUND', 'IOS_NAV']);
const VALID_QTG_QUARTERS = new Set(['Q1', 'Q2', 'Q3', 'Q4']);
const VALID_QTG_MODES = new Set(['AUTO', 'MANUAL']);
const VALID_QTG_STATUSES = new Set(['PENDING', 'PASSED', 'TOLERANCE_WARN', 'FAILED']);

const DEFAULT_SUBSYSTEM_TEMPLATES = [
  { subsystem_code: 'VISUAL', name: 'Visual Display & Projectors' },
  { subsystem_code: 'MOTION', name: '6-DOF Motion Platform' },
  { subsystem_code: 'CONTROL_LOADING', name: 'Control Loading System (CLS)' },
  { subsystem_code: 'AVIONICS_COCKPIT', name: 'Cockpit Avionics & Panels' },
  { subsystem_code: 'IOS', name: 'Instructor Operating Station (IOS)' },
  { subsystem_code: 'HOST_COMPUTE', name: 'Real-Time Host Simulation Compute' },
  { subsystem_code: 'SOUND', name: '3D Acoustic & Comms System' },
  { subsystem_code: 'HVAC_POWER', name: 'Bay PDU, UPS & Precision HVAC' }
];

function cleanOptionalText(val, maxLen) {
  if (val === undefined) return { provided: false, value: undefined };
  if (val === null) return { provided: true, value: null };
  const s = String(val).trim();
  if (!s) return { provided: true, value: null };
  if (s.length > maxLen) return { error: `Field exceeds max length of ${maxLen} characters.` };
  return { provided: true, value: s };
}

function cleanOptionalDateOnly(val) {
  if (val === undefined) return { provided: false, value: undefined };
  if (val === null || val === '') return { provided: true, value: null };
  const s = String(val).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return { error: 'Date must use YYYY-MM-DD format.' };
  return { provided: true, value: s };
}

function cleanOptionalNumber(val, { min = 0, max = 999999, decimals = 1 } = {}) {
  if (val === undefined) return { provided: false, value: undefined };
  if (val === null || val === '') return { provided: true, value: null };
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) {
    return { error: `Numeric value must be between ${min} and ${max}.` };
  }
  const factor = Math.pow(10, decimals);
  return { provided: true, value: Math.round(n * factor) / factor };
}

function defaultSchedulingModeForKind(kind) {
  return (kind === 'TEST_PLACE' || kind === 'IOS_CONSOLE' || kind === 'PROC_DEVICE') ? 'SHIFTS' : 'SORTIES';
}

function formatPowerScheduleLabel(powerSchedule = '24x5', customHours = 24, customDays = [1, 2, 3, 4, 5], customLabel = null) {
  const mode = String(powerSchedule || '24x5').trim().toLowerCase();
  if (mode === '24x7') return '24/7';
  if (mode === '24x5') return '24/5';
  const explicitLabel = customLabel ? String(customLabel).trim().slice(0, 40) : '';
  if (explicitLabel) return explicitLabel;
  const hrs = Number.isFinite(Number(customHours)) ? Math.round(Number(customHours) * 10) / 10 : 24;
  const daysLen = Array.isArray(customDays) && customDays.length > 0 ? customDays.length : 5;
  return `${hrs}h · ${daysLen}/7`;
}

function sanitizeScheduleConfig(raw, schedulingMode = 'SORTIES') {
  if (raw === undefined) return { provided: false, value: undefined };
  if (raw === null) return { provided: true, value: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'schedule_config must be an object.' };
  }

  const opStart = normalizeHhMm(raw.operating_start, '06:00');
  const opEnd = normalizeHhMm(raw.operating_end, '22:00');

  const slotHoursNum = raw.default_slot_hours !== undefined && raw.default_slot_hours !== null && raw.default_slot_hours !== ''
    ? Number(raw.default_slot_hours)
    : (schedulingMode === 'SORTIES' ? 4 : 6);
  if (!Number.isFinite(slotHoursNum) || slotHoursNum < 0.5 || slotHoursNum > 24) {
    return { error: 'schedule_config.default_slot_hours must be between 0.5 and 24.' };
  }

  const turnaroundNum = raw.turnaround_minutes !== undefined && raw.turnaround_minutes !== null && raw.turnaround_minutes !== ''
    ? Number(raw.turnaround_minutes)
    : 0;
  if (!Number.isFinite(turnaroundNum) || turnaroundNum < 0 || turnaroundNum > 180) {
    return { error: 'schedule_config.turnaround_minutes must be between 0 and 180.' };
  }

  const slotPresets = [];
  if (Array.isArray(raw.slot_presets)) {
    for (const p of raw.slot_presets.slice(0, 12)) {
      if (!p || typeof p !== 'object') continue;
      const start = normalizeHhMm(p.start, null);
      const end = normalizeHhMm(p.end, null);
      if (!start || !end || start === end) continue;
      const label = String(p.label || `${start}–${end}`).trim().slice(0, 40) || `${start}–${end}`;
      slotPresets.push({ label, start, end });
    }
  }

  const shiftPresets = [];
  if (Array.isArray(raw.shift_presets)) {
    for (let i = 0; i < Math.min(6, raw.shift_presets.length); i++) {
      const sp = raw.shift_presets[i];
      if (!sp || typeof sp !== 'object') continue;
      const start = normalizeHhMm(sp.start, null);
      const end = normalizeHhMm(sp.end, null);
      if (!start || !end || start === end) continue;
      const name = String(sp.name || `SHIFT ${i + 1}`).trim().toUpperCase().slice(0, 32) || `SHIFT ${i + 1}`;
      const preFlight = normalizeHhMm(sp.pre_flight, start);
      shiftPresets.push({ name, start, end, pre_flight: preFlight });
    }
  }

  const config = {
    operating_start: opStart,
    operating_end: opEnd,
    default_slot_hours: Math.round(slotHoursNum * 2) / 2,
    turnaround_minutes: Math.round(turnaroundNum),
    slot_presets: slotPresets,
    shift_presets: shiftPresets
  };

  if (raw.commission_date !== undefined) {
    const cd = cleanOptionalDateOnly(raw.commission_date);
    if (cd.error) return { error: `schedule_config.commission_date: ${cd.error}` };
    if (cd.value) config.commission_date = cd.value;
  }

  if (raw.power_schedule !== undefined) {
    const ps = String(raw.power_schedule || '24x5').trim().toLowerCase();
    if (ps === '24x7') {
      config.power_schedule = '24x7';
    } else if (ps === 'custom') {
      config.power_schedule = 'custom';
      if (raw.custom_power_hours_per_day !== undefined && raw.custom_power_hours_per_day !== null && raw.custom_power_hours_per_day !== '') {
        const ch = Number(raw.custom_power_hours_per_day);
        if (!Number.isFinite(ch) || ch < 0.5 || ch > 24) {
          return { error: 'schedule_config.custom_power_hours_per_day must be between 0.5 and 24.' };
        }
        config.custom_power_hours_per_day = Math.round(ch * 10) / 10;
      } else {
        config.custom_power_hours_per_day = 24;
      }

      if (raw.custom_power_days !== undefined) {
        if (!Array.isArray(raw.custom_power_days)) {
          return { error: 'schedule_config.custom_power_days must be an array of weekday integers (0-6).' };
        }
        const days = [...new Set(raw.custom_power_days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
        if (days.length === 0) {
          return { error: 'schedule_config.custom_power_days must include at least one day.' };
        }
        config.custom_power_days = days;
      } else {
        config.custom_power_days = [1, 2, 3, 4, 5];
      }

      if (raw.custom_power_label !== undefined && raw.custom_power_label !== null) {
        const lbl = String(raw.custom_power_label).trim().slice(0, 40);
        if (lbl) config.custom_power_label = lbl;
      }
    } else {
      config.power_schedule = '24x5';
    }
  } else {
    config.power_schedule = schedulingMode === 'SHIFTS' ? '24x5' : '24x7';
  }

  return { provided: true, value: config };
}

function sanitizeSimulatorPayload(body = {}, { isCreate = false } = {}) {
  const payload = {};

  if (body.code !== undefined || isCreate) {
    const code = String(body.code ?? '').trim().toUpperCase();
    if (!code || code.length > 40) return { error: 'Simulator code is required (max 40 characters).' };
    payload.code = code;
  }

  if (body.name !== undefined || isCreate) {
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 200) return { error: 'Simulator name is required (max 200 characters).' };
    payload.name = name;
  }

  if (body.bay_code !== undefined || isCreate) {
    const bay = String(body.bay_code ?? '').trim().toUpperCase();
    if (!bay || bay.length > 40) return { error: 'Bay code is required (max 40 characters).' };
    payload.bay_code = bay;
  }

  if (body.aircraft_type !== undefined || isCreate) {
    const ac = String(body.aircraft_type ?? '').trim();
    if (!ac || ac.length > 120) return { error: 'Aircraft type is required (max 120 characters).' };
    payload.aircraft_type = ac;
  }

  if (body.platform_category !== undefined || isCreate) {
    const cat = String(body.platform_category ?? 'COMMERCIAL_FIXED_WING').trim().toUpperCase();
    if (!VALID_SIM_CATEGORIES.has(cat)) return { error: 'Invalid platform category.' };
    payload.platform_category = cat;
  }

  if (body.status !== undefined || isCreate) {
    const status = String(body.status ?? 'READY').trim().toUpperCase();
    if (!VALID_SIM_STATUSES.has(status)) return { error: 'Invalid simulator status.' };
    payload.status = status;
  }

  if (body.station_kind !== undefined || isCreate) {
    const kind = String(body.station_kind ?? 'FFS_BAY').trim().toUpperCase();
    if (!VALID_STATION_KINDS.has(kind)) return { error: 'Invalid station_kind.' };
    payload.station_kind = kind;
  }

  if (body.scheduling_mode !== undefined || isCreate) {
    const fallbackMode = defaultSchedulingModeForKind(payload.station_kind || 'FFS_BAY');
    const mode = String(body.scheduling_mode ?? fallbackMode).trim().toUpperCase();
    if (!VALID_SCHEDULING_MODES.has(mode)) return { error: 'scheduling_mode must be SORTIES or SHIFTS.' };
    payload.scheduling_mode = mode;
  }

  const schedCfgRes = sanitizeScheduleConfig(body.schedule_config, payload.scheduling_mode || 'SORTIES');
  if (schedCfgRes.error) return { error: schedCfgRes.error };
  if (schedCfgRes.provided) payload.schedule_config = schedCfgRes.value;

  if (body.sort_order !== undefined) {
    const so = Number(body.sort_order);
    if (!Number.isInteger(so) || so < 0 || so > 9999) {
      return { error: 'sort_order must be an integer between 0 and 9999.' };
    }
    payload.sort_order = so;
  }

  const textFields = [
    ['manufacturer', 120],
    ['serial_number', 100],
    ['authority', 60],
    ['qualification_level', 60],
    ['certificate_code', 100],
    ['engine_avionics', 200],
    ['software_load', 120],
    ['airac_cycle', 60],
    ['visual_system', 160],
    ['motion_system', 120],
    ['control_loading', 120],
    ['ios_config', 120],
    ['limitations_mel', 3000],
    ['notes', 4000]
  ];

  for (const [key, maxLen] of textFields) {
    const res = cleanOptionalText(body[key], maxLen);
    if (res.error) return { error: `${key}: ${res.error}` };
    if (res.provided) payload[key] = res.value;
  }

  for (const dKey of ['certificate_expiry', 'last_eval_date']) {
    const res = cleanOptionalDateOnly(body[dKey]);
    if (res.error) return { error: `${dKey}: ${res.error}` };
    if (res.provided) payload[dKey] = res.value;
  }

  const dailyHrs = cleanOptionalNumber(body.daily_available_hours, { min: 1, max: 24, decimals: 1 });
  if (dailyHrs.error) return { error: `daily_available_hours: ${dailyHrs.error}` };
  if (dailyHrs.provided) payload.daily_available_hours = dailyHrs.value ?? 20;

  for (const hKey of ['power_on_hours', 'motion_hours', 'visual_lamp_hours']) {
    const res = cleanOptionalNumber(body[hKey], { min: 0, max: 999999, decimals: 1 });
    if (res.error) return { error: `${hKey}: ${res.error}` };
    if (res.provided) payload[hKey] = res.value ?? 0;
  }

  if (body.asset_id !== undefined) {
    if (body.asset_id === null || body.asset_id === '') {
      payload.asset_id = null;
    } else {
      const aid = Number(body.asset_id);
      if (!Number.isInteger(aid) || aid < 1) return { error: 'Invalid asset_id.' };
      payload.asset_id = aid;
    }
  }

  return { data: payload };
}

function sanitizeSubsystemPayload(body = {}, { isCreate = false } = {}) {
  const payload = {};

  if (body.subsystem_code !== undefined || isCreate) {
    const sc = String(body.subsystem_code ?? 'COMPONENT').trim().toUpperCase();
    if (!VALID_SUBSYSTEM_CODES.has(sc)) return { error: 'Invalid subsystem_code.' };
    payload.subsystem_code = sc;
  }

  if (body.name !== undefined || isCreate) {
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 150) return { error: 'Subsystem name is required (max 150 characters).' };
    payload.name = name;
  }

  if (body.status !== undefined || isCreate) {
    const status = String(body.status ?? 'NOMINAL').trim().toUpperCase();
    if (!VALID_SUBSYSTEM_STATUSES.has(status)) return { error: 'Invalid subsystem status.' };
    payload.status = status;
  }

  for (const [k, len] of [
    ['part_number', 100],
    ['previous_part_number', 100],
    ['serial_number', 100],
    ['previous_serial_number', 100],
    ['firmware_version', 80],
    ['replacement_reason', 200],
    ['notes', 2000]
  ]) {
    const r = cleanOptionalText(body[k], len);
    if (r.error) return { error: r.error };
    if (r.provided) payload[k] = r.value;
  }

  const hrs = cleanOptionalNumber(body.operating_hours, { min: 0, max: 999999, decimals: 1 });
  if (hrs.error) return { error: hrs.error };
  if (hrs.provided) payload.operating_hours = hrs.value ?? 0;

  if (body.replacement_count !== undefined) {
    const rc = Number(body.replacement_count);
    if (!Number.isInteger(rc) || rc < 1 || rc > 99999) {
      return { error: 'replacement_count must be a positive integer.' };
    }
    payload.replacement_count = rc;
  } else if (isCreate) {
    payload.replacement_count = 1;
  }

  if (body.is_replaced !== undefined) {
    payload.is_replaced = Boolean(body.is_replaced);
  } else if (isCreate) {
    payload.is_replaced = true;
  }

  if (body.last_maintenance_id !== undefined) {
    if (body.last_maintenance_id === null || body.last_maintenance_id === '') {
      payload.last_maintenance_id = null;
    } else {
      const mid = Number(body.last_maintenance_id);
      if (!Number.isInteger(mid) || mid < 1) return { error: 'Invalid last_maintenance_id.' };
      payload.last_maintenance_id = mid;
    }
  }

  if (body.installed_at !== undefined) {
    if (body.installed_at === null || body.installed_at === '') {
      payload.installed_at = null;
    } else {
      const dt = new Date(body.installed_at);
      if (Number.isNaN(dt.getTime())) return { error: 'Invalid installed_at date.' };
      payload.installed_at = dt;
    }
  } else if (isCreate) {
    payload.installed_at = new Date();
  }

  for (const dKey of ['last_calibrated_at', 'next_calibration_due']) {
    const r = cleanOptionalDateOnly(body[dKey]);
    if (r.error) return { error: r.error };
    if (r.provided) payload[dKey] = r.value;
  }

  return { data: payload };
}

function sanitizeQtgPayload(body = {}, { isCreate = false } = {}) {
  const payload = {};

  if (body.test_code !== undefined || isCreate) {
    const tc = String(body.test_code ?? '').trim().toUpperCase();
    if (!tc || tc.length > 60) return { error: 'QTG test_code is required (max 60 characters).' };
    payload.test_code = tc;
  }

  if (body.title !== undefined || isCreate) {
    const title = String(body.title ?? '').trim();
    if (!title || title.length > 220) return { error: 'QTG title is required (max 220 characters).' };
    payload.title = title;
  }

  if (body.category !== undefined || isCreate) {
    const cat = String(body.category ?? 'PERFORMANCE').trim().toUpperCase();
    if (!VALID_QTG_CATEGORIES.has(cat)) return { error: 'Invalid QTG category.' };
    payload.category = cat;
  }

  if (body.quarter !== undefined || isCreate) {
    const q = String(body.quarter ?? 'Q1').trim().toUpperCase();
    if (!VALID_QTG_QUARTERS.has(q)) return { error: 'Invalid QTG quarter (Q1-Q4).' };
    payload.quarter = q;
  }

  if (body.year !== undefined || isCreate) {
    const yr = Number(body.year ?? new Date().getUTCFullYear());
    if (!Number.isInteger(yr) || yr < 2000 || yr > 2100) return { error: 'Invalid QTG year.' };
    payload.year = yr;
  }

  if (body.mode !== undefined || isCreate) {
    const mode = String(body.mode ?? 'AUTO').trim().toUpperCase();
    if (!VALID_QTG_MODES.has(mode)) return { error: 'Invalid QTG execution mode.' };
    payload.mode = mode;
  }

  if (body.status !== undefined || isCreate) {
    const st = String(body.status ?? 'PENDING').trim().toUpperCase();
    if (!VALID_QTG_STATUSES.has(st)) return { error: 'Invalid QTG status.' };
    payload.status = st;
    if (st === 'PASSED' || st === 'TOLERANCE_WARN' || st === 'FAILED') {
      payload.executed_at = body.executed_at ? new Date(body.executed_at) : new Date();
    }
  }

  const due = cleanOptionalDateOnly(body.due_date);
  if (due.error) return { error: due.error };
  if (due.provided) payload.due_date = due.value;

  for (const [k, len] of [['measured_delta', 120], ['notes', 2000]]) {
    const r = cleanOptionalText(body[k], len);
    if (r.error) return { error: r.error };
    if (r.provided) payload[k] = r.value;
  }

  return { data: payload };
}

function computeCertificateStatus(expiryDate, now = new Date()) {
  if (!expiryDate) return { status: 'UNSET', daysRemaining: null };
  const expMs = Date.parse(`${String(expiryDate).slice(0, 10)}T23:59:59Z`);
  if (!Number.isFinite(expMs)) return { status: 'UNSET', daysRemaining: null };

  const todayUtcStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysRemaining = Math.floor((expMs - todayUtcStart) / 86400000);

  if (daysRemaining < 0) return { status: 'EXPIRED', daysRemaining };
  if (daysRemaining <= 45) return { status: 'EXPIRING_SOON', daysRemaining };
  return { status: 'VALID', daysRemaining };
}

function computeSimulatorTelemetry(sim, { sorties = [], maintenance = [], qtgRecords = [], subsystems = [], now = new Date() } = {}) {
  const nowMs = now.getTime();
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0);
  const todayEnd = todayStart + 86400000;

  let scheduledMinutes = 0;
  let lostMinutes = 0;
  let todayMinutes = 0;
  let totalSorties = 0;
  let activeSortie = null;
  let nextSortie = null;

  for (const s of sorties) {
    if (!s || s.status === 'CANCELLED') continue;
    totalSorties += 1;

    const startMs = Date.parse(s.start_date);
    const endMs = s.end_date ? Date.parse(s.end_date) : (Number.isFinite(startMs) ? startMs + (Number(s.scheduled_hours || 2) * 3600000) : NaN);
    const schedMin = Number(s.scheduled_hours) > 0
      ? Math.round(Number(s.scheduled_hours) * 60)
      : (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? Math.round((endMs - startMs) / 60000) : 0);

    scheduledMinutes += schedMin;
    lostMinutes += Math.max(0, Number(s.lost_training_minutes) || 0);

    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const overlapStart = Math.max(startMs, todayStart);
      const overlapEnd = Math.min(endMs, todayEnd);
      if (overlapEnd > overlapStart) {
        todayMinutes += Math.round((overlapEnd - overlapStart) / 60000);
      }
    }

    if (s.status === 'IN_PROGRESS') {
      if (!activeSortie || startMs > Date.parse(activeSortie.start_date)) {
        activeSortie = s;
      }
    } else if (s.status === 'PLANNED' && Number.isFinite(startMs) && startMs >= nowMs) {
      if (!nextSortie || startMs < Date.parse(nextSortie.start_date)) {
        nextSortie = s;
      }
    }
  }

  const dispatchReliabilityPct = scheduledMinutes > 0
    ? Math.max(0, Math.min(100, Math.round(((scheduledMinutes - lostMinutes) / scheduledMinutes) * 1000) / 10))
    : 100;

  const todayFlightHours = Math.round((todayMinutes / 60) * 10) / 10;
  const dailyAvailableHours = Math.max(1, Number(sim?.daily_available_hours) || 20);
  const bayUtilizationPct = Math.min(100, Math.round((todayFlightHours / dailyAvailableHours) * 100));

  const openMaintenance = maintenance.filter(m => ['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'].includes(m.status));
  const openSnagsCount = openMaintenance.length;
  const aogSnagsCount = openMaintenance.filter(m => m.severity === 'AOG').length;

  const degradedSubsystemsCount = subsystems.filter(sub => sub.status && sub.status !== 'NOMINAL').length;

  const qtgTotal = qtgRecords.length;
  const qtgPassed = qtgRecords.filter(q => q.status === 'PASSED').length;
  const qtgWarn = qtgRecords.filter(q => q.status === 'TOLERANCE_WARN').length;
  const qtgFailed = qtgRecords.filter(q => q.status === 'FAILED').length;
  const qtgPending = qtgRecords.filter(q => q.status === 'PENDING').length;

  return {
    totalSorties,
    todayFlightHours,
    dailyAvailableHours,
    bayUtilizationPct,
    scheduledHoursTotal: Math.round((scheduledMinutes / 60) * 10) / 10,
    lostTrainingMinutes: lostMinutes,
    dispatchReliabilityPct,
    activeSortie: activeSortie ? {
      id: activeSortie.id,
      sortie_code: activeSortie.sortie_code,
      title: activeSortie.title,
      mission_name: activeSortie.mission_name || null,
      instructor_name: activeSortie.instructor_name || null,
      pilot_name: activeSortie.pilot_name || null,
      copilot_name: activeSortie.copilot_name || null,
      customer_operator: activeSortie.customer_operator,
      start_date: activeSortie.start_date,
      end_date: activeSortie.end_date
    } : null,
    nextSortie: nextSortie ? {
      id: nextSortie.id,
      sortie_code: nextSortie.sortie_code,
      title: nextSortie.title,
      mission_name: nextSortie.mission_name || null,
      instructor_name: nextSortie.instructor_name || null,
      pilot_name: nextSortie.pilot_name || null,
      copilot_name: nextSortie.copilot_name || null,
      customer_operator: nextSortie.customer_operator,
      start_date: nextSortie.start_date,
      end_date: nextSortie.end_date
    } : null,
    openSnagsCount,
    aogSnagsCount,
    subsystemCount: subsystems.length,
    degradedSubsystemsCount,
    qtgSummary: {
      total: qtgTotal,
      passed: qtgPassed,
      warn: qtgWarn,
      failed: qtgFailed,
      pending: qtgPending,
      completionPct: qtgTotal > 0 ? Math.round(((qtgPassed + qtgWarn) / qtgTotal) * 100) : 100
    },
    certificate: computeCertificateStatus(sim?.certificate_expiry, now)
  };
}

function detectSortieBayConflict(
  proposed = {},
  existingSorties = [],
  simulator = null,
  subsystems = [],
  maintenanceWindows = [],
  dailyShiftStatus = null
) {
  const startMs = Date.parse(proposed.start_date);
  const endMs = proposed.end_date ? Date.parse(proposed.end_date) : (Number.isFinite(startMs) ? startMs + 7200000 : NaN);
  const excludeId = proposed.exclude_id ? Number(proposed.exclude_id) : null;
  const warnings = [];
  const overlappingSorties = [];
  const overlappingMaintenance = [];

  if (simulator) {
    if (simulator.status === 'AOG') {
      warnings.push(`${simulator.bay_code} (${simulator.code}) is currently AOG / Grounded.`);
    } else if (simulator.status === 'MAINTENANCE') {
      warnings.push(`${simulator.bay_code} (${simulator.code}) is scheduled under Maintenance.`);
    } else if (simulator.status === 'DEGRADED' && simulator.limitations_mel) {
      warnings.push(`MEL Limitation active: ${simulator.limitations_mel}`);
    }

    if (String(dailyShiftStatus || '').toUpperCase() === 'NA') {
      warnings.push(`${simulator.bay_code} is marked NA (Not Available) on the Daily Station Operations sheet for this date.`);
    }

    if (String(simulator.scheduling_mode || '').toUpperCase() === 'SHIFTS') {
      warnings.push(`${simulator.bay_code} (${simulator.code}) is configured in Daily Shifts mode rather than Sorties mode.`);
    }

    if (proposed.motion_required !== false) {
      if (simulator.platform_category === 'FTD_FNPT') {
        warnings.push(`${simulator.code} is Fixed-Base (${simulator.qualification_level}); motion cueing is unavailable.`);
      } else {
        const motionSub = (subsystems || []).find(s => s.subsystem_code === 'MOTION');
        if (motionSub && (motionSub.status === 'FAULT' || motionSub.status === 'MAINTENANCE')) {
          warnings.push(`Motion 6-DOF subsystem on ${simulator.bay_code} is currently ${motionSub.status}.`);
        }
      }
    }
  }

  if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
    for (const s of existingSorties || []) {
      if (!s || s.status === 'CANCELLED') continue;
      if (excludeId && Number(s.id) === excludeId) continue;

      const sStart = Date.parse(s.start_date);
      const sEnd = s.end_date ? Date.parse(s.end_date) : (Number.isFinite(sStart) ? sStart + 7200000 : NaN);
      if (!Number.isFinite(sStart) || !Number.isFinite(sEnd)) continue;

      if (startMs < sEnd && endMs > sStart) {
        overlappingSorties.push({
          id: s.id,
          sortie_code: s.sortie_code || `SRT-${s.id}`,
          title: s.title,
          status: s.status,
          start_date: s.start_date,
          end_date: s.end_date
        });
      }
    }

    for (const mw of maintenanceWindows || []) {
      const mStart = Date.parse(mw.start_date);
      const mEnd = mw.end_date ? Date.parse(mw.end_date) : (Number.isFinite(mStart) ? mStart + 7200000 : NaN);
      if (!Number.isFinite(mStart) || !Number.isFinite(mEnd)) continue;
      if (startMs < mEnd && endMs > mStart) {
        overlappingMaintenance.push({
          id: mw.id,
          title: mw.title,
          source: mw.source || 'MAINTENANCE_WO',
          start_date: mw.start_date,
          end_date: mw.end_date
        });
      }
    }
  }

  if (overlappingMaintenance.length > 0) {
    warnings.unshift(`Maintenance window conflict (${overlappingMaintenance.length}): ${overlappingMaintenance[0].title}`);
  }
  if (overlappingSorties.length > 0) {
    warnings.unshift(`Time-slot conflict with ${overlappingSorties.length} existing sortie(s) in this bay.`);
  }

  return {
    hasOverlap: overlappingSorties.length > 0 || overlappingMaintenance.length > 0,
    overlappingSorties,
    overlappingMaintenance,
    warnings
  };
}

/**
 * Normalizes flexible time input ("6:30", "06:40", "17:00", "0:00") into "HH:MM".
 */
function normalizeHhMm(value, fallback = '00:00') {
  if (value === undefined || value === null || value === '') return fallback;
  const raw = String(value).trim();
  const match = raw.match(/^(\d{1,2}):(\d{1,2})(?::\d{1,2})?$/);
  if (!match) return fallback;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallback;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Computes active testing session duration in minutes between start and end HH:MM.
 * Returns 0 when idle ("00:00" on either boundary or equal start/end).
 */
function computeTestingDurationMinutes(startHhMm, endHhMm, { usageStatus = null, allowMidnight = false } = {}) {
  const start = normalizeHhMm(startHhMm, '00:00');
  const end = normalizeHhMm(endHhMm, '00:00');
  if (start === '00:00' && end === '00:00') return 0;

  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin === endMin) return 0;
  const midnightOk = allowMidnight || String(usageStatus || '').toUpperCase() === 'IN_USE';
  if (!midnightOk && (end === '00:00' || start === '00:00')) return 0;
  if (endMin >= startMin) return endMin - startMin;
  return (24 * 60 - startMin) + endMin;
}

/**
 * Actual testing minutes logged by one shift entry. This is the only definition of
 * "actual hours" on the platform: a READY device is on standby and an NA device is
 * unavailable, so neither counts, whatever times are written on the entry.
 */
function computeActualTestingMinutes(entry) {
  if (String(entry?.usage_status || '').toUpperCase() !== 'IN_USE') return 0;
  return computeTestingDurationMinutes(entry.sim_testing_start, entry.sim_testing_end, { usageStatus: 'IN_USE' });
}

/**
 * Resolves usage_status ('READY' | 'IN_USE' | 'NA') when time fields or status change.
 */
function deriveEntryUsageStatus({ currentStatus = 'READY', requestedStatus, startHhMm, endHhMm }) {
  if (requestedStatus !== undefined && requestedStatus !== null && requestedStatus !== '') {
    const reqUp = String(requestedStatus).trim().toUpperCase();
    if (VALID_SHIFT_USAGE_STATUSES.has(reqUp)) {
      return reqUp;
    }
  }
  if (String(currentStatus).toUpperCase() === 'NA') {
    return 'NA';
  }
  const s = normalizeHhMm(startHhMm, '00:00');
  const e = normalizeHhMm(endHhMm, '00:00');
  return (s !== '00:00' || e !== '00:00') ? 'IN_USE' : 'READY';
}

/**
 * Projects daily operating sheets (for all SHIFTS-mode simulators across FFS, TP, IOS)
 * into 24-hour timeline bars for Sorties & Dispatch — including cross-midnight splits
 * and optional mission / external crew fields.
 */
function buildTimelineShiftBlocks(sheets = [], { prevDaySheets = [] } = {}) {
  const blocks = [];
  const statusBySimulator = {};

  const hhMmToMin = (t) => {
    const [h, m] = normalizeHhMm(t, '00:00').split(':').map(Number);
    return h * 60 + m;
  };

  // 1. Cross-midnight carry-in from previous day's IN_USE shifts (e.g. 22:00 -> 02:00)
  for (const prevSheet of prevDaySheets || []) {
    if (!prevSheet || !prevSheet.log) continue;
    const stationKind = prevSheet.log.station_kind || 'TEST_PLACE';
    for (const shift of prevSheet.shifts || []) {
      const shiftName = shift.shift_name || `SHIFT ${shift.shift_number || 1}`;
      for (const entry of shift.entries || []) {
        const simId = Number(entry.simulator_id);
        if (!simId || String(entry.usage_status || '').toUpperCase() !== 'IN_USE') continue;
        const startT = normalizeHhMm(entry.sim_testing_start, '00:00');
        const endT = normalizeHhMm(entry.sim_testing_end, '00:00');
        if (startT === '00:00' || endT === '00:00') continue;
        const startMin = hhMmToMin(startT);
        const endMin = hhMmToMin(endT);
        if (endMin > 0 && endMin < startMin) {
          blocks.push({
            id: `shift-carry-${entry.id || `${simId}-${shift.id}`}`,
            entry_id: entry.id || null,
            shift_id: shift.id || null,
            shift_number: shift.shift_number || 1,
            log_date: prevSheet.log.log_date,
            simulator_id: simId,
            station_kind: stationKind,
            block_kind: 'SHIFT_IN_USE',
            usage_status: 'IN_USE',
            shift_name: shiftName,
            start_time: '00:00',
            end_time: endT,
            display_start_time: startT,
            display_end_time: endT,
            continued_from_prev_day: true,
            continues_next_day: false,
            duration_minutes: endMin,
            test_program: entry.test_program || null,
            test_leader_name: entry.test_leader_name || null,
            mission_name: entry.mission_name || null,
            instructor_name: entry.instructor_name || null,
            pilot_name: entry.pilot_name || null,
            copilot_name: entry.copilot_name || null,
            weather_profile: entry.weather_profile || null,
            scenario_code: entry.scenario_code || null,
            notes: entry.notes || null
          });
        }
      }
    }
  }

  // 2. Current day sheets
  for (const sheet of sheets || []) {
    if (!sheet || !sheet.log) continue;
    const log = sheet.log;
    const stationKind = log.station_kind || 'TEST_PLACE';
    const readiness = normalizeHhMm(log.system_readiness_time, '06:30');
    const postTesting = normalizeHhMm(log.post_testing_time, '17:00');
    const logout = normalizeHhMm(log.logout_time, '18:00');
    const fallbackEnd = postTesting !== '00:00' ? postTesting : (logout !== '00:00' ? logout : '17:00');

    const bySim = new Map();
    for (const shift of sheet.shifts || []) {
      const shiftName = shift.shift_name || `SHIFT ${shift.shift_number || 1}`;
      const preFlight = normalizeHhMm(shift.pre_flight_test_time, readiness);

      for (const entry of shift.entries || []) {
        const simId = Number(entry.simulator_id);
        if (!simId) continue;
        const list = bySim.get(simId) || [];
        list.push({
          id: entry.id,
          shift_id: shift.id,
          shift_number: shift.shift_number || 1,
          shift_name: shiftName,
          pre_flight_test_time: preFlight,
          usage_status: String(entry.usage_status || 'READY').toUpperCase(),
          sim_testing_start: normalizeHhMm(entry.sim_testing_start, '00:00'),
          sim_testing_end: normalizeHhMm(entry.sim_testing_end, '00:00'),
          test_program: entry.test_program || null,
          test_leader_name: entry.test_leader_name || null,
          mission_name: entry.mission_name || null,
          instructor_name: entry.instructor_name || null,
          pilot_name: entry.pilot_name || null,
          copilot_name: entry.copilot_name || null,
          weather_profile: entry.weather_profile || null,
          scenario_code: entry.scenario_code || null,
          notes: entry.notes || null
        });
        bySim.set(simId, list);
      }
    }

    for (const [simId, entries] of bySim.entries()) {
      const inUseEntries = entries.filter(e => e.usage_status === 'IN_USE');
      const naEntries = entries.filter(e => e.usage_status === 'NA');
      const readyEntries = entries.filter(e => e.usage_status === 'READY');

      if (inUseEntries.length > 0) {
        statusBySimulator[simId] = 'IN_USE';
        for (const e of inUseEntries) {
          const startTime = e.sim_testing_start !== '00:00'
            ? e.sim_testing_start
            : (e.pre_flight_test_time !== '00:00' ? e.pre_flight_test_time : readiness);
          const rawEndTime = e.sim_testing_end !== '00:00' ? e.sim_testing_end : fallbackEnd;
          const startMin = hhMmToMin(startTime);
          const rawEndMin = hhMmToMin(rawEndTime);
          const crossesMidnight = rawEndTime !== '00:00' && rawEndMin < startMin;
          const clippedEndTime = crossesMidnight ? '24:00' : rawEndTime;

          blocks.push({
            id: `shift-in-use-${e.id || `${simId}-${e.shift_id}`}`,
            entry_id: e.id || null,
            shift_id: e.shift_id || null,
            shift_number: e.shift_number || 1,
            log_date: log.log_date,
            simulator_id: simId,
            station_kind: stationKind,
            block_kind: 'SHIFT_IN_USE',
            usage_status: 'IN_USE',
            shift_name: e.shift_name,
            start_time: startTime,
            end_time: clippedEndTime,
            display_start_time: startTime,
            display_end_time: rawEndTime,
            continued_from_prev_day: false,
            continues_next_day: crossesMidnight,
            duration_minutes: computeTestingDurationMinutes(startTime, rawEndTime, { usageStatus: 'IN_USE' }),
            test_program: e.test_program || null,
            test_leader_name: e.test_leader_name || null,
            mission_name: e.mission_name,
            instructor_name: e.instructor_name,
            pilot_name: e.pilot_name,
            copilot_name: e.copilot_name,
            weather_profile: e.weather_profile,
            scenario_code: e.scenario_code,
            notes: e.notes
          });
        }
      } else if (naEntries.length > 0) {
        statusBySimulator[simId] = 'NA';
        const firstNa = naEntries[0];
        blocks.push({
          id: `shift-na-${simId}-${log.log_date}`,
          entry_id: firstNa.id || null,
          shift_id: firstNa.shift_id || null,
          shift_number: firstNa.shift_number || 1,
          log_date: log.log_date,
          simulator_id: simId,
          station_kind: stationKind,
          block_kind: 'SHIFT_NA',
          usage_status: 'NA',
          shift_name: naEntries.map(e => e.shift_name).join(' / '),
          start_time: readiness,
          end_time: fallbackEnd,
          display_start_time: readiness,
          display_end_time: fallbackEnd,
          continued_from_prev_day: false,
          continues_next_day: false,
          duration_minutes: computeTestingDurationMinutes(readiness, fallbackEnd),
          test_program: firstNa.test_program || null,
          test_leader_name: firstNa.test_leader_name || null,
          mission_name: firstNa.mission_name,
          instructor_name: firstNa.instructor_name,
          pilot_name: firstNa.pilot_name,
          copilot_name: firstNa.copilot_name,
          weather_profile: firstNa.weather_profile,
          scenario_code: firstNa.scenario_code,
          notes: naEntries.map(e => e.notes).filter(Boolean).join(' · ') || firstNa.notes || null
        });
      } else if (readyEntries.length > 0) {
        statusBySimulator[simId] = 'READY';
        const firstReady = readyEntries[0];
        const noteText = readyEntries.map(e => e.notes).filter(Boolean).join(' · ') || null;
        blocks.push({
          id: `shift-ready-${simId}-${log.log_date}`,
          entry_id: firstReady.id || null,
          shift_id: firstReady.shift_id || null,
          shift_number: firstReady.shift_number || 1,
          log_date: log.log_date,
          simulator_id: simId,
          station_kind: stationKind,
          block_kind: 'SHIFT_READY',
          usage_status: 'READY',
          shift_name: firstReady.shift_name,
          start_time: readiness,
          end_time: fallbackEnd,
          display_start_time: readiness,
          display_end_time: fallbackEnd,
          continued_from_prev_day: false,
          continues_next_day: false,
          duration_minutes: computeTestingDurationMinutes(readiness, fallbackEnd),
          test_program: firstReady.test_program || null,
          test_leader_name: firstReady.test_leader_name || null,
          mission_name: firstReady.mission_name,
          instructor_name: firstReady.instructor_name,
          pilot_name: firstReady.pilot_name,
          copilot_name: firstReady.copilot_name,
          weather_profile: firstReady.weather_profile,
          scenario_code: firstReady.scenario_code,
          notes: noteText
        });
      }
    }
  }

  return { blocks, statusBySimulator };
}

/**
 * Projects scheduled Maintenance Work Orders and Planned Maintenance occurrences
 * onto 24-hour simulator timeline bars for Sorties & Dispatch.
 */
function buildTimelineMaintenanceBlocks(dateStr, maintRecords = [], plannedOccurrences = [], simulators = []) {
  const blocks = [];
  const toHhMm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;

  for (const m of maintRecords || []) {
    if (!m || !m.simulator_id || !m.scheduled_date) continue;
    const start = new Date(m.scheduled_date);
    if (Number.isNaN(start.getTime())) continue;
    const hours = Number(m.downtime_hours) > 0 ? Math.min(12, Number(m.downtime_hours)) : 2;
    const end = new Date(start.getTime() + hours * 3600000);
    blocks.push({
      id: `maint-wo-${m.id}`,
      simulator_id: Number(m.simulator_id),
      source: 'MAINTENANCE_WO',
      title: m.title || 'Maintenance Work Order',
      start_date: start.toISOString(),
      end_date: end.toISOString(),
      start_time: toHhMm(start),
      end_time: toHhMm(end),
      status: m.status || 'SCHEDULED',
      severity: m.severity || 'MINOR',
      record_id: Number(m.id)
    });
  }

  const simMatchList = (simulators || []).map(s => ({
    id: Number(s.id),
    tokens: [s.bay_code, s.code, s.name]
      .filter(Boolean)
      .map(t => String(t).toUpperCase().trim())
      .filter(t => t.length >= 3)
  }));

  for (const occ of plannedOccurrences || []) {
    if (!occ || occ.status === 'DONE') continue;
    const haystack = `${occ.system || ''} ${occ.subsystem || ''} ${occ.task || ''}`.toUpperCase();
    const matched = simMatchList.find(s => s.tokens.some(tok => haystack.includes(tok)));
    if (!matched) continue;
    const start = occ.operationDateStart ? new Date(occ.operationDateStart) : null;
    const end = occ.operationDateEnd ? new Date(occ.operationDateEnd) : null;
    const startHhMm = start && !Number.isNaN(start.getTime()) ? toHhMm(start) : '08:00';
    const endHhMm = end && !Number.isNaN(end.getTime()) ? toHhMm(end) : '10:00';
    blocks.push({
      id: `planned-pm-${occ.masterId || occ.id}-${dateStr}`,
      simulator_id: matched.id,
      source: 'PLANNED_MAINT',
      title: occ.task || occ.subsystem || 'Planned Maintenance',
      start_date: start && !Number.isNaN(start.getTime()) ? start.toISOString() : null,
      end_date: end && !Number.isNaN(end.getTime()) ? end.toISOString() : null,
      start_time: startHhMm,
      end_time: endHhMm,
      status: occ.status || 'TODO',
      severity: 'MINOR',
      record_id: Number(occ.masterId || occ.id) || null
    });
  }

  return blocks;
}

function toUtcDateIso(input) {
  if (!input) return null;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
    return null;
  }
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

/**
 * Computes 24h (5/7 Mon-Fri or 7/7) powered-on hours, actual testing hours,
 * offline (NA) hours, standby hours, and utilization metrics for a station or replaced component.
 */
function computeStationHoursSummary(sim = {}, shiftEntries = [], { fromDate = null, now = new Date() } = {}) {
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const todayIso = nowDate.toISOString().slice(0, 10);
  const nowMs = nowDate.getTime();

  let scheduleCfg = sim?.schedule_config;
  if (typeof scheduleCfg === 'string') {
    try { scheduleCfg = JSON.parse(scheduleCfg); } catch { scheduleCfg = null; }
  }
  const rawPowerSched = String(scheduleCfg?.power_schedule || '24x5').trim().toLowerCase();
  const powerSchedule = rawPowerSched === '24x7' ? '24x7' : (rawPowerSched === 'custom' ? 'custom' : '24x5');
  const parsedCustomHrs = Number(scheduleCfg?.custom_power_hours_per_day);
  const dailyPowerHours = powerSchedule === 'custom' && Number.isFinite(parsedCustomHrs) && parsedCustomHrs >= 0.5 && parsedCustomHrs <= 24
    ? Math.round(parsedCustomHrs * 10) / 10
    : 24;
  const customDaysRaw = Array.isArray(scheduleCfg?.custom_power_days)
    ? [...new Set(scheduleCfg.custom_power_days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : [];
  const activeDayList = powerSchedule === '24x7'
    ? [0, 1, 2, 3, 4, 5, 6]
    : (powerSchedule === 'custom' && customDaysRaw.length > 0 ? customDaysRaw : [1, 2, 3, 4, 5]);
  const activeDaySet = new Set(activeDayList);
  const powerScheduleLabel = formatPowerScheduleLabel(powerSchedule, dailyPowerHours, activeDayList, scheduleCfg?.custom_power_label);

  const validEntries = Array.isArray(shiftEntries) ? shiftEntries : [];
  let earliestEntryIso = null;
  for (const e of validEntries) {
    const dIso = toUtcDateIso(e?.log_date);
    if (dIso && (!earliestEntryIso || dIso < earliestEntryIso)) {
      earliestEntryIso = dIso;
    }
  }

  const fromIso = toUtcDateIso(fromDate);
  const commissionIso = toUtcDateIso(scheduleCfg?.commission_date);
  const createdIso = toUtcDateIso(sim?.created_at || sim?.createdAt);
  const startDateIso = fromIso || commissionIso || earliestEntryIso || createdIso || todayIso;

  let fromTimestampMs = null;
  if (fromDate) {
    const isDateOnlyStr = typeof fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fromDate.trim());
    if (!isDateOnlyStr) {
      const parsedFrom = new Date(fromDate);
      if (!Number.isNaN(parsedFrom.getTime())) {
        fromTimestampMs = parsedFrom.getTime();
      }
    }
  }
  const installMinOfDay = fromTimestampMs !== null
    ? (new Date(fromTimestampMs).getUTCHours() * 60 + new Date(fromTimestampMs).getUTCMinutes())
    : null;

  const todayElapsedHours = Math.min(24, Math.max(0, nowDate.getUTCHours() + nowDate.getUTCMinutes() / 60));

  // Index shift entries in [startDateIso .. todayIso]
  const entriesByDate = new Map();
  let testingMinutes = 0;
  let testingSessionsCount = 0;

  for (const e of validEntries) {
    const dIso = toUtcDateIso(e?.log_date);
    if (!dIso || dIso < startDateIso || dIso > todayIso) continue;

    if (!entriesByDate.has(dIso)) entriesByDate.set(dIso, []);
    entriesByDate.get(dIso).push(e);

    const statusUp = String(e.usage_status || 'READY').toUpperCase();
    let durMin = 0;
    if (dIso === startDateIso && installMinOfDay !== null) {
      if (statusUp === 'IN_USE') {
        const sNorm = normalizeHhMm(e.sim_testing_start, '00:00');
        const eNorm = normalizeHhMm(e.sim_testing_end, '00:00');
        if (sNorm !== '00:00' || eNorm !== '00:00') {
          const [sh, sm] = sNorm.split(':').map(Number);
          const [eh, em] = eNorm.split(':').map(Number);
          const sMin = sh * 60 + sm;
          const eMin = eh * 60 + em;
          if (eMin > sMin) {
            durMin = Math.max(0, eMin - Math.max(sMin, installMinOfDay));
          } else if (eMin < sMin) {
            durMin = Math.max(0, 1440 - Math.max(sMin, installMinOfDay)) + eMin;
          }
        }
      }
    } else {
      durMin = computeActualTestingMinutes(e);
    }
    testingMinutes += durMin;
    if (durMin > 0 || (statusUp === 'IN_USE' && (dIso !== startDateIso || installMinOfDay === null))) {
      testingSessionsCount += 1;
    }
  }

  let scheduledPowerHours = 0;
  let offlineHours = 0;
  let operatingDaysCount = 0;
  let naDaysCount = 0;
  let naShiftsCount = 0;
  let daysSinceStart = 0;

  if (startDateIso <= todayIso) {
    const [sy, sm, sd] = startDateIso.split('-').map(Number);
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const cur = new Date(Date.UTC(sy, sm - 1, sd, 0, 0, 0, 0));
    const end = new Date(Date.UTC(ty, tm - 1, td, 0, 0, 0, 0));
    const rawDiffDays = Math.floor((end.getTime() - cur.getTime()) / 86400000);
    daysSinceStart = Math.max(0, rawDiffDays);

    let guard = 0;
    while (cur.getTime() <= end.getTime() && guard < 3650) {
      guard += 1;
      const iso = cur.toISOString().slice(0, 10);
      const dow = cur.getUTCDay();
      const isOperatingDay = activeDaySet.has(dow);

      let dayCapacity = 0;
      if (isOperatingDay) {
        operatingDaysCount += 1;
        if (iso === startDateIso && fromTimestampMs !== null) {
          const dayEndMs = iso === todayIso ? nowMs : (cur.getTime() + 86400000);
          const boundedStart = Math.max(cur.getTime(), fromTimestampMs);
          const elapsedDayFrac = Math.max(0, Math.min(1, (dayEndMs - boundedStart) / 86400000));
          dayCapacity = elapsedDayFrac * dailyPowerHours;
        } else if (iso === todayIso) {
          dayCapacity = (todayElapsedHours / 24) * dailyPowerHours;
        } else {
          dayCapacity = dailyPowerHours;
        }
        scheduledPowerHours += dayCapacity;
      }

      const dayEntries = entriesByDate.get(iso) || [];
      if (dayEntries.length > 0 && dayCapacity > 0) {
        const naCount = dayEntries.filter(x => String(x.usage_status || '').toUpperCase() === 'NA').length;
        if (naCount > 0) {
          naDaysCount += 1;
          naShiftsCount += naCount;
          offlineHours += dayCapacity * (naCount / dayEntries.length);
        }
      }

      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }

  const scheduledRounded = round1(scheduledPowerHours);
  const offlineRounded = Math.min(scheduledRounded, round1(offlineHours));
  const effectivePowerOnHours = Math.max(0, round1(scheduledRounded - offlineRounded));
  const testingHours = round1(testingMinutes / 60);
  const standbyHours = Math.max(0, round1(effectivePowerOnHours - testingHours));
  const uptimePct = scheduledRounded > 0 ? round1((effectivePowerOnHours / scheduledRounded) * 100) : 100;
  const testingUtilizationPct = effectivePowerOnHours > 0
    ? round1(Math.min(100, (testingHours / effectivePowerOnHours) * 100))
    : 0;

  return {
    start_date: startDateIso,
    start_timestamp: fromTimestampMs !== null ? new Date(fromTimestampMs).toISOString() : null,
    power_schedule: powerSchedule,
    power_schedule_label: powerScheduleLabel,
    daily_power_hours: dailyPowerHours,
    active_power_days: activeDayList,
    operating_days_count: operatingDaysCount,
    days_since_start: daysSinceStart,
    scheduled_power_hours: scheduledRounded,
    effective_power_on_hours: effectivePowerOnHours,
    testing_hours: testingHours,
    offline_hours: offlineRounded,
    standby_hours: standbyHours,
    uptime_pct: uptimePct,
    testing_utilization_pct: testingUtilizationPct,
    na_days_count: naDaysCount,
    na_shifts_count: naShiftsCount,
    testing_sessions_count: testingSessionsCount
  };
}

/**
 * Extracts normalized replaced-component records from a MaintenanceRecord payload/row
 * so one Maintenance Work Order can automatically populate station Subsystems & Replacements.
 */
function extractReplacedComponentsFromMaintenance(rec = {}, explicitComponents = null) {
  const rawSub = String(rec?.subsystem_code || 'COMPONENT').trim().toUpperCase();
  const defaultSubsystemCode = VALID_SUBSYSTEM_CODES.has(rawSub) ? rawSub : 'COMPONENT';
  const installDate = rec?.completed_date || rec?.scheduled_date || new Date();
  const defaultReason = String(rec?.title || '').trim().slice(0, 200) || null;
  const out = [];
  const seen = new Set();

  const pushNormalized = (item) => {
    if (!item || typeof item !== 'object') return;
    const cleanName = String(item.name || '').trim().slice(0, 150);
    if (!cleanName) return;
    const key = cleanName.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const scRaw = String(item.subsystem_code || defaultSubsystemCode).trim().toUpperCase();
    const subsystem_code = VALID_SUBSYSTEM_CODES.has(scRaw) ? scRaw : defaultSubsystemCode;
    const instRaw = item.installed_at ? new Date(item.installed_at) : new Date(installDate);
    const installed_at = !Number.isNaN(instRaw.getTime()) ? instRaw : new Date();

    const prevSnRaw = item.previous_serial_number ?? item.broken_serial_number;
    const newSnRaw = item.serial_number ?? item.new_serial_number;
    const reasonRaw = item.replacement_reason ?? item.reason;

    out.push({
      name: cleanName,
      subsystem_code,
      part_number: item.part_number ? String(item.part_number).trim().slice(0, 100) : null,
      previous_part_number: item.previous_part_number ? String(item.previous_part_number).trim().slice(0, 100) : null,
      previous_serial_number: prevSnRaw ? String(prevSnRaw).trim().slice(0, 100) : null,
      serial_number: newSnRaw ? String(newSnRaw).trim().slice(0, 100) : null,
      replacement_reason: reasonRaw ? String(reasonRaw).trim().slice(0, 200) : defaultReason,
      notes: item.notes ? String(item.notes).trim().slice(0, 2000) : null,
      installed_at
    });
  };

  if (Array.isArray(explicitComponents) && explicitComponents.length > 0) {
    for (const c of explicitComponents) {
      pushNormalized(c);
    }
    return out;
  }

  const partsUsed = Array.isArray(rec?.parts_used) ? rec.parts_used : [];
  if (partsUsed.length > 0) {
    for (let i = 0; i < partsUsed.length; i++) {
      const p = partsUsed[i];
      if (!p || typeof p !== 'object') continue;
      const preferredName = (i === 0 && rec?.component_name) ? rec.component_name : (p.name || rec?.component_name || p.part_number || p.sku);
      pushNormalized({
        name: preferredName,
        subsystem_code: p.subsystem_code || defaultSubsystemCode,
        part_number: p.part_number || p.sku || (i === 0 ? rec?.part_number : null),
        previous_serial_number: p.broken_serial_number || (i === 0 ? rec?.broken_serial_number : null),
        serial_number: p.new_serial_number || (i === 0 ? rec?.new_serial_number : null),
        replacement_reason: defaultReason,
        installed_at: installDate
      });
    }
    return out;
  }

  const fallbackName = rec?.component_name
    ? String(rec.component_name).trim()
    : ((rec?.part_number || rec?.new_serial_number || rec?.broken_serial_number) ? String(rec?.title || '').trim() : '');

  if (fallbackName) {
    pushNormalized({
      name: fallbackName,
      subsystem_code: defaultSubsystemCode,
      part_number: rec?.part_number || null,
      previous_serial_number: rec?.broken_serial_number || null,
      serial_number: rec?.new_serial_number || null,
      replacement_reason: defaultReason,
      installed_at: installDate
    });
  }

  return out;
}

/**
 * Aggregates replaced components across active non-FFS stations so engineers can answer
 * e.g. "How many Test Places already have the PoE Camera PSU replaced and how many hours has each run?"
 */
function aggregateFleetReplacedComponents(stations = [], subsystems = [], shiftEntriesBySim = new Map(), now = new Date()) {
  const scopedStations = (stations || []).filter(s => (s?.station_kind || 'TEST_PLACE') !== 'FFS_BAY');
  const stationById = new Map(scopedStations.map(s => [Number(s.id), s]));

  const subsByComponent = new Map();
  for (const sub of subsystems || []) {
    if (!sub || sub.is_replaced === false) continue;
    const simId = Number(sub.simulator_id);
    const station = stationById.get(simId);
    if (!station) continue;
    const cleanName = String(sub.name || '').trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();

    if (!subsByComponent.has(key)) {
      subsByComponent.set(key, {
        component_name: cleanName,
        subsystem_code: sub.subsystem_code || 'COMPONENT',
        entriesBySim: new Map(),
        total_replacements: 0,
        latest_installed_at: null
      });
    }

    const bucket = subsByComponent.get(key);
    const repCount = Math.max(1, Number(sub.replacement_count) || 1);
    bucket.total_replacements += repCount;

    const instDate = sub.installed_at || sub.created_at || null;
    if (instDate) {
      const iso = new Date(instDate).toISOString();
      if (!bucket.latest_installed_at || iso > bucket.latest_installed_at) {
        bucket.latest_installed_at = iso;
      }
    }

    const simEntries = shiftEntriesBySim instanceof Map
      ? (shiftEntriesBySim.get(simId) || [])
      : (shiftEntriesBySim?.[simId] || []);

    const hours = computeStationHoursSummary(station, simEntries, {
      fromDate: instDate,
      now
    });

    bucket.entriesBySim.set(simId, {
      simulator_id: simId,
      code: station.code,
      name: station.name,
      bay_code: station.bay_code,
      station_kind: station.station_kind || 'TEST_PLACE',
      installed_at: instDate ? new Date(instDate).toISOString() : null,
      days_since_install: hours.days_since_start,
      power_on_hours: hours.effective_power_on_hours,
      testing_hours: hours.testing_hours,
      replacement_count: repCount,
      part_number: sub.part_number || null,
      serial_number: sub.serial_number || null,
      previous_serial_number: sub.previous_serial_number || null,
      status: sub.status || 'NOMINAL',
      last_maintenance_id: sub.last_maintenance_id || null
    });
  }

  const totalStationsInScope = scopedStations.length;
  const items = [];

  for (const bucket of subsByComponent.values()) {
    const stationsReplaced = [...bucket.entriesBySim.values()].sort((a, b) =>
      String(a.bay_code || a.code).localeCompare(String(b.bay_code || b.code))
    );
    const replacedIds = new Set(stationsReplaced.map(x => x.simulator_id));
    const stationsOriginal = scopedStations
      .filter(s => !replacedIds.has(Number(s.id)))
      .map(s => ({
        simulator_id: Number(s.id),
        code: s.code,
        name: s.name,
        bay_code: s.bay_code,
        station_kind: s.station_kind || 'TEST_PLACE'
      }));

    const kindSet = new Set(stationsReplaced.map(s => s.station_kind));

    items.push({
      component_name: bucket.component_name,
      subsystem_code: bucket.subsystem_code,
      total_replacements: bucket.total_replacements,
      stations_replaced_count: stationsReplaced.length,
      total_stations_in_scope: totalStationsInScope,
      scope_kinds: [...kindSet],
      latest_installed_at: bucket.latest_installed_at,
      stations_replaced: stationsReplaced,
      stations_original: stationsOriginal
    });
  }

  items.sort((a, b) => {
    if (b.stations_replaced_count !== a.stations_replaced_count) {
      return b.stations_replaced_count - a.stations_replaced_count;
    }
    return a.component_name.localeCompare(b.component_name);
  });

  const known_component_names = items.map(i => i.component_name);

  return {
    total_stations: totalStationsInScope,
    total_component_types: items.length,
    total_replacements: items.reduce((acc, i) => acc + i.total_replacements, 0),
    items,
    known_component_names
  };
}

/**
 * Returns the nominal scheduled hours for one shift preset on a Test Device,
 * falling back to schedule_config.default_slot_hours or fallbackHours.
 */
function computeShiftPresetHours(sim, shiftIndex = 0, fallbackHours = 6) {
  const presets = Array.isArray(sim?.schedule_config?.shift_presets)
    ? sim.schedule_config.shift_presets
    : [];
  const preset = presets[shiftIndex];
  if (preset && preset.start && preset.end) {
    const mins = computeTestingDurationMinutes(preset.start, preset.end, {
      usageStatus: 'IN_USE',
      allowMidnight: true
    });
    if (mins > 0) return Math.round((mins / 60) * 10) / 10;
  }
  const slotHours = Number(sim?.schedule_config?.default_slot_hours);
  if (Number.isFinite(slotHours) && slotHours > 0) {
    return Math.round(slotHours * 10) / 10;
  }
  return Math.round((Number(fallbackHours) || 6) * 10) / 10;
}

/**
 * Returns total daily scheduled testing hours for a station from its shift presets,
 * operating_start..operating_end window, or daily_available_hours / shiftCount*6 fallback.
 */
function computeScheduledHoursForStationDay(sim, shiftCount = 2) {
  const presets = Array.isArray(sim?.schedule_config?.shift_presets)
    ? sim.schedule_config.shift_presets
    : [];
  if (presets.length > 0) {
    let totalMin = 0;
    for (const p of presets) {
      if (p && p.start && p.end) {
        totalMin += computeTestingDurationMinutes(p.start, p.end, {
          usageStatus: 'IN_USE',
          allowMidnight: true
        });
      }
    }
    if (totalMin > 0) return Math.round((totalMin / 60) * 10) / 10;
  }

  const opStart = sim?.schedule_config?.operating_start;
  const opEnd = sim?.schedule_config?.operating_end;
  if (opStart && opEnd) {
    const mins = computeTestingDurationMinutes(opStart, opEnd, {
      usageStatus: 'IN_USE',
      allowMidnight: true
    });
    if (mins > 0) return Math.round((mins / 60) * 10) / 10;
  }

  const dailyAvail = Number(sim?.daily_available_hours);
  if (Number.isFinite(dailyAvail) && dailyAvail > 0) {
    return Math.round(dailyAvail * 10) / 10;
  }
  const count = Math.max(1, Number(shiftCount) || 2);
  return Math.round(count * 6 * 10) / 10;
}

/**
 * Status and testing hours of one Test Device on one log date, shared by the dashboard,
 * the Test Shift Schedule and Analytics so that they always show the same figures.
 *
 * - Hours belong to the date of the shift, also when it ends after midnight.
 * - A device that is unavailable all day has no scheduled hours.
 *
 * Values are not rounded: round after summing.
 */
function summarizeStationDay(sim, entries = [], { shiftCount = 2, outOfService = false } = {}) {
  let actualMinutes = 0;
  let sessions = 0;
  let status = null;
  for (const entry of entries || []) {
    const usage = String(entry?.usage_status || 'READY').toUpperCase();
    actualMinutes += computeActualTestingMinutes(entry);
    if (usage === 'IN_USE') {
      sessions += 1;
      status = 'IN_USE';
    } else if (usage === 'NA' && status !== 'IN_USE') {
      status = 'NA';
    } else if (!status) {
      status = 'READY';
    }
  }
  if (!status) status = outOfService ? 'NA' : 'READY';

  const actualHours = actualMinutes / 60;
  const isDown = status === 'NA' || outOfService;
  const scheduledHours = isDown && actualMinutes === 0
    ? 0
    : Math.max(actualHours, computeScheduledHoursForStationDay(sim, shiftCount));
  return { status, sessions, actualMinutes, actualHours, scheduledHours };
}

const parseScheduleConfig = (raw) => {
  if (!raw || typeof raw === 'object') return raw || null;
  try { return JSON.parse(raw); } catch { return null; }
};

/** Key of one device and one day in the result of summarizeStationDays. */
const stationDayKey = (row) => `${Number(row.simulator_id)}|${toUtcDateIso(row.log_date)}`;

/**
 * summarizeStationDay for every device and day found in rows of shift entries. Each row
 * carries the columns of its device (daily_available_hours, schedule_config, device_status)
 * and of its shift (log_date, station_kind, shift_number).
 */
function summarizeStationDays(rows = [], todayKey = null) {
  const days = new Map();
  const shiftsByKindDay = new Map();
  for (const row of rows || []) {
    const kind = row.station_kind || 'TEST_PLACE';
    if (kind === 'FFS_BAY') continue;
    const date = toUtcDateIso(row.log_date);
    const key = stationDayKey(row);
    const kindDay = `${kind}|${date}`;
    if (!days.has(key)) days.set(key, { row, date, kind, kindDay, entries: [] });
    days.get(key).entries.push(row);
    if (!shiftsByKindDay.has(kindDay)) shiftsByKindDay.set(kindDay, new Set());
    shiftsByKindDay.get(kindDay).add(Number(row.shift_number) || 1);
  }

  const summaries = new Map();
  for (const [key, { row, date, kind, kindDay, entries }] of days) {
    const sim = {
      daily_available_hours: row.daily_available_hours,
      schedule_config: parseScheduleConfig(row.schedule_config)
    };
    const summary = summarizeStationDay(sim, entries, {
      shiftCount: shiftsByKindDay.get(kindDay).size,
      // The live device status says nothing about past days
      outOfService: row.device_status === 'AOG' && date === todayKey
    });
    summaries.set(key, { ...summary, simulatorId: Number(row.simulator_id), date, kind, entryCount: entries.length });
  }
  return summaries;
}

module.exports = {
  VALID_SIM_CATEGORIES,
  VALID_SIM_STATUSES,
  VALID_STATION_KINDS,
  VALID_SCHEDULING_MODES,
  VALID_SHIFT_USAGE_STATUSES,
  VALID_SUBSYSTEM_CODES,
  VALID_SUBSYSTEM_STATUSES,
  VALID_QTG_CATEGORIES,
  VALID_QTG_QUARTERS,
  VALID_QTG_MODES,
  VALID_QTG_STATUSES,
  DEFAULT_SUBSYSTEM_TEMPLATES,
  defaultSchedulingModeForKind,
  formatPowerScheduleLabel,
  sanitizeScheduleConfig,
  sanitizeSimulatorPayload,
  sanitizeSubsystemPayload,
  sanitizeQtgPayload,
  computeCertificateStatus,
  computeSimulatorTelemetry,
  computeStationHoursSummary,
  extractReplacedComponentsFromMaintenance,
  aggregateFleetReplacedComponents,
  detectSortieBayConflict,
  normalizeHhMm,
  computeTestingDurationMinutes,
  computeShiftPresetHours,
  computeScheduledHoursForStationDay,
  computeActualTestingMinutes,
  summarizeStationDay,
  stationDayKey,
  summarizeStationDays,
  deriveEntryUsageStatus,
  buildTimelineShiftBlocks,
  buildTimelineMaintenanceBlocks
};
