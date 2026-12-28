'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  VALID_STATION_KINDS,
  defaultSchedulingModeForKind,
  sanitizeSimulatorPayload,
  sanitizeSubsystemPayload,
  sanitizeQtgPayload,
  computeCertificateStatus,
  computeSimulatorTelemetry,
  detectSortieBayConflict,
  normalizeHhMm,
  computeTestingDurationMinutes,
  deriveEntryUsageStatus,
  buildTimelineShiftBlocks,
  buildTimelineMaintenanceBlocks
} = require('../../services/simulator-helpers.service');

test('sanitizeSimulatorPayload validates required fields and normalizes codes without mutating input', () => {
  const input = {
    code: ' ffs-a320-09 ',
    name: 'A320neo Bay 09',
    bay_code: 'bay-09',
    aircraft_type: 'Airbus A320neo',
    platform_category: 'commercial_fixed_wing',
    daily_available_hours: 18.5
  };
  const snapshot = { ...input };
  const res = sanitizeSimulatorPayload(input, { isCreate: true });

  assert.deepEqual(input, snapshot);
  assert.equal(res.error, undefined);
  assert.equal(res.data.code, 'FFS-A320-09');
  assert.equal(res.data.bay_code, 'BAY-09');
  assert.equal(res.data.platform_category, 'COMMERCIAL_FIXED_WING');
  assert.equal(res.data.daily_available_hours, 18.5);
});

test('sanitizeSimulatorPayload rejects missing required fields and invalid enums', () => {
  assert.ok(sanitizeSimulatorPayload({}, { isCreate: true }).error);
  assert.ok(sanitizeSimulatorPayload({ code: 'SIM1', name: 'Sim', bay_code: 'B1', aircraft_type: 'A320', status: 'BAD' }, { isCreate: true }).error);
  assert.ok(sanitizeSimulatorPayload({ daily_available_hours: 30 }, { isCreate: false }).error);
});

test('sanitizeSubsystemPayload and sanitizeQtgPayload enforce domain enums cleanly', () => {
  const subOk = sanitizeSubsystemPayload({ subsystem_code: 'visual', name: 'Laser Dome', operating_hours: 120.4 }, { isCreate: true });
  assert.equal(subOk.error, undefined);
  assert.equal(subOk.data.subsystem_code, 'VISUAL');
  assert.ok(sanitizeSubsystemPayload({ subsystem_code: 'UNKNOWN', name: 'X' }, { isCreate: true }).error);

  const qtgOk = sanitizeQtgPayload({ test_code: 'qtg-1.a', title: 'Takeoff Trim', quarter: 'q2', year: 2026, status: 'passed' }, { isCreate: true });
  assert.equal(qtgOk.error, undefined);
  assert.equal(qtgOk.data.test_code, 'QTG-1.A');
  assert.equal(qtgOk.data.quarter, 'Q2');
  assert.equal(qtgOk.data.status, 'PASSED');
  assert.ok(qtgOk.data.executed_at instanceof Date);
});

test('computeCertificateStatus identifies VALID, EXPIRING_SOON, EXPIRED and UNSET', () => {
  const now = new Date('2026-06-01T12:00:00Z');
  assert.equal(computeCertificateStatus(null, now).status, 'UNSET');
  assert.equal(computeCertificateStatus('2026-05-20', now).status, 'EXPIRED');
  assert.equal(computeCertificateStatus('2026-06-25', now).status, 'EXPIRING_SOON');
  assert.equal(computeCertificateStatus('2026-12-31', now).status, 'VALID');
});

