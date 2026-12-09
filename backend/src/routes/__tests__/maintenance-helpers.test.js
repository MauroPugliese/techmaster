const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isRecordOverdue,
  sanitizePartsUsed,
  sanitizeMaintenancePayload,
  sanitizeAssetPayload,
  sanitizeBulkMaintenanceAction,
  buildMaintenanceSortOrder,
  summarizeMaintenanceRows,
  summarizePlannedMonth,
  computePartsStockDelta,
  computeReliabilityMetrics
} = require('../../services/maintenance-helpers.service');

test('isRecordOverdue detects open past-due records and ignores closed or future ones', () => {
  const now = new Date('2026-11-23T12:00:00Z');
  assert.equal(isRecordOverdue({ status: 'SCHEDULED', scheduled_date: '2026-11-20T10:00:00Z' }, now), true);
  assert.equal(isRecordOverdue({ status: 'IN_PROGRESS', scheduled_date: '2026-11-23T11:59:00Z' }, now), true);
  assert.equal(isRecordOverdue({ status: 'DEFERRED', scheduled_date: '2026-11-01T00:00:00Z' }, now), true);
  assert.equal(isRecordOverdue({ status: 'COMPLETED', scheduled_date: '2026-11-01T00:00:00Z' }, now), false);
  assert.equal(isRecordOverdue({ status: 'FAILED', scheduled_date: '2026-11-01T00:00:00Z' }, now), false);
  assert.equal(isRecordOverdue({ status: 'SCHEDULED', scheduled_date: '2026-11-25T10:00:00Z' }, now), false);
});

test('sanitizeMaintenancePayload validates required fields, parts_used, and auto-completes completed_date', () => {
  const valid = sanitizeMaintenancePayload({
    asset_id: '3',
    title: '  UPS Battery Replacement  ',
    description: 'Replace depleted battery bank and run self-test.',
    type: 'corrective',
    status: 'completed',
    priority: 'high',
    scheduled_date: '2026-11-23T09:00:00Z',
    downtime_hours: '1.5',
    cost: '420.256',
    next_scheduled: '2027-05-23T09:00:00Z',
    parts_used: [{ item_id: '7', sku: 'BAT-12V', name: '12V Battery', quantity: '2', unit: 'pcs' }]
  }, { isCreate: true });

  assert.equal(valid.error, undefined);
  assert.equal(valid.data.asset_id, 3);
  assert.equal(valid.data.title, 'UPS Battery Replacement');
  assert.equal(valid.data.type, 'CORRECTIVE');
  assert.equal(valid.data.status, 'COMPLETED');
  assert.equal(valid.data.priority, 'HIGH');
  assert.equal(valid.data.downtime_hours, 1.5);
  assert.equal(valid.data.cost, 420.26);
  assert.ok(valid.data.completed_date instanceof Date);
  assert.deepEqual(valid.data.parts_used, [
    {
      item_id: 7,
      sku: 'BAT-12V',
      part_number: null,
      broken_serial_number: null,
      new_serial_number: null,
      name: '12V Battery',
      quantity: 2,
      unit: 'pcs'
    }
  ]);

  const missingAsset = sanitizeMaintenancePayload({
    title: 'Test',
    description: 'Test',
    scheduled_date: '2026-11-23T09:00:00Z'
  }, { isCreate: true });
  assert.match(missingAsset.error, /asset_id/i);

  const negativeCost = sanitizeMaintenancePayload({ cost: -10 }, { isCreate: false });
  assert.match(negativeCost.error, /Cost/i);

  const badParts = sanitizePartsUsed([{ item_id: 1, quantity: 0 }]);
  assert.match(badParts.error, /positive integer/i);
});

test('sanitizeAssetPayload enforces required fields and normalizes optional attributes', () => {
  const valid = sanitizeAssetPayload({
    name: '  Core Switch A  ',
    category_id: '2',
    status: 'under_maintenance',
    serial_number: ' SN-9981 ',
    manufacturer: 'Cisco',
    model: 'Catalyst 9300',
    location: 'Server Room A',
    warranty_expiry: '2028-06-30T12:00:00Z'
  }, { isCreate: true });

  assert.equal(valid.error, undefined);
  assert.equal(valid.data.name, 'Core Switch A');
  assert.equal(valid.data.category_id, 2);
  assert.equal(valid.data.status, 'UNDER_MAINTENANCE');
  assert.equal(valid.data.serial_number, 'SN-9981');
  assert.equal(valid.data.warranty_expiry, '2028-06-30');

  const badStatus = sanitizeAssetPayload({ status: 'BROKEN' }, { isCreate: false });
  assert.match(badStatus.error, /Invalid asset status/i);
});

