// =============================================================================
// reports/render/chart-scale.js — Axis values of a chart
// =============================================================================

/** Round steps from zero to a value just above the highest bar. Counts never get half steps. */
const axisTicks = (highest, whole = false) => {
  if (!(highest > 0)) return [0, 1];
  const rough = highest / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const steps = [1, 2, 2.5, 5, 10].map((m) => m * power).filter((s) => !whole || Number.isInteger(s));
  const step = steps.find((s) => highest / s <= 5.0001) || 1;
  const count = Math.ceil(highest / step - 1e-9);
  return Array.from({ length: count + 1 }, (_, i) => Number((i * step).toPrecision(12)));
};

const seriesMax = (chart) => {
  const columns = chart.labels.map((_, i) => {
    const values = chart.series.map((s) => Math.max(0, Number(s.values[i]) || 0));
    return chart.stacked ? values.reduce((a, b) => a + b, 0) : Math.max(0, ...values);
  });
  return Math.max(0, ...columns);
};

/** Values are written on the bars when there is one series and room to read them. */
const showsValues = (chart) => chart.series.length === 1 && chart.labels.length <= 14;

const chartTicks = (chart) => axisTicks(seriesMax(chart), !chart.decimals);

module.exports = { axisTicks, chartTicks, seriesMax, showsValues };
