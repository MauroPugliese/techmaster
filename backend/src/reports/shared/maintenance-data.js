// =============================================================================
// reports/shared/maintenance-data.js — Work orders of a period
// =============================================================================

const { Op } = require('sequelize');
const { MaintenanceRecord, Simulator, Asset, User } = require('../../models');
const { isRecordOverdue } = require('../../services/maintenance-helpers.service');
const { instants } = require('../period');
const { fmtDate, label, num, personName, ymd } = require('../format');

const OPEN = ['SCHEDULED', 'IN_PROGRESS', 'DEFERRED'];
const PRIORITY_ORDER = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

const INCLUDE = [
  { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code', 'name', 'station_kind'], required: false },
  { model: Asset, as: 'asset', attributes: ['id', 'name', 'serial_number'], required: false },
  { model: User, as: 'technician', attributes: ['id', 'first_name', 'last_name'], required: false }
];

const isOpen = (record) => OPEN.includes(record.status);

/**
 * Work orders of a period: planned in it, closed in it, or still open from before it.
 * Leaving out the last group would hide exactly the work that is late.
 */
const periodWhere = (period) => {
  const { from, to } = instants(period);
  if (!from && !to) return {};
  const inPeriod = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  return {
    [Op.or]: [
      { scheduled_date: inPeriod },
      { completed_date: inPeriod },
      ...(from ? [{ status: { [Op.in]: OPEN }, scheduled_date: { [Op.lt]: from } }] : [])
    ]
  };
};

const loadRecords = (where = {}, options = {}) => MaintenanceRecord.findAll({
  where, include: INCLUDE, order: [['scheduled_date', 'DESC'], ['id', 'DESC']], limit: 5000, ...options
});

const targetName = (record) => {
  if (record.simulator) return record.simulator.bay_code || record.simulator.name;
  return record.asset ? record.asset.name : '';
};

/** Flat row of a work order, used by the tables and by Excel. */
const recordRow = (record, now = new Date()) => {
  const overdue = isRecordOverdue(record, now);
  return {
    id: record.id,
    code: `WO-${record.id}`,
    target: targetName(record),
    target_name: record.simulator?.name || record.asset?.serial_number || '',
    title: record.title,
    type: label('workType', record.type),
    status: overdue ? 'Overdue' : label('workStatus', record.status),
    raw_status: label('workStatus', record.status),
    priority: label('priority', record.priority),
    severity: label('severity', record.severity),
    component: label('component', record.subsystem_code) || record.component_name || '',
    technician: personName(record.technician),
    planned: record.scheduled_date,
    completed: record.completed_date,
    downtime: num(record.downtime_hours) || 0,
    parts_cost: num(record.parts_cost) || 0,
    labor_cost: num(record.labor_cost) || 0,
    cost: num(record.cost) || 0,
    description: record.description,
    findings: record.findings || '',
    overdue,
    open: isOpen(record)
  };
};

const REGISTER_COLUMNS = [
  { key: 'planned', label: 'Planned', type: 'date' },
  { key: 'target', label: 'Device' },
  { key: 'title', label: 'Work order' },
  { key: 'type', label: 'Type' },
  { key: 'priority', label: 'Priority' },
  { key: 'status', label: 'Status' },
  { key: 'downtime', label: 'Downtime (h)', type: 'hours' }
];

const SHEET_COLUMNS = [
  { key: 'code', label: 'Work order' },
  { key: 'title', label: 'Title' },
  { key: 'target', label: 'Device or asset' },
  { key: 'target_name', label: 'Device name' },
  { key: 'type', label: 'Type' },
  { key: 'raw_status', label: 'Status' },
  { key: 'overdue', label: 'Overdue', type: 'boolean' },
  { key: 'priority', label: 'Priority' },
  { key: 'severity', label: 'Effect on the device' },
  { key: 'component', label: 'Component' },
  { key: 'technician', label: 'Technician' },
  { key: 'planned', label: 'Planned', type: 'datetime' },
  { key: 'completed', label: 'Completed', type: 'datetime' },
  { key: 'downtime', label: 'Downtime (h)', type: 'hours' },
  { key: 'parts_cost', label: 'Parts cost (EUR)', type: 'money' },
  { key: 'labor_cost', label: 'Labour cost (EUR)', type: 'money' },
  { key: 'cost', label: 'Total cost (EUR)', type: 'money' },
  { key: 'description', label: 'Description' },
  { key: 'findings', label: 'Findings' }
];

const byUrgency = (a, b) => (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9)
  || String(ymd(a.scheduled_date) || '9').localeCompare(String(ymd(b.scheduled_date) || '9'));

/** A work order in the boxed layout of the template. */
const recordCard = (record, now = new Date()) => {
  const row = recordRow(record, now);
  return {
    title: row.target && !record.title.includes(row.target) ? `${row.target} – ${record.title}` : record.title,
    tag: `Priority: ${row.priority}`,
    rows: [
      [
        { label: 'Description', value: record.description },
        { label: 'Component', value: row.component }
      ],
      [{ label: 'Findings and next step', value: row.findings || 'Nothing written yet.' }],
      [
        { parts: [{ label: 'Status', value: row.overdue ? `${row.raw_status}, overdue` : row.raw_status }, { label: 'Effect', value: row.severity }] },
        { parts: [{ label: 'Planned date', value: fmtDate(record.scheduled_date) }, { label: 'Technician', value: row.technician || 'Not assigned' }] }
      ]
    ]
  };
};

module.exports = { OPEN, INCLUDE, isOpen, periodWhere, loadRecords, targetName, recordRow, recordCard, byUrgency, REGISTER_COLUMNS, SHEET_COLUMNS };
