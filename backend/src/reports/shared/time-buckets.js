// =============================================================================
// reports/shared/time-buckets.js — Days, weeks or months on the axis of a chart
// =============================================================================

const { MONTHS } = require('../format');
const { addDays, daysBetween, parseDay } = require('../period');

const shortMonth = (date) => MONTHS[date.getUTCMonth()].slice(0, 3);
const iso = (date) => date.toISOString().slice(0, 10);

/**
 * Splits a period in days (up to a month), weeks (up to six months) or months.
 * Returns the buckets, the word for one of them and a function that sums values into them.
 */
const timeBuckets = (fromYmd, toYmd) => {
  const from = parseDay(fromYmd);
  const to = parseDay(toYmd);
  if (!from || !to || from > to) return { unit: 'day', buckets: [], sum: () => [] };
  const days = daysBetween(from, to);
  const unit = days <= 31 ? 'day' : days <= 190 ? 'week' : 'month';
  const keyOf = (date) => {
    if (unit === 'day') return iso(date);
    if (unit === 'month') return iso(date).slice(0, 7);
    return iso(addDays(date, -((date.getUTCDay() + 6) % 7)));
  };
  const oneMonth = from.getUTCMonth() === to.getUTCMonth() && from.getUTCFullYear() === to.getUTCFullYear();

  const buckets = [];
  const index = new Map();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const key = keyOf(d);
    if (index.has(key)) continue;
    index.set(key, buckets.length);
    let label = `${d.getUTCDate()} ${shortMonth(d)}`;
    if (unit === 'day' && oneMonth) label = String(d.getUTCDate());
    if (unit === 'month') label = `${shortMonth(d)} ${d.getUTCFullYear()}`;
    buckets.push({ key, label });
  }

  /** Total per bucket of `value(item)` for the items whose `day(item)` is in the period. */
  const sum = (items, day, value = () => 1) => {
    const totals = buckets.map(() => 0);
    for (const item of items) {
      const date = parseDay(day(item));
      const position = date ? index.get(keyOf(date)) : undefined;
      if (position !== undefined && date >= from && date <= to) totals[position] += Number(value(item)) || 0;
    }
    return totals.map((t) => Math.round(t * 100) / 100);
  };
  return { unit, buckets, labels: buckets.map((b) => b.label), sum };
};

module.exports = { timeBuckets };
