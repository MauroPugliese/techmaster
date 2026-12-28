import {
  QtgStatus,
  ShiftUsageStatus,
  Simulator,
  SimulatorPlatformCategory,
  SimulatorScheduleConfig,
  SimulatorSchedulingMode,
  SimulatorStationKind,
  SimulatorStatus,
  SimulatorSubsystemCode,
  SimulatorSubsystemStatus
} from '../../core/models/interfaces';

export interface BadgeStyle {
  label: string;
  bg: string;
  color: string;
  border?: string;
}

export const STATION_KIND_LABELS: Record<SimulatorStationKind, string> = {
  TEST_PLACE: 'Test Place',
  IOS_CONSOLE: 'IOS Console',
  PROC_DEVICE: 'Proc. Device',
  FFS_BAY: 'Legacy Device'
};

export const DEFAULT_TEST_PROGRAMS: string[] = ['Full', 'JTAC', 'PMT', 'SMT'];

export const WEATHER_PRESETS = [
  'CAVOK / Day',
  'CAT II / RVR 350m',
  'CAT IIIB / Zero-Zero',
  'Crosswind 30kt Gusting',
  'Thunderstorm / WindShear',
  'Icing / Winter Ops',
  'NVG Night Tactical'
];

export interface TestProgramStyle {
  key: string;
  label: string;
  shortLabel: string;
  bg: string;
  border: string;
  color: string;
  dot: string;
  icon: string;
}

const KNOWN_TEST_PROGRAM_STYLES: Record<string, Omit<TestProgramStyle, 'label'>> = {
  full: {
    key: 'full',
    shortLabel: 'FULL',
    bg: '#DBEAFE',
    border: '#2563EB',
    color: '#1E3A8A',
    dot: '#2563EB',
    icon: 'play_circle'
  },
  jtac: {
    key: 'jtac',
    shortLabel: 'JTAC',
    bg: '#EDE9FE',
    border: '#7C3AED',
    color: '#4C1D95',
    dot: '#7C3AED',
    icon: 'gps_fixed'
  },
  pmt: {
    key: 'pmt',
    shortLabel: 'PMT',
    bg: '#CCFBF1',
    border: '#0D9488',
    color: '#115E59',
    dot: '#0D9488',
    icon: 'psychology'
  },
  smt: {
    key: 'smt',
    shortLabel: 'SMT',
    bg: '#FCE7F3',
    border: '#DB2777',
    color: '#831843',
    dot: '#DB2777',
    icon: 'sensors'
  }
};

const CUSTOM_PROGRAM_PALETTE: Array<Omit<TestProgramStyle, 'key' | 'label' | 'shortLabel' | 'icon'>> = [
  { bg: '#E0E7FF', border: '#4F46E5', color: '#312E81', dot: '#4F46E5' },
  { bg: '#E0F2FE', border: '#0284C7', color: '#0C4A6E', dot: '#0284C7' },
  { bg: '#F3E8FF', border: '#9333EA', color: '#581C87', dot: '#9333EA' },
  { bg: '#CFFAFE', border: '#0891B2', color: '#164E63', dot: '#0891B2' }
];

export function getTestProgramStyle(program?: string | null): TestProgramStyle | null {
  const clean = String(program || '').trim();
  if (!clean) return null;
  const key = clean.toLowerCase();
  const known = KNOWN_TEST_PROGRAM_STYLES[key];
  if (known) {
    const canonicalLabel = DEFAULT_TEST_PROGRAMS.find(p => p.toLowerCase() === key) || clean;
    return { ...known, label: canonicalLabel };
  }
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = ((hash * 31) + key.charCodeAt(i)) >>> 0;
  }
  const palette = CUSTOM_PROGRAM_PALETTE[hash % CUSTOM_PROGRAM_PALETTE.length];
  return {
    key,
    label: clean,
    shortLabel: clean.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || clean.toUpperCase().slice(0, 5),
    ...palette,
    icon: 'science'
  };
}

export function buildTestProgramLegend(extraPrograms: Array<string | null | undefined> = []): TestProgramStyle[] {
  const seen = new Set<string>();
  const out: TestProgramStyle[] = [];
  for (const name of [...DEFAULT_TEST_PROGRAMS, ...(extraPrograms || [])]) {
    const st = getTestProgramStyle(name);
    if (st && !seen.has(st.key)) {
      seen.add(st.key);
      out.push(st);
    }
  }
  return out;
}

export const SCHEDULING_MODE_META: Record<SimulatorSchedulingMode, { label: string; short: string; icon: string; bg: string; color: string; border: string }> = {
  SORTIES: { label: 'Shifts', short: 'SHIFTS', icon: 'schedule', bg: '#ECFEFF', color: '#0F766E', border: '#A5F3FC' },
  SHIFTS:  { label: 'Shifts', short: 'SHIFTS', icon: 'schedule', bg: '#ECFEFF', color: '#0F766E', border: '#A5F3FC' }
};