test('computeSimulatorTelemetry computes dispatch reliability, utilization, QTG %, and active/next sortie', () => {
  const now = new Date('2026-11-24T10:00:00Z');
  const sim = { id: 1, code: 'FFS-A320-01', daily_available_hours: 20, certificate_expiry: '2026-12-10' };

  const telemetry = computeSimulatorTelemetry(sim, {
    sorties: [
      { id: 1, sortie_code: 'S1', title: 'Slot 1', status: 'COMPLETED', start_date: '2026-11-24T04:00:00Z', end_date: '2026-11-24T08:00:00Z', scheduled_hours: 4, lost_training_minutes: 0 },
      { id: 2, sortie_code: 'S2', title: 'Slot 2', status: 'IN_PROGRESS', start_date: '2026-11-24T09:00:00Z', end_date: '2026-11-24T13:00:00Z', scheduled_hours: 4, lost_training_minutes: 30 },
      { id: 3, sortie_code: 'S3', title: 'Slot 3', status: 'PLANNED', start_date: '2026-11-24T14:00:00Z', end_date: '2026-11-24T16:00:00Z', scheduled_hours: 2, lost_training_minutes: 0 }
    ],
    maintenance: [
      { id: 10, status: 'IN_PROGRESS', severity: 'AOG' },
      { id: 11, status: 'DEFERRED', severity: 'MINOR' },
      { id: 12, status: 'COMPLETED', severity: 'DEGRADED' }
    ],
    qtgRecords: [
      { status: 'PASSED' },
      { status: 'TOLERANCE_WARN' },
      { status: 'PENDING' },
      { status: 'FAILED' }
    ],
    subsystems: [
      { status: 'NOMINAL' },
      { status: 'DEGRADED' }
    ],
    now
  });

  // Total scheduled = 10h (600m), lost = 30m -> 570/600 = 95.0%
  assert.equal(telemetry.dispatchReliabilityPct, 95);
  assert.equal(telemetry.todayFlightHours, 10);
  assert.equal(telemetry.bayUtilizationPct, 50);
  assert.equal(telemetry.activeSortie.id, 2);
  assert.equal(telemetry.nextSortie.id, 3);
  assert.equal(telemetry.openSnagsCount, 2);
  assert.equal(telemetry.aogSnagsCount, 1);
  assert.equal(telemetry.degradedSubsystemsCount, 1);
  assert.equal(telemetry.qtgSummary.completionPct, 50);
  assert.equal(telemetry.certificate.status, 'EXPIRING_SOON');
});

test('detectSortieBayConflict flags overlapping slots, AOG bays, MEL limits, and motion faults', () => {
  const simulator = { code: 'FFS-A350-03', bay_code: 'BAY-03', status: 'AOG', platform_category: 'COMMERCIAL_FIXED_WING' };
  const subsystems = [{ subsystem_code: 'MOTION', status: 'FAULT' }];
  const existing = [
    { id: 10, sortie_code: 'SRT-10', title: 'LOFT', status: 'PLANNED', start_date: '2026-11-24T08:00:00Z', end_date: '2026-11-24T12:00:00Z' },
    { id: 11, sortie_code: 'SRT-11', title: 'Cancelled', status: 'CANCELLED', start_date: '2026-11-24T10:00:00Z', end_date: '2026-11-24T14:00:00Z' }
  ];

  const res = detectSortieBayConflict(
    { start_date: '2026-11-24T11:00:00Z', end_date: '2026-11-24T15:00:00Z', motion_required: true },
    existing,
    simulator,
    subsystems
  );

  assert.equal(res.hasOverlap, true);
  assert.equal(res.overlappingSorties.length, 1);
  assert.equal(res.overlappingSorties[0].id, 10);
  assert.ok(res.warnings.some(w => w.includes('AOG')));
  assert.ok(res.warnings.some(w => w.includes('Motion 6-DOF')));

  // Excluding self (id 10) removes overlap
  const editRes = detectSortieBayConflict(
    { start_date: '2026-11-24T08:00:00Z', end_date: '2026-11-24T12:00:00Z', exclude_id: 10, motion_required: false },
    existing,
    simulator,
    subsystems
  );
  assert.equal(editRes.hasOverlap, false);
});

