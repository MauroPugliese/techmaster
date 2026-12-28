// =============================================================================
// reports/shared/roster-data.js — Shifts of the technicians
// =============================================================================

const { Op } = require('sequelize');
const { Shift, ShiftType, User } = require('../../models');
const { resolveEffectiveTiming } = require('../../services/shift-schedule.service');
const { label, num, personName, round1, ymd } = require('../format');

const LEAVE = { SICK: 'Sick leave', VACATION: 'Vacation', HOLIDAY: 'Public holiday', PERSONAL: 'Personal leave', OTHER: 'Leave' };

/** On call means reachable, not at work: its 24 hours are not working hours. */
const isOnCall = (type) => type?.code === 'ONC';

const dates = (period) => {
  const range = { ...(period.fromYmd ? { [Op.gte]: period.fromYmd } : {}), ...(period.toYmd ? { [Op.lte]: period.toYmd } : {}) };
  return period.fromYmd || period.toYmd ? { date: range } : {};
};

const time = (value) => String(value || '').slice(0, 5);

const shiftRow = (shift) => {
  const timing = resolveEffectiveTiming(shift, shift.shiftType);
  const onCall = !timing.isLeave && isOnCall(shift.shiftType);
  const absent = shift.status === 'ABSENT';
  const kind = timing.isLeave ? 'leave' : absent ? 'absent' : onCall ? 'oncall' : 'work';
  return {
    id: Number(shift.id), date: ymd(shift.date), person_id: Number(shift.user_id), person: personName(shift.employee, 'Unknown user'), department: shift.employee?.department || '',
    kind, code: timing.isLeave ? 'Leave' : absent ? 'Absent' : shift.shiftType?.code || '', shift: timing.isLeave ? LEAVE[timing.leave_type] : shift.shiftType?.name || '',
    time: timing.isLeave ? '' : `${time(timing.effective_start_time)} – ${time(timing.effective_end_time)}`, custom: timing.isCustom,
    hours: kind === 'work' ? timing.effective_hours : 0, overtime: num(shift.overtime_hours) || 0, status: label('rosterStatus', shift.status), statusCode: shift.status,
    check_in: shift.check_in, check_out: shift.check_out, supervisor: personName(shift.supervisor), notes: [shift.adjustment_reason, shift.notes].filter(Boolean).join('. ')
  };
};

const loadRoster = async (period, { where = {}, department = null } = {}) => {
  const shifts = await Shift.findAll({
    where: { ...dates(period), ...where },
    include: [
      { model: ShiftType, as: 'shiftType' },
      { model: User, as: 'employee', attributes: ['id', 'first_name', 'last_name', 'department'], ...(department ? { where: { department }, required: true } : {}) },
      { model: User, as: 'supervisor', attributes: ['first_name', 'last_name'], required: false }
    ],
    order: [['date', 'ASC'], ['id', 'ASC']],
    limit: 10000
  });
  return shifts.map(shiftRow);
};

const rosterTotals = (rows) => {
  const of = (kind) => rows.filter((r) => r.kind === kind).length;
  return {
    shifts: of('work'), hours: round1(rows.reduce((t, r) => t + r.hours, 0)), overtime: round1(rows.reduce((t, r) => t + r.overtime, 0)),
    absences: of('absent'), leave: of('leave'), onCall: of('oncall'), people: new Set(rows.filter((r) => r.kind === 'work').map((r) => r.person_id)).size
  };
};

const byPerson = (rows) => {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.person_id)) groups.set(row.person_id, []);
    groups.get(row.person_id).push(row);
  }
  return [...groups.values()].map((list) => ({ id: list[0].person_id, person: list[0].person, department: list[0].department, ...rosterTotals(list) }))
    .sort((a, b) => a.person.localeCompare(b.person));
};

const SHEET_COLUMNS = [
  { key: 'date', label: 'Date', type: 'date' }, { key: 'person', label: 'Person' }, { key: 'department', label: 'Department' }, { key: 'shift', label: 'Shift' },
  { key: 'time', label: 'Hours of the shift' }, { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'overtime', label: 'Overtime (h)', type: 'hours' }, { key: 'status', label: 'Status' },
  { key: 'check_in', label: 'Check-in', type: 'datetime' }, { key: 'check_out', label: 'Check-out', type: 'datetime' }, { key: 'supervisor', label: 'Supervisor' }, { key: 'notes', label: 'Notes' }
];

module.exports = { loadRoster, rosterTotals, byPerson, SHEET_COLUMNS };