export function resolveSimulatorSchedulingMode(sim?: Partial<Simulator> | null): SimulatorSchedulingMode {
  if (sim?.scheduling_mode === 'SORTIES' || sim?.scheduling_mode === 'SHIFTS') {
    return sim.scheduling_mode;
  }
  const kind = sim?.station_kind || 'FFS_BAY';
  return (kind === 'TEST_PLACE' || kind === 'IOS_CONSOLE' || kind === 'PROC_DEVICE') ? 'SHIFTS' : 'SORTIES';
}

export function buildDefaultScheduleConfig(mode: SimulatorSchedulingMode): SimulatorScheduleConfig {
  if (mode === 'SHIFTS') {
    return {
      operating_start: '06:30',
      operating_end: '18:00',
      default_slot_hours: 6,
      turnaround_minutes: 0,
      slot_presets: [],
      shift_presets: [
        { name: 'SHIFT 1', start: '07:00', end: '13:00', pre_flight: '06:40' },
        { name: 'SHIFT 2', start: '13:30', end: '19:30', pre_flight: '13:00' }
      ]
    };
  }
  return {
    operating_start: '06:00',
    operating_end: '22:00',
    default_slot_hours: 4,
    turnaround_minutes: 0,
    slot_presets: [
      { label: '06:00–10:00', start: '06:00', end: '10:00' },
      { label: '10:00–14:00', start: '10:00', end: '14:00' },
      { label: '14:00–18:00', start: '14:00', end: '18:00' },
      { label: '18:00–22:00', start: '18:00', end: '22:00' }
    ],
    shift_presets: []
  };
}

