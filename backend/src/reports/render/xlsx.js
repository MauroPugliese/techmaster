// =============================================================================
// reports/render/xlsx.js — Plain Excel workbook with the data of a report
// -----------------------------------------------------------------------------
// One sheet per list: a header row, then one record per row with real numbers and dates,
// ready to sort, filter and calculate. No logos, colours or charts.
// =============================================================================

const ExcelJS = require('exceljs');
const { isBlank, num, toDate, formatValue } = require('../format');

const FORMATS = {
  hours: '0.0',
  money: '#,##0.00',
  percent: '0.0',
  date: 'yyyy-mm-dd',
  datetime: 'yyyy-mm-dd hh:mm'
};

const MIN_WIDTH = 9;
const MAX_WIDTH = 60;
/** Longest text that fits in an Excel cell. */
const MAX_CELL = 32767;

/** Sheet names: at most 31 characters, without the ones Excel does not accept, and unique. */
const sheetName = (name, used) => {
  const base = String(name).replace(/[\\/?*[\]:]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Data';
  let candidate = base;
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${base.slice(0, 28)} ${n}`;
  used.add(candidate.toLowerCase());
  return candidate;
};

const cellValue = (value, type) => {
  if (isBlank(value)) return null;
  switch (type) {
    case 'number':
    case 'hours':
    case 'money':
    case 'percent':
      return num(value);
    case 'date':
    case 'datetime':
      return toDate(value);
    case 'boolean':
      return value ? 'Yes' : 'No';
    default: {
      const text = Array.isArray(value) ? value.join(', ') : value;
      if (typeof text === 'number') return text;
      return String(text).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, MAX_CELL);
    }
  }
};

const renderXlsx = async (report) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SMaRT Platform';
  workbook.title = report.title;
  workbook.created = new Date(report.date);
  const used = new Set();

  for (const data of report.sheets) {
    const sheet = workbook.addWorksheet(sheetName(data.name, used), { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = data.columns.map((column) => {
      const sample = data.rows.slice(0, 300).map((row) => formatValue(row[column.key], column.type).length);
      const longest = Math.max(String(column.label).length + 3, ...sample);
      return {
        header: column.label,
        key: column.key,
        width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest + 1)),
        style: FORMATS[column.type] ? { numFmt: FORMATS[column.type] } : {}
      };
    });
    for (const row of data.rows) {
      sheet.addRow(data.columns.map((column) => cellValue(row[column.key], column.type)));
    }
    sheet.getRow(1).font = { bold: true };
    if (data.rows.length) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: data.rows.length + 1, column: data.columns.length } };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
};

module.exports = { renderXlsx, sheetName };