test('normalizeHhMm, computeTestingDurationMinutes & deriveEntryUsageStatus handle daily station sheet inputs', () => {
  assert.equal(normalizeHhMm('6:30'), '06:30');
  assert.equal(normalizeHhMm('0:00'), '00:00');
  assert.equal(normalizeHhMm('17:45'), '17:45');
  assert.equal(normalizeHhMm('25:99', '06:40'), '06:40');

  assert.equal(computeTestingDurationMinutes('00:00', '00:00'), 0);
  assert.equal(computeTestingDurationMinutes('07:00', '12:30'), 330);
  assert.equal(computeTestingDurationMinutes('22:00', '02:00'), 240);

  assert.equal(deriveEntryUsageStatus({ currentStatus: 'READY', startHhMm: '07:00', endHhMm: '12:30' }), 'IN_USE');
  assert.equal(deriveEntryUsageStatus({ currentStatus: 'IN_USE', startHhMm: '00:00', endHhMm: '00:00' }), 'READY');
  assert.equal(deriveEntryUsageStatus({ currentStatus: 'NA', startHhMm: '07:00', endHhMm: '12:30' }), 'NA');
  assert.equal(deriveEntryUsageStatus({ currentStatus: 'IN_USE', requestedStatus: 'NA', startHhMm: '00:00', endHhMm: '00:00' }), 'NA');

  const tp = sanitizeSimulatorPayload({
    code: 'tp-11',
    name: 'TEST PLACE 11',
    bay_code: 'tp-11',
    aircraft_type: 'Multi-Role Sim Test Place',
    station_kind: 'test_place',
    sort_order: 11
  }, { isCreate: true });
  assert.equal(tp.error, undefined);
  assert.equal(tp.data.station_kind, 'TEST_PLACE');
  assert.equal(tp.data.sort_order, 11);
});

test('buildTimelineShiftBlocks projects IN_USE, READY and NA shift entries onto 24h timeline blocks', () => {
  const { blocks, statusBySimulator } = buildTimelineShiftBlocks([
    {
      log: {
        log_date: '2026-11-25',
        station_kind: 'TEST_PLACE',
        system_readiness_time: '06:30',
        post_testing_time: '17:00',
        logout_time: '18:00'
      },
      shifts: [
        {
          id: 1,
          shift_name: 'SHIFT 1',
          pre_flight_test_time: '06:40',
          entries: [
            { id: 101, simulator_id: 10, usage_status: 'IN_USE', sim_testing_start: '07:00', sim_testing_end: '12:30', notes: 'SMT run' },
            { id: 102, simulator_id: 11, usage_status: 'READY', sim_testing_start: '00:00', sim_testing_end: '00:00', notes: null },
            { id: 103, simulator_id: 12, usage_status: 'NA', sim_testing_start: '00:00', sim_testing_end: '00:00', notes: 'PSU fault' }
          ]
        }
      ]
    }
  ]);

  assert.equal(blocks.length, 3);
  assert.equal(statusBySimulator[10], 'IN_USE');
  assert.equal(statusBySimulator[11], 'READY');
  assert.equal(statusBySimulator[12], 'NA');

  const inUse = blocks.find(b => b.simulator_id === 10);
  assert.equal(inUse.block_kind, 'SHIFT_IN_USE');
  assert.equal(inUse.start_time, '07:00');
  assert.equal(inUse.end_time, '12:30');
  assert.equal(inUse.duration_minutes, 330);

  const ready = blocks.find(b => b.simulator_id === 11);
  assert.equal(ready.block_kind, 'SHIFT_READY');
  assert.equal(ready.start_time, '06:30');
  assert.equal(ready.end_time, '17:00');

  const na = blocks.find(b => b.simulator_id === 12);
  assert.equal(na.block_kind, 'SHIFT_NA');
  assert.equal(na.notes, 'PSU fault');
});