test('sanitizeBulkMaintenanceAction validates IDs and action values', () => {
  const statusRes = sanitizeBulkMaintenanceAction({ ids: [1, 2, 2], action: 'status', value: 'completed' });
  assert.deepEqual(statusRes.data, { ids: [1, 2], action: 'status', value: 'COMPLETED' });

  const badPriority = sanitizeBulkMaintenanceAction({ ids: [1], action: 'priority', value: 'SUPER' });
  assert.match(badPriority.error, /Invalid target priority/i);

  const delRes = sanitizeBulkMaintenanceAction({ ids: [4, 5], action: 'delete' });
  assert.deepEqual(delRes.data, { ids: [4, 5], action: 'delete', value: null });
});

test('buildMaintenanceSortOrder uses allowlist and falls back safely', () => {
  const Asset = { name: 'Asset' };
  const User = { name: 'User' };

  assert.deepEqual(
    buildMaintenanceSortOrder('cost', 'desc', { Asset, User }),
    [['cost', 'DESC'], ['id', 'ASC']]
  );
  assert.deepEqual(
    buildMaintenanceSortOrder('asset', 'asc', { Asset, User }),
    [[{ model: Asset, as: 'asset' }, 'name', 'ASC'], ['scheduled_date', 'ASC']]
  );
  assert.deepEqual(
    buildMaintenanceSortOrder('unknown_field', 'asc', { Asset, User }),
    [['scheduled_date', 'ASC'], ['id', 'DESC']]
  );
});

test('summarizeMaintenanceRows aggregates statuses, overdue count, cost, and downtime', () => {
  const now = new Date('2026-11-23T12:00:00Z');
  const summary = summarizeMaintenanceRows([
    { status: 'SCHEDULED', scheduled_date: '2026-11-20T10:00:00Z', cost: 100, downtime_hours: 1.5 },
    { status: 'IN_PROGRESS', scheduled_date: '2026-11-25T10:00:00Z', cost: '50.55', downtime_hours: 2 },
    { status: 'COMPLETED', scheduled_date: '2026-11-18T10:00:00Z', cost: 25, downtime_hours: 0.5 },
    { status: 'FAILED', scheduled_date: '2026-11-19T10:00:00Z', cost: null, downtime_hours: null },
    { status: 'DEFERRED', scheduled_date: '2026-11-30T10:00:00Z', cost: 0, downtime_hours: 0 }
  ], now);

  assert.deepEqual(summary, {
    total: 5,
    scheduled_count: 1,
    in_progress_count: 1,
    completed_count: 1,
    failed_count: 1,
    deferred_count: 1,
    overdue_count: 1,
    total_cost: 175.55,
    total_downtime_hours: 4
  });
});

test('summarizePlannedMonth computes active series, today count, and month completion pct', () => {
  const summary = summarizePlannedMonth({
    masters: [
      { id: 1, status: 'TODO', optional: false },
      { id: 2, status: 'DONE', optional: true },
      { id: 3, status: 'TODO', optional: false }
    ],
    expandedOccurrences: [
      { occurrenceDate: '2026-11-23', status: 'TODO' },
      { occurrenceDate: '2026-11-23', status: 'DONE' },
      { occurrenceDate: '2026-11-24', status: 'DONE' },
      { occurrenceDate: '2026-11-25', status: 'TODO' }
    ],
    todayStr: '2026-11-23'
  });

  assert.deepEqual(summary, {
    total_series: 3,
    active_series: 2,
    optional_series: 1,
    due_today_count: 2,
    due_today_todo: 1,
    month_total_occurrences: 4,
    month_done_occurrences: 2,
    month_completion_pct: 50
  });
});

