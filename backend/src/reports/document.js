// =============================================================================
// reports/document.js — Blocks a report is made of
// -----------------------------------------------------------------------------
// A report is plain data: sections with a list of blocks. The PDF and Word renderers draw
// the same blocks, so a new report never needs layout code.
//
//   report  { title, subtitle, sections: [{ id, title, blocks, newPage, appendix }] }
//   column  { key, label, type, width, align }   width is a proportion, not a length
//   text    a string, or a list of strings and { text, bold, italic, code } runs
// =============================================================================

const { NUMERIC_TYPES, formatValue } = require('./format');

const bold = (text) => ({ text: String(text), bold: true });

const toRuns = (content) => {
  const list = Array.isArray(content) ? content : [content];
  return list
    .filter((part) => part !== null && part !== undefined && part !== '')
    .map((part) => (typeof part === 'object' ? { ...part, text: String(part.text ?? '') } : { text: String(part) }));
};

const plainText = (content) => toRuns(content).map((r) => r.text).join('');

const text = (content) => ({ type: 'text', runs: toRuns(content) });
const heading = (title, id) => ({ type: 'heading', text: String(title), id });
const subheading = (title) => ({ type: 'subheading', text: String(title) });
const list = (items, ordered = false) => ({ type: 'list', ordered, items: items.map(toRuns) });
const code = (content) => ({ type: 'code', text: String(content ?? '') });
const quote = (content) => ({ type: 'quote', runs: toRuns(content) });

/**
 * A table. `empty` is the sentence written instead of a table without rows, so that a
 * reader knows the data was checked and there was nothing to show.
 */
const table = (columns, rows, { empty = 'No records in this period.', totals = null, limit = 0, moreIn = '', compact } = {}) => {
  const shown = limit && rows.length > limit ? rows.slice(0, limit) : rows;
  return {
    type: 'table',
    columns: columns.map((c) => ({ width: 1, type: 'text', ...c, align: c.align || (NUMERIC_TYPES.has(c.type) ? 'right' : 'left') })),
    rows: shown,
    totals,
    empty,
    compact: compact ?? columns.length > 5,
    note: shown.length < rows.length ? `${shown.length} of ${rows.length} shown.${moreIn ? ` ${moreIn}` : ''}` : ''
  };
};

/** Two-column list of facts: label and value. */
const facts = (pairs) => ({
  type: 'facts',
  items: pairs.filter(Boolean).map(([label, value]) => ({ label, runs: toRuns(value === '' || value === null || value === undefined ? '–' : value) }))
});

/** Bar or line chart in the style of the template. `series` is [{ name, values }]. */
const chart = (title, labels, series, { kind = 'bar', stacked = false, decimals = 0, height = 205 } = {}) => ({
  type: 'chart', title, labels: labels.map(String), series, kind, stacked, decimals, height
});

/**
 * The boxed layout of "Detailed Audit Findings" in the template. Each card has a title bar
 * and rows of cells: { label, value } plus, for forms, `checks` and `lines` to fill by hand.
 */
const cards = (items, { numbered = true, empty = 'Nothing to report.' } = {}) => ({
  type: 'cards',
  numbered,
  empty,
  items: items.map((item) => ({
    title: String(item.title),
    tag: item.tag ? String(item.tag) : '',
    rows: item.rows.map((row) => row.filter(Boolean)).filter((row) => row.length)
  }))
});

/** The attention points of the executive summary: what, how serious, and on which page. */
const attention = (points) => ({ type: 'attention', points: points.filter(Boolean) });

/** Text of a table cell as runs. A row can hold runs already, or `{ bold: true }` in `_style`. */
const cellRuns = (row, column) => {
  const value = row[column.key];
  if (value && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value) && 'text' in value) return toRuns(value);
  if (Array.isArray(value) && value.some((v) => v && typeof v === 'object')) return toRuns(value);
  const content = formatValue(value, column.type, column.decimals);
  return [{ text: content, bold: Boolean(row._bold || column.bold) }];
};

/**
 * Paragraphs inside a card cell. A short value stays on the line of its label; a longer one
 * goes below it, as in the template.
 */
const cardParagraphs = (cell) => {
  const paragraphs = [];
  for (const part of cell.parts || [cell]) {
    const labelRuns = part.label ? [bold(part.label)] : [];
    if (part.checks) {
      const boxes = part.checks.flatMap((c) => [{ check: Boolean(c.checked), text: '' }, { text: `  ${c.label}      ` }]);
      paragraphs.push({ runs: [...labelRuns, { text: labelRuns.length ? '   ' : '' }, ...boxes] });
      continue;
    }
    if (part.check !== undefined) {
      paragraphs.push({ runs: [{ check: Boolean(part.check), text: '' }, { text: '  ' }, ...toRuns(part.value)] });
      continue;
    }
    if (part.lines) {
      if (labelRuns.length) paragraphs.push({ runs: labelRuns });
      for (let i = 0; i < part.lines; i += 1) paragraphs.push({ runs: [], dotted: true });
      continue;
    }
    if (part.blank) {
      paragraphs.push({ runs: labelRuns, dotted: true });
      continue;
    }
    const value = toRuns(part.value === null || part.value === undefined || part.value === '' ? '–' : part.value);
    const length = plainText(value).length;
    if (labelRuns.length && length <= 34) paragraphs.push({ runs: [bold(`${part.label}: `), ...value] });
    else {
      if (labelRuns.length) paragraphs.push({ runs: labelRuns });
      paragraphs.push({ runs: value });
    }
  }
  return paragraphs;
};

/** Cells of the totals row. Columns without a total stay empty. */
const totalCells = (block) => block.columns.map((column) => {
  const value = block.totals[column.key];
  if (value === undefined || value === null) return [];
  return [{ text: typeof value === 'number' ? formatValue(value, column.type, column.decimals) : String(value), bold: true }];
});

/** A short table is easier to read in one piece: it moves to the next page as a whole. */
const staysTogether = (rowCount) => rowCount <= 12;

/** Widths of the cells of a card row, as fractions of the card. */
const cardFractions = (row) => {
  const total = row.reduce((sum, cell) => sum + (cell.width || 1), 0);
  return row.map((cell) => (cell.width || 1) / total);
};

module.exports = {
  bold, toRuns, plainText, text, heading, subheading, list, code, quote, table, facts, chart, cards, attention,
  cellRuns, totalCells, staysTogether, cardParagraphs, cardFractions
};
