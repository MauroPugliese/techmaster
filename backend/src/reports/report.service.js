// =============================================================================
// reports/report.service.js — Builds a report and renders it as PDF, Word or Excel
// =============================================================================

const { getHiddenSectionKeysForUser } = require('../middleware/section-access.middleware');
const { DEFINITIONS } = require('./definitions');
const { fmtDate, personName, ymd } = require('./format');
const { PERIODS, resolveDay, resolvePeriod } = require('./period');
const { readFilters } = require('./shared/filters');
const { renderPdf } = require('./render/pdf');
const { renderDocx } = require('./render/docx');
const { renderXlsx } = require('./render/xlsx');
const { formatValue } = require('./format');

const FORMATS = {
  pdf: { label: 'PDF', extension: 'pdf', mime: 'application/pdf' },
  docx: { label: 'Word', extension: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  xlsx: { label: 'Excel', extension: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
};

/** Rows of each sheet sent with the preview. The file has all of them. */
const PREVIEW_ROWS = 100;

class ReportError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.statusCode = status;
  }
}

const isTrue = (value, fallback) => (value === undefined || value === '' ? fallback : !['0', 'false', 'no'].includes(String(value).toLowerCase()));

/** A user can open a report with one of its roles, and with one of its sections visible. */
const isAllowed = (definition, user, hidden) => {
  const role = user?.role?.name;
  if (definition.roles && role !== 'admin' && !definition.roles.includes(role)) return false;
  return definition.sections.some((section) => !hidden.has(section));
};

const formatsOf = (definition) => definition.formats || ['pdf', 'docx', 'xlsx'];

const describe = (definition) => ({
  id: definition.id,
  title: definition.title,
  description: definition.description,
  group: definition.group,
  needsRecord: Boolean(definition.needsRecord),
  period: definition.period || 'none',
  formats: formatsOf(definition)
});

/** Reports the user can open, in the order of the menu. */
const listReports = async (user) => {
  const hidden = await getHiddenSectionKeysForUser(user);
  return DEFINITIONS.filter((d) => isAllowed(d, user, hidden)).map(describe);
};

const findDefinition = async (id, user) => {
  const definition = DEFINITIONS.find((d) => d.id === id);
  if (!definition) throw new ReportError(404, 'This report does not exist.');
  const hidden = await getHiddenSectionKeysForUser(user);
  if (!isAllowed(definition, user, hidden)) throw new ReportError(403, 'You do not have access to this report.');
  return { definition, hidden };
};

const fileName = (...parts) => parts.filter(Boolean).join('_').normalize('NFD').replace(/[^A-Za-z0-9-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');

/** Every heading needs an id, for the contents page and its links. */
const numberHeadings = (section) => ({
  ...section,
  blocks: section.blocks.map((block, i) => (block.type === 'heading' && !block.id ? { ...block, id: `${section.id}-${i}` } : block))
});

/** The record of a report about one device or article. A preview without one opens the first. */
const chooseRecord = async (definition, user, recordId, openFirst) => {
  if (!definition.needsRecord) return null;
  const options = await definition.needsRecord.options(user);
  const value = Number(recordId) || (openFirst && Number(options[0]?.value)) || null;
  if (!value) throw new ReportError(openFirst ? 404 : 400, openFirst ? 'There is nothing to report on yet.' : 'Choose the record for this report.');
  return { label: definition.needsRecord.label, options, value: String(value) };
};

/**
 * Collects the data of a report and returns the neutral document. `query` can hold the
 * period, the filters, `cover=0`, and `hide` with the ids of sections to leave out.
 */
const buildReport = async (id, { user, query = {}, recordId = null, openFirst = false, now = new Date() }) => {
  const { definition, hidden } = await findDefinition(id, user);
  const record = await chooseRecord(definition, user, recordId, openFirst);

  let period = null;
  if (definition.period === 'day') period = resolveDay(query, now);
  else if (definition.period) period = resolvePeriod(query, definition.period, now);

  const filters = definition.filters ? await definition.filters({ user, period }) : [];
  const chosen = readFilters(filters, query);
  const ctx = {
    user,
    now,
    todayYmd: ymd(now),
    printedOn: fmtDate(now),
    period,
    recordId: record && Number(record.value),
    filters: chosen.values,
    filterText: chosen.text,
    can: (section) => !hidden.has(section)
  };

  const built = await definition.build(ctx);
  if (!built) throw new ReportError(404, 'The record was not found.');

  const all = built.sections.map(numberHeadings);
  const optional = all.map((s) => ({ id: s.id, title: s.title }));
  const left = new Set(String(query.hide || '').split(',').map((s) => s.trim()).filter(Boolean));
  const kept = all.filter((s) => !left.has(s.id));
  const sections = kept.length ? kept : all;
  const visible = new Set(sections.map((s) => s.id));
  for (const section of sections) {
    section.blocks = section.blocks.map((block) => (block.type === 'attention'
      ? { ...block, points: block.points.map((p) => ({ ...p, section: visible.has(p.section) ? p.section : null })) }
      : block));
  }

  return {
    id: definition.id,
    title: built.title || definition.title,
    subtitle: built.subtitle ?? (period ? period.label : `Situation on ${ctx.printedOn}`),
    preparedBy: built.preparedBy || personName(user, user?.username || ''),
    date: now,
    cover: isTrue(query.cover, definition.cover !== false),
    sections,
    sheets: built.sheets || [],
    formats: formatsOf(definition),
    options: { record, period: period ? { key: period.key, from: period.fromYmd, to: period.toYmd, label: period.label } : null, filters, values: chosen.values, sections: optional },
    periodMode: definition.period === 'day' ? 'day' : definition.period ? 'range' : 'none',
    fileName: `SMaRT_${fileName(built.fileName || definition.title, period ? period.fileTag : ymd(now))}`
  };
};

const renderReport = async (report, format) => {
  if (!report.formats.includes(format)) {
    throw new ReportError(400, `This report is available as ${report.formats.map((f) => FORMATS[f].label).join(', ')}.`);
  }
  let buffer;
  if (format === 'xlsx') buffer = await renderXlsx(report);
  else {
    const layout = await renderPdf(report);
    buffer = format === 'pdf' ? layout.buffer : await renderDocx(report, layout);
  }
  return { buffer, mime: FORMATS[format].mime, fileName: `${report.fileName}.${FORMATS[format].extension}` };
};

/** Everything the report dialog shows: the pages as PDF and the first rows of each sheet. */
const previewReport = async (report) => {
  const { buffer, pages } = await renderPdf(report);
  return {
    id: report.id,
    title: report.title,
    formats: report.formats.map((value) => ({ value, label: FORMATS[value].label })),
    record: report.options.record,
    period_mode: report.periodMode,
    periods: PERIODS,
    period: report.options.period,
    filters: report.options.filters.map((f) => ({ ...f, value: report.options.values[f.key] || '' })),
    sections: report.options.sections,
    cover: report.cover,
    pages,
    pdf: buffer.toString('base64'),
    sheets: report.sheets.map((sheet) => ({
      name: sheet.name,
      total: sheet.rows.length,
      columns: sheet.columns.map((c) => ({ label: c.label, type: c.type || 'text' })),
      rows: sheet.rows.slice(0, PREVIEW_ROWS).map((row) => sheet.columns.map((c) => {
        const value = formatValue(row[c.key], c.type, c.decimals);
        return value === '–' ? '' : value;
      }))
    }))
  };
};

module.exports = { FORMATS, ReportError, listReports, buildReport, renderReport, previewReport };