test('detectSortieBayConflict flags overlapping maintenance windows and daily NA status', () => {
  const res = detectSortieBayConflict(
    { start_date: '2026-11-25T10:00:00Z', end_date: '2026-11-25T14:00:00Z', motion_required: false },
    [],
    { id: 1, bay_code: 'BAY-01', code: 'FFS-A320', status: 'READY' },
    [],
    [{ id: 77, title: 'Hydraulic Actuator PM', source: 'MAINTENANCE_WO', start_date: '2026-11-25T11:00:00Z', end_date: '2026-11-25T13:00:00Z' }],
    'NA'
  );
  assert.equal(res.hasOverlap, true);
  assert.equal(res.overlappingMaintenance.length, 1);
  assert.ok(res.warnings.some(w => /Maintenance window conflict/i.test(w)));
  assert.ok(res.warnings.some(w => /marked NA/i.test(w)));
});

test('buildTimelineMaintenanceBlocks projects scheduled WOs and matched Planned Maintenance onto 24h timeline', () => {
  const blocks = buildTimelineMaintenanceBlocks(
    '2026-11-25',
    [{ id: 15, simulator_id: 2, title: 'Visual Alignment', scheduled_date: '2026-11-25T09:00:00', downtime_hours: 2.5, status: 'SCHEDULED', severity: 'DEGRADED' }],
    [{ masterId: 9, system: 'BAY-02 A320', subsystem: 'MOTION', task: 'Monthly Lube', status: 'TODO', operationDateStart: '2026-11-25T14:00:00', operationDateEnd: '2026-11-25T15:30:00' }],
    [{ id: 2, bay_code: 'BAY-02', code: 'FFS-A320', name: 'A320 Bay 2' }]
  );
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].source, 'MAINTENANCE_WO');
  assert.equal(blocks[0].simulator_id, 2);
  assert.ok(blocks[0].start_date && blocks[0].end_date);
  assert.equal(blocks[1].source, 'PLANNED_MAINT');
  assert.equal(blocks[1].simulator_id, 2);
});

test('sanitizeSimulatorPayload enforces binary scheduling_mode and normalizes schedule_config', () => {
  const sortiesSim = sanitizeSimulatorPayload({
    code: 'FFS-07',
    name: 'A320 FFS #7',
    bay_code: 'BAY-07',
    aircraft_type: 'Airbus A320',
    station_kind: 'FFS_BAY',
    scheduling_mode: 'shifts',
    schedule_config: {
      operating_start: '6:00',
      operating_end: '22:00',
      default_slot_hours: 3.5,
      turnaround_minutes: 15,
      shift_presets: [{ name: 'morning', start: '7:00', end: '13:00', pre_flight: '6:40' }]
    }
  }, { isCreate: true });
  assert.equal(sortiesSim.error, undefined);
  assert.equal(sortiesSim.data.scheduling_mode, 'SHIFTS');
  assert.equal(sortiesSim.data.schedule_config.operating_start, '06:00');
  assert.equal(sortiesSim.data.schedule_config.shift_presets[0].name, 'MORNING');

  const badMode = sanitizeSimulatorPayload({
    code: 'SIM-BAD',
    name: 'Bad Mode',
    bay_code: 'B-BAD',
    aircraft_type: 'A320',
    scheduling_mode: 'BOTH'
  }, { isCreate: true });
  assert.match(badMode.error, /SORTIES or SHIFTS/i);
});

