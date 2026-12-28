// =============================================================================
// reports/period.js — Period of a report, and the period it is compared with
// =============================================================================

const { fmtDate, ymd } = require('./format');

const DAY_MS = 86400000;

const PERIODS = [
  { value: 'week', label: 'This week' },
  { value: 'last-week', label: 'Last week' },
  { value: 'month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'year', label: 'This year' },
  { value: 'all', label: 'All time' },
  { value: 'custom', label: 'Custom' }
];
const PERIOD_KEYS = new Set(PERIODS.map((p) => p.value));

const utc = (y, m, d) => new Date(Date.UTC(y, m, d));
const addDays = (date, days) => new Date(date.getTime() + days * DAY_MS);
const daysBetween = (from, to) => Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;

/** A real calendar date in YYYY-MM-DD form, or null. */
const parseDay = (value) => {
  const text = String(value ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && ymd(date) === text ? date : null;
};

const isIsoDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && parseDay(value) !== null;

const rangeLabel = (from, to) => {
  if (!from && !to) return 'All time';
  if (!from) return `Until ${fmtDate(to)}`;
  if (!to) return `From ${fmtDate(from)}`;
  return ymd(from) === ymd(to) ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`;
};

/** First and last day of a named period. */
const boundsOf = (key, today) => {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const monday = addDays(today, -((today.getUTCDay() + 6) % 7));
  switch (key) {
    case 'week': return [monday, addDays(monday, 6)];
    case 'last-week': return [addDays(monday, -7), addDays(monday, -1)];
    case 'month': return [utc(y, m, 1), utc(y, m + 1, 0)];
    case 'last-month': return [utc(y, m - 1, 1), utc(y, m, 0)];
    case '7d': return [addDays(today, -6), today];
    case '30d': return [addDays(today, -29), today];
    case '90d': return [addDays(today, -89), today];
    case 'year': return [utc(y, 0, 1), utc(y, 11, 31)];
    default: return [null, null];
  }
};

/**
 * The period to compare with. A period still running is compared with the same number of
 * days of the one before, so that a half month is never measured against a full one.
 */
const previousOf = (key, from, to, today) => {
  if (!from || !to) return null;
  const elapsedTo = to > today && from <= today ? today : to;
  const days = daysBetween(from, elapsedTo);
  const running = elapsedTo < to;
  let prevFrom = addDays(from, -daysBetween(from, to));
  let prevEnd = addDays(from, -1);
  if (key === 'month' || key === 'last-month') prevFrom = utc(from.getUTCFullYear(), from.getUTCMonth() - 1, 1);
  if (key === 'year') prevFrom = utc(from.getUTCFullYear() - 1, 0, 1);
  if (running) {
    const sameLength = addDays(prevFrom, days - 1);
    if (sameLength < prevEnd) prevEnd = sameLength;
  }
  return { from: prevFrom, to: prevEnd, fromYmd: ymd(prevFrom), toYmd: ymd(prevEnd), label: rangeLabel(prevFrom, prevEnd) };
};

/**
 * Resolves `period`, `from` and `to` of a request. `from`/`to` without a known period
 * mean a custom range.
 */
const resolvePeriod = (query = {}, fallback = 'month', now = new Date()) => {
  const today = parseDay(ymd(now));
  let from = parseDay(query.from);
  let to = parseDay(query.to);
  let key = String(query.period || '').trim().toLowerCase();
  if (!PERIOD_KEYS.has(key)) key = from || to ? 'custom' : fallback;
  if (key === 'custom') {
    if (from && to && from > to) [from, to] = [to, from];
    if (!from && !to) key = 'all';
  } else {
    [from, to] = boundsOf(key, today);
  }

  const fromYmd = from ? ymd(from) : null;
  const toYmd = to ? ymd(to) : null;
  return {
    key,
    name: PERIODS.find((p) => p.value === key).label,
    from,
    to,
    fromYmd,
    toYmd,
    todayYmd: ymd(today),
    /** Last day with data: today for a period still running. */
    lastDayYmd: toYmd && toYmd < ymd(today) ? toYmd : ymd(today),
    label: rangeLabel(from, to),
    previous: previousOf(key, from, to, today),
    fileTag: fromYmd || toYmd ? `${fromYmd || 'start'}_${toYmd || ymd(today)}` : ymd(today)
  };
};

/** One given day, for the daily reports. */
const resolveDay = (query = {}, now = new Date()) => {
  const day = parseDay(query.date) || parseDay(ymd(now));
  const key = ymd(day);
  return {
    key: 'day', name: 'Day', from: day, to: day, fromYmd: key, toYmd: key, todayYmd: ymd(now), lastDayYmd: key,
    label: fmtDate(day), previous: null, fileTag: key
  };
};

/** Start and end instants of a period, for DATETIME columns. */
const instants = (period) => ({
  from: period?.fromYmd ? new Date(`${period.fromYmd}T00:00:00.000Z`) : null,
  to: period?.toYmd ? new Date(`${period.toYmd}T23:59:59.999Z`) : null
});

/** Every day of a range as YYYY-MM-DD. */
const eachDay = (fromYmd, toYmd) => {
  const days = [];
  const end = parseDay(toYmd);
  for (let d = parseDay(fromYmd); d && end && d <= end; d = addDays(d, 1)) days.push(ymd(d));
  return days;
};

module.exports = {
  PERIODS, DAY_MS, addDays, daysBetween, parseDay, isIsoDay, rangeLabel, resolvePeriod, resolveDay, instants, eachDay
};
