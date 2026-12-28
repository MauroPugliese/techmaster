// =============================================================================
// reports/render/table-widths.js — Column widths that suit the content of a table
// =============================================================================

const { NUMERIC_TYPES } = require('../format');
const { cellRuns } = require('../document');
const { LINE } = require('../theme');

const SAMPLE_ROWS = 400;
/** Side margins of a cell, 108 twips each as in the template. */
const CELL_MARGIN = 5.4;
/** Room for the frame and for rounding, so that Word does not break a code such as BAY-02. */
const SPARE = 2.5;
/** Texts up to this width (a date, a code, a name) are kept on one line. */
const SHORT_TEXT = 72;

/**
 * Every column gets at least its longest word. The rest is shared according to how much
 * text each column has, and free space goes to the text columns, not to the numbers.
 */
const fitColumns = (table, total, size, textLayout) => {
  const padding = CELL_MARGIN * 2 + SPARE;
  const isText = table.columns.map((c) => !NUMERIC_TYPES.has(c.type) && !['date', 'datetime', 'boolean'].includes(c.type));
  const extents = table.columns.map((column, i) => {
    let { min, max } = textLayout.extent([{ text: column.label }], size);
    for (const row of [...table.rows.slice(0, SAMPLE_ROWS), ...(table.totals ? [table.totals] : [])]) {
      const cell = textLayout.extent(cellRuns(row, column), size);
      min = Math.max(min, cell.min);
      max = Math.max(max, cell.max);
    }
    if (!isText[i] || max <= SHORT_TEXT) min = max;
    min = Math.min(min, total * 0.35);
    return { min: min + padding, max: Math.max(min, max * column.width) + padding };
  });

  const sumMin = extents.reduce((s, e) => s + e.min, 0);
  const sumMax = extents.reduce((s, e) => s + e.max, 0);
  if (sumMin >= total) return extents.map((e) => (e.min / sumMin) * total);
  if (sumMax >= total) {
    const ratio = (total - sumMin) / (sumMax - sumMin);
    return extents.map((e) => e.min + (e.max - e.min) * ratio);
  }
  const weights = extents.map((e, i) => (isText[i] || !isText.includes(true) ? e.max : e.max * 0.15));
  const sumWeights = weights.reduce((s, w) => s + w, 0);
  return extents.map((e, i) => e.max + ((total - sumMax) * weights[i]) / sumWeights);
};

/** Space above and below the text of a cell: a one-line row is 17 points high, as in the template. */
const rowPadding = (size) => Math.max(2.8, (17 - size * LINE) / 2);

module.exports = { fitColumns, rowPadding, CELL_MARGIN };