test('computePartsStockDelta prevents double-deduction and computes exact OUT/RETURN deltas', () => {
  // Initial deduction
  const d1 = computePartsStockDelta([], [
    { item_id: 10, quantity: 2 },
    { item_id: 20, quantity: 5 },
    { item_id: null, name: 'External bolt', quantity: 4 }
  ]);
  assert.deepEqual(d1.toDeduct, [{ item_id: 10, quantity: 2 }, { item_id: 20, quantity: 5 }]);
  assert.deepEqual(d1.toReturn, []);
  assert.deepEqual(d1.nextSnapshot, [{ item_id: 10, quantity: 2 }, { item_id: 20, quantity: 5 }]);

  // Re-saving unchanged parts must produce ZERO deductions and ZERO returns
  const d2 = computePartsStockDelta(d1.nextSnapshot, [
    { item_id: 10, quantity: 2 },
    { item_id: 20, quantity: 5 }
  ]);
  assert.deepEqual(d2.toDeduct, []);
  assert.deepEqual(d2.toReturn, []);

  // Increasing item 10 from 2->4, reducing item 20 from 5->3, adding item 30 qty 1
  const d3 = computePartsStockDelta(d1.nextSnapshot, [
    { item_id: 10, quantity: 4 },
    { item_id: 20, quantity: 3 },
    { item_id: 30, quantity: 1 }
  ]);
  assert.deepEqual(d3.toDeduct, [{ item_id: 10, quantity: 2 }, { item_id: 30, quantity: 1 }]);
  assert.deepEqual(d3.toReturn, [{ item_id: 20, quantity: 2 }]);
  assert.deepEqual(d3.nextSnapshot, [
    { item_id: 10, quantity: 4 },
    { item_id: 20, quantity: 3 },
    { item_id: 30, quantity: 1 }
  ]);

  // Removing all parts returns entire snapshot
  const d4 = computePartsStockDelta(d3.nextSnapshot, []);
  assert.deepEqual(d4.toDeduct, []);
  assert.deepEqual(d4.toReturn, [
    { item_id: 10, quantity: 4 },
    { item_id: 20, quantity: 3 },
    { item_id: 30, quantity: 1 }
  ]);
  assert.deepEqual(d4.nextSnapshot, []);
});

test('sanitizeMaintenancePayload accepts MEL fields, parts/labor costs, and wiki_article_id', () => {
  const res = sanitizeMaintenancePayload({
    simulator_id: 4,
    title: 'Visual IG-2 Projector Dimming',
    description: 'Deferred under MEL Cat C pending spare lamp delivery.',
    scheduled_date: '2026-11-25T10:00:00Z',
    parts_cost: '1250.5',
    labor_cost: '300',
    mel_category: 'cat_c',
    mel_expiry_date: '2026-12-05',
    wiki_article_id: '12'
  }, { isCreate: true });

  assert.equal(res.error, undefined);
  assert.equal(res.data.parts_cost, 1250.5);
  assert.equal(res.data.labor_cost, 300);
  assert.equal(res.data.mel_category, 'CAT_C');
  assert.equal(res.data.mel_expiry_date, '2026-12-05');
  assert.equal(res.data.wiki_article_id, 12);

  const badMel = sanitizeMaintenancePayload({ mel_category: 'CAT_Z' }, { isCreate: false });
  assert.match(badMel.error, /Invalid MEL category/i);
});

test('computeReliabilityMetrics computes MTTR, MTBF, top faulty subsystems, and MEL expiry counts', () => {
  const now = new Date('2026-11-25T12:00:00Z');
  const metrics = computeReliabilityMetrics([
    { type: 'CORRECTIVE', is_snag: true, status: 'COMPLETED', severity: 'AOG', subsystem_code: 'MOTION', downtime_hours: 4, lost_training_hours: 3 },
    { type: 'CORRECTIVE', is_snag: true, status: 'DEFERRED', severity: 'DEGRADED', subsystem_code: 'VISUAL', downtime_hours: 2, lost_training_hours: 1, mel_category: 'CAT_B', mel_expiry_date: '2026-11-28' },
    { type: 'PREVENTIVE', is_snag: false, status: 'COMPLETED', severity: 'MINOR', subsystem_code: 'MOTION', downtime_hours: 1 },
    { type: 'CORRECTIVE', is_snag: true, status: 'IN_PROGRESS', severity: 'MINOR', subsystem_code: 'VISUAL', downtime_hours: 0, mel_category: 'CAT_C', mel_expiry_date: '2026-12-20' }
  ], 300, now);

  assert.equal(metrics.correctiveCount, 3);
  assert.equal(metrics.preventiveCount, 1);
  assert.equal(metrics.aogCount, 1);
  assert.equal(metrics.mttrHours, 3); // (4 + 2) / 2
  assert.equal(metrics.mtbfHours, 100); // 300 / 3
  assert.equal(metrics.activeMelCount, 2);
  assert.equal(metrics.melExpiringSoonCount, 1);
  assert.equal(metrics.topSubsystems[0].code, 'MOTION'); // 2 records, 5h downtime vs VISUAL 2 records, 2h downtime
});