test('buildTimelineShiftBlocks splits cross-midnight shifts and carries previous-day overnight slices', () => {
  const { blocks } = buildTimelineShiftBlocks(
    [{
      log: { log_date: '2026-11-26', station_kind: 'TEST_PLACE', system_readiness_time: '06:30', post_testing_time: '17:00', logout_time: '18:00' },
      shifts: [{
        id: 2,
        shift_number: 2,
        shift_name: 'NIGHT SHIFT',
        pre_flight_test_time: '21:30',
        entries: [{
          id: 201,
          simulator_id: 10,
          usage_status: 'IN_USE',
          sim_testing_start: '22:00',
          sim_testing_end: '02:00',
          mission_name: 'NVG Night Check',
          instructor_name: 'Capt. Rossi',
          pilot_name: 'FO Bianchi'
        }]
      }]
    }],
    {
      prevDaySheets: [{
        log: { log_date: '2026-11-25', station_kind: 'TEST_PLACE' },
        shifts: [{
          id: 1,
          shift_number: 2,
          shift_name: 'NIGHT SHIFT',
          entries: [{
            id: 199,
            simulator_id: 10,
            usage_status: 'IN_USE',
            sim_testing_start: '22:00',
            sim_testing_end: '01:30',
            mission_name: 'Prev Night',
            instructor_name: 'Capt. Verdi'
          }]
        }]
      }]
    }
  );

  const carry = blocks.find(b => b.continued_from_prev_day);
  const tonight = blocks.find(b => b.continues_next_day);
  assert.ok(carry);
  assert.equal(carry.start_time, '00:00');
  assert.equal(carry.end_time, '01:30');
  assert.equal(carry.instructor_name, 'Capt. Verdi');

  assert.ok(tonight);
  assert.equal(tonight.start_time, '22:00');
  assert.equal(tonight.end_time, '24:00');
  assert.equal(tonight.display_end_time, '02:00');
  assert.equal(tonight.mission_name, 'NVG Night Check');
  assert.equal(tonight.pilot_name, 'FO Bianchi');
});

test('PROC_DEVICE defaults to SHIFTS mode and buildTimelineShiftBlocks preserves test_program and test_leader_name', () => {
  assert.equal(VALID_STATION_KINDS.has('PROC_DEVICE'), true);
  assert.equal(defaultSchedulingModeForKind('PROC_DEVICE'), 'SHIFTS');

  const procPayload = sanitizeSimulatorPayload({
    code: 'pd-01',
    name: 'PROC DEVICE 1',
    bay_code: 'pd-01',
    station_kind: 'PROC_DEVICE',
    aircraft_type: 'Proc. Device'
  }, { isCreate: true });
  assert.equal(procPayload.error, undefined);
  assert.equal(procPayload.data.station_kind, 'PROC_DEVICE');
  assert.equal(procPayload.data.scheduling_mode, 'SHIFTS');

  const { blocks } = buildTimelineShiftBlocks([
    {
      log: { log_date: '2026-12-02', station_kind: 'PROC_DEVICE', system_readiness_time: '06:30', post_testing_time: '17:00', logout_time: '18:00' },
      shifts: [{
        id: 11,
        shift_number: 1,
        shift_name: 'SHIFT 1',
        pre_flight_test_time: '06:40',
        entries: [{
          id: 901,
          simulator_id: 21,
          usage_status: 'IN_USE',
          sim_testing_start: '07:00',
          sim_testing_end: '13:00',
          test_program: 'PMT',
          test_leader_name: 'External Leader A'
        }]
      }]
    }
  ]);

  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].station_kind, 'PROC_DEVICE');
  assert.equal(blocks[0].test_program, 'PMT');
  assert.equal(blocks[0].test_leader_name, 'External Leader A');
});