export function computeOperatingWindowHours(startHhMm?: string, endHhMm?: string): number {
  const parse = (v?: string): number | null => {
    const m = String(v || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  };
  const s = parse(startHhMm);
  const e = parse(endHhMm);
  if (s === null || e === null || s === e) return 16;
  const diffMin = e > s ? (e - s) : (24 * 60 - s + e);
  return Math.max(1, Math.round((diffMin / 60) * 2) / 2);
}

export const SHIFT_USAGE_STATUS_META: Record<ShiftUsageStatus, { label: string; bg: string; color: string; dot: string; border: string }> = {
  IN_USE: { label: 'IN USE', bg: '#E0F2FE', color: '#0369A1', dot: '#0288D1', border: '#7DD3FC' },
  READY:  { label: 'READY',  bg: '#DCFCE7', color: '#15803D', dot: '#16A34A', border: '#86EFAC' },
  NA:     { label: 'NA',     bg: '#FEE2E2', color: '#B91C1C', dot: '#DC2626', border: '#FCA5A5' }
};

export function formatMinutesHhMm(minutes?: number | null): string {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m === 0) return '0:00';
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}h ${String(rem).padStart(2, '0')}m`;
}

export const SIM_CATEGORY_LABELS: Record<SimulatorPlatformCategory, string> = {
  COMMERCIAL_FIXED_WING: 'Commercial Fixed-Wing',
  ROTORCRAFT: 'Rotorcraft / Helicopter',
  DEFENSE_FMS: 'Defense / Full Mission',
  FTD_FNPT: 'FTD / FNPT Fixed-Base'
};

export const SIM_STATUS_META: Record<SimulatorStatus, BadgeStyle> = {
  READY:       { label: 'Ready',       bg: '#DCFCE7', color: '#15803D', border: '#86EFAC' },
  IN_SORTIE:   { label: 'In Use',      bg: '#DBEAFE', color: '#1D4ED8', border: '#93C5FD' },
  PRE_FLIGHT:  { label: 'Pre-Flight',  bg: '#E0F2FE', color: '#0369A1', border: '#7DD3FC' },
  DEGRADED:    { label: 'Degraded',    bg: '#FEF3C7', color: '#B45309', border: '#FCD34D' },
  MAINTENANCE: { label: 'Maintenance', bg: '#FFF7ED', color: '#C2410C', border: '#FDBA74' },
  AOG:         { label: 'AOG / Down',  bg: '#FEE2E2', color: '#B91C1C', border: '#FCA5A5' }
};

export const SUBSYSTEM_STATUS_META: Record<SimulatorSubsystemStatus, BadgeStyle> = {
  NOMINAL:     { label: 'Nominal',     bg: '#DCFCE7', color: '#15803D' },
  DEGRADED:    { label: 'Degraded',    bg: '#FEF3C7', color: '#B45309' },
  FAULT:       { label: 'Fault',       bg: '#FEE2E2', color: '#B91C1C' },
  MAINTENANCE: { label: 'Maintenance', bg: '#E0F2FE', color: '#0369A1' }
};

export const QTG_STATUS_META: Record<QtgStatus, BadgeStyle> = {
  PENDING:        { label: 'Pending',        bg: '#F1F5F9', color: '#475569' },
  PASSED:         { label: 'Passed',         bg: '#DCFCE7', color: '#15803D' },
  TOLERANCE_WARN: { label: 'Tolerance Warn', bg: '#FEF3C7', color: '#B45309' },
  FAILED:         { label: 'Failed',         bg: '#FEE2E2', color: '#B91C1C' }
};

export const TEST_DEVICE_STATUS_OPTIONS: Array<{ value: SimulatorStatus; label: string }> = [
  { value: 'READY', label: 'Ready' },
  { value: 'DEGRADED', label: 'Degraded' },
  { value: 'MAINTENANCE', label: 'Maintenance' },
  { value: 'AOG', label: 'AOG / Down' }
];

export const SUBSYSTEM_META: Record<SimulatorSubsystemCode, { label: string; icon: string }> = {
  POWER_POE:        { label: 'Power / PoE',                icon: 'bolt' },
  CAMERA:           { label: 'Camera / Optics',            icon: 'videocam' },
  HOST_COMPUTE:     { label: 'Host PC / Compute',          icon: 'dns' },
  DISPLAY:          { label: 'Display / Visual',           icon: 'monitor' },
  NETWORK:          { label: 'Network / Switch',           icon: 'lan' },
  IOS:              { label: 'IOS Console',                icon: 'desktop_windows' },
  SOUND:            { label: 'Audio / Comms',              icon: 'volume_up' },
  PERIPHERALS:      { label: 'Controls / Peripherals',     icon: 'cable' },
  COMPONENT:        { label: 'Other Component',            icon: 'memory' },
  VISUAL:           { label: 'Visual Display & Projectors', icon: 'visibility' },
  MOTION:           { label: 'Motion System (6-DOF)',       icon: 'vibration' },
  CONTROL_LOADING:  { label: 'Control Loading (CLS)',       icon: 'tune' },
  AVIONICS_COCKPIT: { label: 'Avionics & Cockpit',          icon: 'speed' },
  HVAC_POWER:       { label: 'Bay Power & Chiller HVAC',    icon: 'bolt' }
};

export const DEVICE_SUBSYSTEM_OPTIONS: Array<{ code: SimulatorSubsystemCode; label: string }> = [
  { code: 'POWER_POE', label: 'Power / PoE' },
  { code: 'CAMERA', label: 'Camera / Optics' },
  { code: 'HOST_COMPUTE', label: 'Host PC / Compute' },
  { code: 'DISPLAY', label: 'Display / Visual' },
  { code: 'NETWORK', label: 'Network / Switch' },
  { code: 'IOS', label: 'IOS Console' },
  { code: 'SOUND', label: 'Audio / Comms' },
  { code: 'PERIPHERALS', label: 'Controls / Peripherals' },
  { code: 'COMPONENT', label: 'Other Component' }
];

export const SUBSYSTEM_OPTIONS: Array<{ code: SimulatorSubsystemCode; label: string }> = [
  ...DEVICE_SUBSYSTEM_OPTIONS,
  { code: 'VISUAL', label: 'Visual Display & Projectors' },
  { code: 'MOTION', label: 'Motion System (6-DOF)' },
  { code: 'CONTROL_LOADING', label: 'Control Loading (CLS)' },
  { code: 'AVIONICS_COCKPIT', label: 'Avionics & Cockpit' },
  { code: 'HVAC_POWER', label: 'Bay Power & Chiller HVAC' }
];

export function formatCertExpiryBadge(cert?: { status: string; daysRemaining: number | null } | null): { label: string; tone: string } {
  if (!cert || cert.status === 'UNSET') return { label: 'No Expiry Set', tone: 'neutral' };
  if (cert.status === 'EXPIRED') {
    const abs = Math.abs(cert.daysRemaining ?? 0);
    return { label: `Expired ${abs}d ago`, tone: 'danger' };
  }
  if (cert.status === 'EXPIRING_SOON') {
    return { label: `Expires in ${cert.daysRemaining ?? 0}d`, tone: 'warning' };
  }
  return { label: `Valid (${cert.daysRemaining ?? 0}d)`, tone: 'success' };
}

export type DeviceClassFilter = 'ALL' | 'TEST_PLACE' | 'IOS_CONSOLE' | 'PROC_DEVICE';

export const DEVICE_CLASS_ORDER: Record<string, number> = {
  TEST_PLACE: 0,
  IOS_CONSOLE: 1,
  PROC_DEVICE: 2,
  FFS_BAY: 3
};

export function sortByDeviceClass<
  T extends {
    station_kind?: string | null;
    sort_order?: number | null;
    bay_code?: string | null;
    code?: string | null;
    name?: string | null;
  }
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const ka = DEVICE_CLASS_ORDER[a.station_kind || 'TEST_PLACE'] ?? 9;
    const kb = DEVICE_CLASS_ORDER[b.station_kind || 'TEST_PLACE'] ?? 9;
    if (ka !== kb) return ka - kb;
    const sa = Number(a.sort_order ?? 0);
    const sb = Number(b.sort_order ?? 0);
    if (sa !== sb) return sa - sb;
    const ba = String(a.bay_code || a.code || a.name || '');
    const bb = String(b.bay_code || b.code || b.name || '');
    return ba.localeCompare(bb, undefined, { numeric: true, sensitivity: 'base' });
  });
}