test('sanitizeMaintenancePayload normalizes part_number, broken_serial_number, and new_serial_number on parts_used and mirrors top-level fields', () => {
  const res = sanitizeMaintenancePayload({
    simulator_id: 2,
    title: 'Replace Visual IG Card',
    description: 'Swapped failed IG GPU module with serviceable spare.',
    scheduled_date: '2026-11-26T10:00:00Z',
    parts_used: [{
      item_id: 15,
      sku: 'IG-GPU-4090',
      part_number: '  PN-IG-9920  ',
      broken_serial_number: ' SN-OLD-104 ',
      new_serial_number: ' SN-NEW-889 ',
      name: 'Image Generator GPU Card',
      quantity: 1,
      unit: 'ea'
    }]
  }, { isCreate: true });

  assert.equal(res.error, undefined);
  assert.equal(res.data.part_number, 'PN-IG-9920');
  assert.equal(res.data.broken_serial_number, 'SN-OLD-104');
  assert.equal(res.data.new_serial_number, 'SN-NEW-889');
  assert.equal(res.data.parts_used[0].part_number, 'PN-IG-9920');
  assert.equal(res.data.parts_used[0].broken_serial_number, 'SN-OLD-104');
  assert.equal(res.data.parts_used[0].new_serial_number, 'SN-NEW-889');

  // Explicit top-level values take precedence over parts_used[0]
  const explicit = sanitizeMaintenancePayload({
    simulator_id: 2,
    title: 'Manual Serial Entry',
    description: 'Logged without warehouse stock pick.',
    scheduled_date: '2026-11-26T10:00:00Z',
    part_number: '  PN-CUSTOM-1 ',
    broken_serial_number: ' BROKEN-01 ',
    new_serial_number: ' NEW-02 '
  }, { isCreate: true });

  assert.equal(explicit.error, undefined);
  assert.equal(explicit.data.part_number, 'PN-CUSTOM-1');
  assert.equal(explicit.data.broken_serial_number, 'BROKEN-01');
  assert.equal(explicit.data.new_serial_number, 'NEW-02');
  assert.equal(explicit.data.currency, 'EUR');

  const eurLowerRes = sanitizeMaintenancePayload({
    simulator_id: 2,
    title: 'EUR Spare',
    description: 'Ordered from EU OEM.',
    scheduled_date: '2026-11-26T10:00:00Z',
    currency: 'eur'
  }, { isCreate: true });
  assert.equal(eurLowerRes.error, undefined);
  assert.equal(eurLowerRes.data.currency, 'EUR');

  const usdCurr = sanitizeMaintenancePayload({ currency: 'USD' }, { isCreate: false });
  assert.match(usdCurr.error, /Currency must be EUR/i);

  const badCurr = sanitizeMaintenancePayload({ currency: 'GBP' }, { isCreate: false });
  assert.match(badCurr.error, /Currency must be EUR/i);
});

test('all backend migrations expose valid positional up(queryInterface, Sequelize) handlers', async () => {
  const { Sequelize } = require('sequelize');
  const { MIGRATIONS } = require('../../config/migrate');

  assert.ok(Array.isArray(MIGRATIONS) && MIGRATIONS.length > 0);
  for (const m of MIGRATIONS) {
    assert.ok(m.name && typeof m.name === 'string');
    assert.ok(m.description && typeof m.description === 'string', `${m.name} missing description`);
    assert.equal(typeof m.up, 'function', `${m.name} missing up()`);
  }

  const m014 = MIGRATIONS.find(m => m.name === '014_cost_currency');
  assert.ok(m014);
  const added = [];
  const mockQi = {
    async describeTable() { return {}; },
    async addColumn(table, col, def) { added.push({ table, col, def }); }
  };
  await m014.up(mockQi, Sequelize);
  assert.deepEqual(
    added.map(x => `${x.table}.${x.col}`),
    ['maintenance_records.currency', 'inventory_items.currency']
  );
});