test('computeStationHoursSummary computes 24/5 power-on, actual testing, and NA offline hours', () => {
  const {
    computeStationHoursSummary,
    extractReplacedComponentsFromMaintenance,
    aggregateFleetReplacedComponents
  } = require('../../services/simulator-helpers.service');

  const station = {
    id: 1,
    code: 'TP-01',
    name: 'Test Place 1',
    station_kind: 'TEST_PLACE',
    status: 'READY',
    schedule_config: {
      commission_date: '2026-12-01', // Tuesday
      power_schedule: '24x5'
    }
  };

  // Range: Tue 2026-12-01 00:00 -> Mon 2026-12-07 12:00 UTC
  // Mon-Fri full days in window: Tue(24) + Wed(24) + Thu(24) + Fri(24) + Mon(12) = 108h
  // Sat(0) + Sun(0) skipped under 24x5!
  const entries = [
    { log_date: '2026-12-02', simulator_id: 1, usage_status: 'IN_USE', sim_testing_start: '08:00', sim_testing_end: '14:30' },
    { log_date: '2026-12-02', simulator_id: 1, usage_status: 'NA' }, // 1/2 shifts NA on Wed -> 12h offline
    { log_date: '2026-12-03', simulator_id: 1, usage_status: 'NA' }  // 1/1 shifts NA on Thu -> 24h offline
  ];

  const summary = computeStationHoursSummary(station, entries, {
    now: new Date('2026-12-07T12:00:00Z')
  });

  assert.equal(summary.power_schedule, '24x5');
  assert.equal(summary.scheduled_power_hours, 108);
  assert.equal(summary.offline_hours, 36);
  assert.equal(summary.effective_power_on_hours, 72);
  assert.equal(summary.testing_hours, 6.5);
  assert.equal(summary.standby_hours, 65.5);

  // Under 24x7, Sat(24) + Sun(24) also count (+48h = 156h scheduled)
  const summary247 = computeStationHoursSummary(
    { ...station, schedule_config: { commission_date: '2026-12-01', power_schedule: '24x7' } },
    entries,
    { now: new Date('2026-12-07T12:00:00Z') }
  );
  assert.equal(summary247.scheduled_power_hours, 156);
  assert.equal(summary247.effective_power_on_hours, 120);

  // Replaced component extraction & fleet aggregation
  const extracted = extractReplacedComponentsFromMaintenance({
    id: 40,
    title: 'Camera PSU swapped to PoE',
    component_name: 'Camera PSU (PoE)',
    subsystem_code: 'POWER_POE',
    part_number: 'POE-PSU-48V',
    broken_serial_number: 'OLD-001',
    new_serial_number: 'NEW-999'
  });
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].name, 'Camera PSU (PoE)');
  assert.equal(extracted[0].serial_number, 'NEW-999');
  assert.equal(extracted[0].previous_serial_number, 'OLD-001');

  const extractedExplicit = extractReplacedComponentsFromMaintenance(
    { id: 41, title: 'Fallback WO title' },
    [
      {
        name: 'PoE Injector Canonical',
        subsystem_code: 'POWER_POE',
        previous_serial_number: 'OLD-CAN',
        serial_number: 'NEW-CAN',
        replacement_reason: 'Upgraded to PoE'
      },
      {
        name: 'PoE Injector Alias',
        subsystem_code: 'POWER_POE',
        broken_serial_number: 'OLD-ALIAS',
        new_serial_number: 'NEW-ALIAS',
        reason: 'PSU shorted'
      }
    ]
  );
  assert.equal(extractedExplicit.length, 2);
  assert.equal(extractedExplicit[0].previous_serial_number, 'OLD-CAN');
  assert.equal(extractedExplicit[0].serial_number, 'NEW-CAN');
  assert.equal(extractedExplicit[0].replacement_reason, 'Upgraded to PoE');
  assert.equal(extractedExplicit[1].previous_serial_number, 'OLD-ALIAS');
  assert.equal(extractedExplicit[1].serial_number, 'NEW-ALIAS');
  assert.equal(extractedExplicit[1].replacement_reason, 'PSU shorted');

  const fleet = aggregateFleetReplacedComponents(
    [
      { id: 1, bay_code: 'TP-01', code: 'TP-01', name: 'Test Place 1', station_kind: 'TEST_PLACE' },
      { id: 2, bay_code: 'TP-02', code: 'TP-02', name: 'Test Place 2', station_kind: 'TEST_PLACE' },
      { id: 3, bay_code: 'BAY-01', code: 'FFS-01', name: 'Legacy FFS', station_kind: 'FFS_BAY' }
    ],
    [
      {
        id: 101,
        simulator_id: 1,
        name: 'Camera PSU (PoE)',
        subsystem_code: 'POWER_POE',
        is_replaced: true,
        replacement_count: 1,
        installed_at: '2026-12-05T10:00:00Z',
        serial_number: 'NEW-999',
        previous_serial_number: 'OLD-001'
      }
    ],
    new Map([[1, entries]]),
    new Date('2026-12-07T12:00:00Z')
  );

  assert.equal(fleet.total_stations, 2); // FFS_BAY excluded
  assert.equal(fleet.total_component_types, 1);
  assert.equal(fleet.items.length, 1);
  assert.equal(fleet.items[0].component_name, 'Camera PSU (PoE)');
  assert.equal(fleet.items[0].stations_replaced_count, 1);
  assert.equal(fleet.items[0].total_stations_in_scope, 2);
  assert.equal(fleet.items[0].stations_original.length, 1);
  assert.equal(fleet.items[0].stations_original[0].code, 'TP-02');
  assert.deepEqual(fleet.known_component_names, ['Camera PSU (PoE)']);
});

