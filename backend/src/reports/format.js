// =============================================================================
// reports/format.js — How values are written in reports (dates, hours, money, labels)
// -----------------------------------------------------------------------------
// Report definitions keep raw values in their rows. The document renderers format them
// here by column type, and the Excel renderer writes them as real numbers and dates.
// =============================================================================

const EMPTY = '–';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const isBlank = (v) => v === null || v === undefined || v === '';

/** Finite number or null. Sequelize returns DECIMAL columns as strings. */
const num = (v) => {
  if (isBlank(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const toDate = (v) => {
  if (isBlank(v)) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** YYYY-MM-DD of a value, in UTC like every date stored by the platform. */
const ymd = (v) => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = toDate(v);
  return d ? d.toISOString().slice(0, 10) : null;
};

const pad = (n) => String(n).padStart(2, '0');

/** 28 Dec 2026 */
const fmtDate = (v) => {
  const d = toDate(v);
  return d ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}` : EMPTY;
};

/** December 28, 2026, the way the template writes the publication date. */
const fmtLongDate = (v) => {
  const d = toDate(v);
  return d ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}` : EMPTY;
};

const fmtDateTime = (v) => {
  const d = toDate(v);
  return d ? `${fmtDate(d)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : EMPTY;
};

const fmtNumber = (v, decimals = 0) => {
  const n = num(v);
  if (n === null) return EMPTY;
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
};

const fmtHours = (v) => (num(v) === null ? EMPTY : `${fmtNumber(v, 1)} h`);
const fmtPercent = (v, decimals = 0) => (num(v) === null ? EMPTY : `${fmtNumber(v, decimals)}%`);
const fmtMoney = (v, decimals = 2) => (num(v) === null ? EMPTY : `€${fmtNumber(v, decimals)}`);

/** 95 -> "1 h 35 min" */
const fmtMinutes = (v) => {
  const n = num(v);
  if (n === null) return EMPTY;
  const total = Math.max(0, Math.round(n));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
};

/** "1 device", "3 devices" */
const plural = (n, one, many = `${one}s`) => `${fmtNumber(n)} ${Number(n) === 1 ? one : many}`;

/** "A", "A and B", "A, B and C" */
const joinWords = (items) => {
  const list = items.filter(Boolean);
  if (list.length < 2) return list[0] || '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
};

const share = (part, total) => (Number(total) > 0 ? (Number(part) / Number(total)) * 100 : null);
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

const personName = (user, fallback = '') => {
  const name = user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() : '';
  return name || fallback;
};

const LABELS = {
  station: { TEST_PLACE: 'Test Place', IOS_CONSOLE: 'IOS Console', PROC_DEVICE: 'Proc. Device', FFS_BAY: 'Simulator' },
  stations: { TEST_PLACE: 'Test Places', IOS_CONSOLE: 'IOS Consoles', PROC_DEVICE: 'Proc. Devices' },
  usage: { READY: 'Ready', IN_USE: 'In use', NA: 'Not available' },
  dayStatus: {
    SCHEDULED: 'Testing planned', NO_TESTING: 'No testing', VACATION: 'Vacation', ABSENT: 'Absent', HOLIDAY: 'Holiday'
  },
  componentStatus: { NOMINAL: 'OK', DEGRADED: 'Degraded', FAULT: 'Fault', MAINTENANCE: 'In maintenance' },
  priority: { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical' },
  deviceStatus: {
    READY: 'Ready', IN_SORTIE: 'In use', PRE_FLIGHT: 'In preparation', MAINTENANCE: 'In maintenance', DEGRADED: 'Degraded', AOG: 'Down'
  },
  severity: { MINOR: 'Minor', DEGRADED: 'Degraded', AOG: 'Device down' },
  component: {
    POWER_POE: 'Power and PoE', CAMERA: 'Camera and optics', HOST_COMPUTE: 'Host computer', DISPLAY: 'Display',
    NETWORK: 'Network', IOS: 'IOS console', SOUND: 'Audio and communication', PERIPHERALS: 'Controls and peripherals',
    COMPONENT: 'Other component', VISUAL: 'Visual system', MOTION: 'Motion system', CONTROL_LOADING: 'Control loading',
    AVIONICS_COCKPIT: 'Avionics and cockpit', HVAC_POWER: 'Power and cooling'
  },
  workStatus: {
    SCHEDULED: 'Scheduled', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', FAILED: 'Failed', DEFERRED: 'Deferred'
  },
  workType: {
    PREVENTIVE: 'Preventive', CORRECTIVE: 'Corrective', PREDICTIVE: 'Predictive', UPGRADE: 'Upgrade', INSPECTION: 'Inspection'
  },
  assetStatus: {
    ACTIVE: 'Active', INACTIVE: 'Inactive', UNDER_MAINTENANCE: 'Under maintenance', RETIRED: 'Retired', LOST: 'Lost'
  },
  qtgStatus: { PENDING: 'Pending', PASSED: 'Passed', TOLERANCE_WARN: 'Near tolerance limit', FAILED: 'Failed' },
  qtgCategory: {
    PERFORMANCE: 'Performance', HANDLING: 'Handling', MOTION_CUEING: 'Motion', VISUAL_SYSTEM: 'Visual system',
    SOUND: 'Sound', IOS_NAV: 'IOS and navigation'
  },
  qtgMode: { AUTO: 'Automatic', MANUAL: 'Manual' },
  repeat: { DAY: 'day', WEEK: 'week', MONTH: 'month' },
  plannedStatus: { TODO: 'To do', DONE: 'Done' },
  partKind: { CONSUMABLE: 'Consumable', ROTATABLE_LRU: 'Repairable unit', TOOL_CALIBRATED: 'Calibrated tool' },
  unitStatus: {
    SERVICEABLE: 'Serviceable', INSTALLED: 'Installed', UNSERVICEABLE: 'Unserviceable',
    IN_REPAIR_RMA: 'In repair', QUARANTINE: 'Quarantine'
  },
  stock: { OUT: 'Out of stock', LOW: 'Low', OK: 'OK' },
  movement: { IN: 'Received', OUT: 'Issued', TRANSFER: 'Transferred', ADJUSTMENT: 'Adjusted', RETURN: 'Returned' },
  rosterStatus: {
    SCHEDULED: 'Scheduled', CONFIRMED: 'Confirmed', IN_PROGRESS: 'In progress', COMPLETED: 'Completed',
    ABSENT: 'Absent', SWAPPED: 'Swapped', ON_LEAVE: 'On leave'
  },
  rosterKind: { WORK: 'Shift', CUSTOM: 'Custom hours', LEAVE: 'Leave' },
  taskStatus: {
    TODO: 'To do', IN_PROGRESS: 'In progress', REVIEW: 'In review', DONE: 'Done', CANCELLED: 'Cancelled', OVERDUE: 'Overdue'
  },
  taskInterval: { ONCE: 'One time', DAILY: 'Daily', WEEKLY: 'Weekly', MONTHLY: 'Monthly', YEARLY: 'Yearly' },
  wikiStatus: { DRAFT: 'Draft', PUBLISHED: 'Published', ARCHIVED: 'Archived', REVIEW: 'In review' }
};

/** "UNDER_MAINTENANCE" -> "Under maintenance", for codes without an entry in LABELS. */
const humanize = (code) => {
  const text = String(code ?? '').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
};

/** Reader-friendly name of a stored code. */
const label = (group, code) => (isBlank(code) ? '' : LABELS[group]?.[code] || humanize(code));

/** Text of a cell in a document, by column type. */
const formatValue = (value, type = 'text', decimals) => {
  if (isBlank(value)) return EMPTY;
  switch (type) {
    case 'number': return fmtNumber(value, decimals ?? 0);
    case 'hours': return fmtNumber(value, decimals ?? 1);
    case 'percent': return fmtPercent(value, decimals ?? 0);
    case 'money': return fmtMoney(value, decimals ?? 2);
    case 'date': return fmtDate(value);
    case 'datetime': return fmtDateTime(value);
    case 'boolean': return value ? 'Yes' : 'No';
    default: return Array.isArray(value) ? value.filter(Boolean).join(', ') || EMPTY : String(value);
  }
};

const NUMERIC_TYPES = new Set(['number', 'hours', 'percent', 'money']);

module.exports = {
  EMPTY, LABELS, MONTHS, NUMERIC_TYPES,
  isBlank, num, toDate, ymd, share, round1, plural, joinWords, personName, humanize, label, formatValue,
  fmtDate, fmtLongDate, fmtDateTime, fmtNumber, fmtHours, fmtPercent, fmtMoney, fmtMinutes
};