test('custom power schedule & exact install-timestamp clipping work accurately', () => {
  const {
    sanitizeScheduleConfig,
    computeStationHoursSummary
  } = require('../../services/simulator-helpers.service');

  const cfgRes = sanitizeScheduleConfig({
    power_schedule: 'custom',
    custom_power_hours_per_day: 12,
    custom_power_days: [1, 3, 5],
    custom_power_label: '12h MWF'
  }, 'SHIFTS');
  assert.equal(cfgRes.error, undefined);
  assert.equal(cfgRes.value.power_schedule, 'custom');
  assert.equal(cfgRes.value.custom_power_hours_per_day, 12);
  assert.deepEqual(cfgRes.value.custom_power_days, [1, 3, 5]);
  assert.equal(cfgRes.value.custom_power_label, '12h MWF');

  assert.ok(sanitizeScheduleConfig({ power_schedule: 'custom', custom_power_days: [] }, 'SHIFTS').error);
  assert.ok(sanitizeScheduleConfig({ power_schedule: 'custom', custom_power_hours_per_day: 30 }, 'SHIFTS').error);

  // Mon 2026-12-07 00:00 -> Fri 2026-12-11 24:00 (or Sat 2026-12-12 00:00Z, 3 active days: Mon/Wed/Fri)
  const customStation = {
    id: 10,
    code: 'TP-10',
    schedule_config: {
      commission_date: '2026-12-07',
      power_schedule: 'custom',
      custom_power_hours_per_day: 12,
      custom_power_days: [1, 3, 5],
      custom_power_label: '12h MWF'
    }
  };
  const customSum = computeStationHoursSummary(customStation, [], {
    now: new Date('2026-12-12T00:00:00Z') // Mon(12) + Wed(12) + Fri(12) = 36h; Sat = 0h
  });
  assert.equal(customSum.power_schedule, 'custom');
  assert.equal(customSum.power_schedule_label, '12h MWF');
  assert.equal(customSum.operating_days_count, 3);
  assert.equal(customSum.scheduled_power_hours, 36);

  // Exact install timestamp clipping under 24x5: 2026-12-02T14:00:00Z -> 2026-12-03T14:00:00Z
  const tpStation = {
    id: 11,
    code: 'TP-11',
    schedule_config: { commission_date: '2026-12-01', power_schedule: '24x5' }
  };
  const shiftEntries = [
    { log_date: '2026-12-02', simulator_id: 11, usage_status: 'IN_USE', sim_testing_start: '08:00', sim_testing_end: '12:00' }, // Pre-install -> 0h
    { log_date: '2026-12-02', simulator_id: 11, usage_status: 'IN_USE', sim_testing_start: '13:00', sim_testing_end: '16:00' }, // Straddles 14:00 -> 2h
    { log_date: '2026-12-03', simulator_id: 11, usage_status: 'IN_USE', sim_testing_start: '09:00', sim_testing_end: '11:00' }  // Full -> 2h
  ];
  const compSum = computeStationHoursSummary(tpStation, shiftEntries, {
    fromDate: '2026-12-02T14:00:00Z',
    now: new Date('2026-12-03T14:00:00Z')
  });
  assert.equal(compSum.effective_power_on_hours, 24);
  assert.equal(compSum.testing_hours, 4);
  assert.equal(compSum.testing_sessions_count, 2);
});

test('computeShiftPresetHours and computeScheduledHoursForStationDay compute nominal testing hours', () => {
  const {
    computeShiftPresetHours,
    computeScheduledHoursForStationDay
  } = require('../../services/simulator-helpers.service');

  const simWithPresets = {
    daily_available_hours: 10,
    schedule_config: {
      shift_presets: [
        { name: 'SHIFT 1', start: '07:00', end: '13:00' },
        { name: 'SHIFT 2', start: '13:30', end: '19:00' }
      ],
      operating_start: '06:30',
      operating_end: '20:00',
      default_slot_hours: 5
    }
  };
  assert.equal(computeShiftPresetHours(simWithPresets, 0), 6);
  assert.equal(computeShiftPresetHours(simWithPresets, 1), 5.5);
  assert.equal(computeShiftPresetHours(simWithPresets, 2), 5);
  assert.equal(computeScheduledHoursForStationDay(simWithPresets, 2), 11.5);

  const simWithOpWindow = {
    daily_available_hours: 10,
    schedule_config: { operating_start: '07:00', operating_end: '15:30', default_slot_hours: 4 }
  };
  assert.equal(computeShiftPresetHours(simWithOpWindow, 0), 4);
  assert.equal(computeScheduledHoursForStationDay(simWithOpWindow, 2), 8.5);

  const simFallback = { daily_available_hours: 9 };
  assert.equal(computeShiftPresetHours(simFallback, 0, 6), 6);
  assert.equal(computeScheduledHoursForStationDay(simFallback, 2), 9);
  assert.equal(computeScheduledHoursForStationDay({}, 2), 12);
});

test('only IN_USE entries count as actual testing hours', () => {
  const { computeActualTestingMinutes } = require('../../services/simulator-helpers.service');
  const entry = (usage_status) => ({ usage_status, sim_testing_start: '07:00', sim_testing_end: '12:30' });
  assert.equal(computeActualTestingMinutes(entry('IN_USE')), 330);
  assert.equal(computeActualTestingMinutes(entry('READY')), 0);
  assert.equal(computeActualTestingMinutes(entry('NA')), 0);
  assert.equal(computeActualTestingMinutes(null), 0);
});

test('summarizeStationDay derives status, actual and scheduled hours for a device and a day', () => {
  const { summarizeStationDay } = require('../../services/simulator-helpers.service');
  const sim = { daily_available_hours: 9 };
  const used = (start, end) => ({ usage_status: 'IN_USE', sim_testing_start: start, sim_testing_end: end });

  const mixed = summarizeStationDay(sim, [{ usage_status: 'NA' }, used('07:00', '09:00'), { usage_status: 'READY' }]);
  assert.deepEqual([mixed.status, mixed.sessions, mixed.actualHours, mixed.scheduledHours], ['IN_USE', 1, 2, 9]);

  const unavailable = summarizeStationDay(sim, [{ usage_status: 'READY' }, { usage_status: 'NA' }]);
  assert.deepEqual([unavailable.status, unavailable.scheduledHours], ['NA', 0]);

  const overtime = summarizeStationDay(sim, [used('07:00', '19:00')]);
  assert.equal(overtime.scheduledHours, 12, 'a device cannot be used for longer than it was scheduled');

  assert.equal(summarizeStationDay(sim, []).status, 'READY');
  assert.deepEqual(summarizeStationDay(sim, [], { outOfService: true }).scheduledHours, 0);
});
