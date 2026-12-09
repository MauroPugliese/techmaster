// =============================================================================
// services/test-place-schedule-parser.service.js
// Parses German Test Place Excel (.xlsx) & CSV (.csv) planning workbooks and
// translates all labels, weekdays, calendar weeks, and statuses to English.
// =============================================================================
'use strict';

const ExcelJS = require('exceljs');

const GERMAN_WEEKDAY_TO_EN = Object.freeze({
  montag:    { label: 'Monday',    jsDay: 1 },
  monday:    { label: 'Monday',    jsDay: 1 },
  mo:        { label: 'Monday',    jsDay: 1 },
  dienstag:  { label: 'Tuesday',   jsDay: 2 },
  tuesday:   { label: 'Tuesday',   jsDay: 2 },
  di:        { label: 'Tuesday',   jsDay: 2 },
  mittwoch:  { label: 'Wednesday', jsDay: 3 },
  wednesday: { label: 'Wednesday', jsDay: 3 },
  mi:        { label: 'Wednesday', jsDay: 3 },
  donnerstag:{ label: 'Thursday',  jsDay: 4 },
  thursday:  { label: 'Thursday',  jsDay: 4 },
  do:        { label: 'Thursday',  jsDay: 4 },
  freitag:   { label: 'Friday',    jsDay: 5 },
  friday:    { label: 'Friday',    jsDay: 5 },
  fr:        { label: 'Friday',    jsDay: 5 },
  samstag:   { label: 'Saturday',  jsDay: 6 },
  saturday:  { label: 'Saturday',  jsDay: 6 },
  sa:        { label: 'Saturday',  jsDay: 6 },
  sonntag:   { label: 'Sunday',    jsDay: 0 },
  sunday:    { label: 'Sunday',    jsDay: 0 },
  so:        { label: 'Sunday',    jsDay: 0 }
});

const STATUS_LABELS_EN = Object.freeze({
  SCHEDULED:  'Scheduled',
  NO_TESTING: 'No Testing',
  VACATION:   'Vacation',
  ABSENT:     'Absent',
  HOLIDAY:    'Public Holiday'
});

const DAY_OF_WEEK_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function detectStatusFromText(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (/\b(urlaub|vacation|holiday\s*leave|annual\s*leave)\b/i.test(s)) return 'VACATION';
  if (/\b(abwesend|absent|krank|sick)\b/i.test(s)) return 'ABSENT';
  if (/\b(keine\s*testung|no\s*testing|kein\s*test)\b/i.test(s)) return 'NO_TESTING';
  if (/\b(feiertag|public\s*holiday)\b/i.test(s)) return 'HOLIDAY';
  return null;
}

function normalizeWeekdayInfo(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (!key) return null;
  return GERMAN_WEEKDAY_TO_EN[key] || null;
}

function toIsoDateUtc(year, month1Based, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month1Based) || !Number.isInteger(day)) return null;
  if (year < 1990 || year > 2100 || month1Based < 1 || month1Based > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month1Based - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month1Based - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month1Based).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getIsoWeekdayUtc(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCDay();
}

function excelSerialToIso(serial) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 20000 || n > 90000) return null;
  // Excel epoch starts 1899-12-30 (accounting for 1900 leap-year bug)
  const utcMs = Date.UTC(1899, 11, 30) + Math.round(n) * 86400000;
  const d = new Date(utcMs);
  return toIsoDateUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function unwrapCellValue(val) {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val;
  if (typeof val !== 'object') return val;
  if (val.result !== undefined) return unwrapCellValue(val.result);
  if (Array.isArray(val.richText)) {
    return val.richText.map(rt => rt?.text || '').join('');
  }
  if (val.text !== undefined) return val.text;
  if (val.error !== undefined) return null;
  return null;
}

function extractDateIso(rawVal) {
  const val = unwrapCellValue(rawVal);
  if (val === null || val === undefined || val === '') return null;

  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return toIsoDateUtc(val.getUTCFullYear(), val.getUTCMonth() + 1, val.getUTCDate());
  }

  if (typeof val === 'number') {
    return excelSerialToIso(val);
  }

  const s = String(val).trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) {
    return toIsoDateUtc(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  // DD.MM.YYYY or D.M.YYYY (German Excel format)
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
  if (m) {
    return toIsoDateUtc(Number(m[3]), Number(m[2]), Number(m[1]));
  }

  // DD/MM/YYYY
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    return toIsoDateUtc(Number(m[3]), Number(m[2]), Number(m[1]));
  }

  return null;
}

function cellText(rawVal) {
  const val = unwrapCellValue(rawVal);
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return extractDateIso(val) || '';
  return String(val).trim();
}

function parseSubjectCount(rawVal) {
  const val = unwrapCellValue(rawVal);
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0) return 0;
    return Math.min(999, Math.round(val));
  }
  const s = String(val).trim();
  if (!s) return 0;
  if (/^\d+(?:[.,]\d+)?$/.test(s)) {
    const num = Number(s.replace(',', '.'));
    return Number.isFinite(num) && num >= 0 ? Math.min(999, Math.round(num)) : 0;
  }
  return 0;
}

function extractFillKey(cell) {
  const fill = cell?.fill;
  if (!fill || fill.type !== 'pattern' || fill.pattern === 'none') return null;
  const fg = fill.fgColor;
  if (!fg) return null;
  if (fg.argb) {
    const up = String(fg.argb).toUpperCase();
    // Ignore default transparent/white fills
    if (up === '00000000' || up === 'FFFFFFFF' || up === 'FF000000' && fill.pattern === 'none') {
      return null;
    }
    if (up === 'FFFFFFFF') return null;
    return `argb:${up}`;
  }
  if (fg.theme !== undefined) {
    const tint = fg.tint !== undefined ? Math.round(Number(fg.tint) * 1000) / 1000 : 0;
    // Theme 0 with tint 0 is usually white background
    if (Number(fg.theme) === 0 && tint === 0) return null;
    return `theme:${fg.theme}:${tint}`;
  }
  if (fg.indexed !== undefined) {
    return `idx:${fg.indexed}`;
  }
  return null;
}

function parseCsvRows(text) {
  const cleanText = String(text || '').replace(/^\uFEFF/, '');
  const lines = cleanText.split(/\r\n|\n|\r/);
  // Auto-detect delimiter between ',' and ';' on the richest early line
  let commaScore = 0;
  let semiScore = 0;
  for (const line of lines.slice(0, 15)) {
    commaScore += (line.match(/,/g) || []).length;
    semiScore += (line.match(/;/g) || []).length;
  }
  const delimiter = semiScore > commaScore ? ';' : ',';

  const grid = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push({ value: field.trim(), fillKey: null });
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleanText[i + 1] === '\n') i++;
      row.push({ value: field.trim(), fillKey: null });
      grid.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push({ value: field.trim(), fillKey: null });
    grid.push(row);
  }

  return grid;
}

function buildEnglishNotes({ full_test_subjects, jtac_subjects, ffd_subjects, rpa_subjects, wsop_subjects, day_status }) {
  const parts = [];
  if (full_test_subjects > 0) {
    parts.push(`${full_test_subjects} Full Test ${full_test_subjects === 1 ? 'subject' : 'subjects'} (all tests)`);
  }
  if (jtac_subjects > 0) {
    parts.push(`${jtac_subjects} JTAC ${jtac_subjects === 1 ? 'subject' : 'subjects'} (2 tests)`);
  }
  if (ffd_subjects > 0) parts.push(`${ffd_subjects} FFD`);
  if (rpa_subjects > 0) parts.push(`${rpa_subjects} RPA`);
  if (wsop_subjects > 0) parts.push(`${wsop_subjects} WSOp`);
  if (parts.length > 0) return parts.join(' · ');
  return STATUS_LABELS_EN[day_status] || 'No Testing';
}

function buildLegendColorMap(grid) {
  const legendMap = new Map();
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r] || [];
    for (let c = 0; c < row.length; c++) {
      const cell = row[c];
      if (!cell) continue;
      const status = detectStatusFromText(cellText(cell.value));
      if (!status) continue;
      if (cell.fillKey && !legendMap.has(cell.fillKey)) {
        legendMap.set(cell.fillKey, status);
      }
      // Also check immediate left/right cell in case color swatch is adjacent to legend text
      const prev = c > 0 ? row[c - 1] : null;
      if (prev?.fillKey && !cellText(prev.value) && !legendMap.has(prev.fillKey)) {
        legendMap.set(prev.fillKey, status);
      }
    }
  }
  return legendMap;
}

function findCalendarWeekAbove(grid, headerRow, metricCol) {
  const minR = Math.max(0, headerRow - 3);
  const minC = Math.max(0, metricCol - 2);
  const maxC = metricCol + 3;
  for (let r = headerRow - 1; r >= minR; r--) {
    const row = grid[r] || [];
    for (let c = minC; c <= maxC; c++) {
      const txt = cellText(row[c]?.value);
      if (!txt) continue;
      const m = /^(\d{1,2})\s*\.?\s*(?:KW|W|Week)\b/i.exec(txt);
      if (m) {
        const kw = Number(m[1]);
        if (kw >= 1 && kw <= 53) return kw;
      }
    }
  }
  return null;
}

function maybeFixBlockYearTypos(blockEntries, calendarWeek, warnings, autoFixYearTypos) {
  const yearCounts = new Map();
  for (const e of blockEntries) {
    const y = Number(e.plan_date.slice(0, 4));
    yearCounts.set(y, (yearCounts.get(y) || 0) + 1);
  }
  if (yearCounts.size <= 1) return;

  // Determine majority year in this week block
  let majorityYear = null;
  let majorityCount = 0;
  for (const [yr, cnt] of yearCounts.entries()) {
    if (cnt > majorityCount) {
      majorityYear = yr;
      majorityCount = cnt;
    }
  }
  if (!majorityYear) return;

  // Reference timestamp of first row matching majority year
  const anchor = blockEntries.find(e => Number(e.plan_date.slice(0, 4)) === majorityYear);
  const anchorMs = anchor ? Date.parse(`${anchor.plan_date}T00:00:00Z`) : null;

  for (const e of blockEntries) {
    const yr = Number(e.plan_date.slice(0, 4));
    if (yr === majorityYear) continue;

    const candidateIso = `${majorityYear}${e.plan_date.slice(4)}`;
    const candidateMs = Date.parse(`${candidateIso}T00:00:00Z`);
    if (Number.isNaN(candidateMs)) continue;

    const withinSameWeek = anchorMs === null || Math.abs(candidateMs - anchorMs) <= 6 * 86400000;
    const expectedJsDay = e.weekday_js;
    const candidateJsDay = getIsoWeekdayUtc(candidateIso);
    const weekdayMatches = expectedJsDay === null || candidateJsDay === expectedJsDay;

    if (withinSameWeek && weekdayMatches) {
      const originalDate = e.plan_date;
      if (autoFixYearTypos) {
        e.original_date = originalDate;
        e.plan_date = candidateIso;
        e.date_corrected = true;
        warnings.push(
          `Week ${calendarWeek || '?'}: Corrected likely year typo "${originalDate}" (${e.weekday_en || 'day'}) to "${candidateIso}".`
        );
      } else {
        warnings.push(
          `Week ${calendarWeek || '?'}: Detected unusual year on "${originalDate}" (${e.weekday_en || 'day'}); expected "${candidateIso}".`
        );
      }
    }
  }
}

function parseWorksheetGrid(grid, sheetName, warnings, { autoFixYearTypos = true } = {}) {
  const legendColorMap = buildLegendColorMap(grid);
  const parsed = [];
  let skippedEmptyRows = 0;
  let blockCount = 0;

  for (let r = 0; r < grid.length; r++) {
    const row = grid[r] || [];
    for (let c = 0; c < row.length; c++) {
      const headerTxt = cellText(row[c]?.value).toLowerCase();
      if (headerTxt !== 'flgdst') continue;

      // Require at least date/weekday column space on the left (dateCol = c - 2, weekdayCol = c - 1)
      if (c < 2) continue;

      blockCount++;
      const dateCol = c - 2;
      const weekdayCol = c - 1;

      const metricCols = {
        flgdst: c,
        ffd: null,
        rpa: null,
        jtac: null,
        wsop: null
      };

      for (let mc = c + 1; mc <= Math.min(row.length - 1, c + 6); mc++) {
        const mTxt = cellText(row[mc]?.value).toLowerCase();
        if (mTxt === 'ffd') metricCols.ffd = mc;
        else if (mTxt === 'rpa') metricCols.rpa = mc;
        else if (mTxt === 'jtac') metricCols.jtac = mc;
        else if (mTxt === 'wsop') metricCols.wsop = mc;
        else if (mTxt === 'flgdst') break;
      }

      const calendarWeek = findCalendarWeekAbove(grid, r, c);
      const blockEntries = [];

      for (let dr = r + 1; dr <= Math.min(grid.length - 1, r + 7); dr++) {
        const dRow = grid[dr] || [];
        const flgHeaderCheck = cellText(dRow[c]?.value).toLowerCase();
        if (flgHeaderCheck === 'flgdst') break;

        const dateCell = dRow[dateCol];
        const weekdayCell = dRow[weekdayCol];
        const rawDateStr = cellText(dateCell?.value);
        const rawWeekdayStr = cellText(weekdayCell?.value);

        // Stop if we ran into the next KW header or legend block inside dateCol
        if (/^(\d{1,2})\s*\.?\s*KW\b/i.test(rawDateStr) || detectStatusFromText(rawDateStr)) {
          break;
        }

        const weekdayInfo = normalizeWeekdayInfo(rawWeekdayStr);
        const planDate = extractDateIso(dateCell?.value);

        const flgVal = parseSubjectCount(dRow[metricCols.flgdst]?.value);
        const ffdVal = metricCols.ffd !== null ? parseSubjectCount(dRow[metricCols.ffd]?.value) : 0;
        const rpaVal = metricCols.rpa !== null ? parseSubjectCount(dRow[metricCols.rpa]?.value) : 0;
        const jtacVal = metricCols.jtac !== null ? parseSubjectCount(dRow[metricCols.jtac]?.value) : 0;
        const wsopVal = metricCols.wsop !== null ? parseSubjectCount(dRow[metricCols.wsop]?.value) : 0;

        // Completely blank row in this block ends the block
        const hasAnyBlockContent = Boolean(
          rawDateStr || rawWeekdayStr || flgVal || ffdVal || rpaVal || jtacVal || wsopVal
        );
        if (!hasAnyBlockContent) {
          break;
        }

        if (!planDate) {
          if (weekdayInfo || flgVal || jtacVal || ffdVal || rpaVal || wsopVal) {
            skippedEmptyRows++;
          }
          continue;
        }

        // Detect status from row text OR legend fill colors
        let detectedStatus = null;
        for (const checkCol of [dateCol, weekdayCol, metricCols.flgdst, metricCols.jtac]) {
          if (checkCol === null || checkCol === undefined) continue;
          const cellObj = dRow[checkCol];
          if (!cellObj) continue;
          detectedStatus = detectStatusFromText(cellText(cellObj.value));
          if (detectedStatus) break;
          if (cellObj.fillKey && legendColorMap.has(cellObj.fillKey)) {
            detectedStatus = legendColorMap.get(cellObj.fillKey);
            break;
          }
        }

        const totalSubjects = flgVal + jtacVal + ffdVal + rpaVal + wsopVal;
        const dayStatus = totalSubjects > 0
          ? 'SCHEDULED'
          : (detectedStatus || 'NO_TESTING');

        const entry = {
          plan_date: planDate,
          original_date: planDate,
          date_corrected: false,
          calendar_week: calendarWeek,
          weekday_en: weekdayInfo?.label || null,
          weekday_js: weekdayInfo?.jsDay ?? null,
          full_test_subjects: flgVal,
          jtac_subjects: jtacVal,
          ffd_subjects: ffdVal,
          rpa_subjects: rpaVal,
          wsop_subjects: wsopVal,
          total_subjects: totalSubjects,
          day_status: dayStatus,
          day_status_label: STATUS_LABELS_EN[dayStatus] || 'No Testing',
          sheet_name: sheetName
        };

        blockEntries.push(entry);
      }

      if (blockEntries.length > 0) {
        maybeFixBlockYearTypos(blockEntries, calendarWeek, warnings, autoFixYearTypos);
        for (const e of blockEntries) {
          // Ensure weekday_en matches the resolved date
          const resolvedDow = getIsoWeekdayUtc(e.plan_date);
          if (resolvedDow !== null) {
            e.weekday_en = DAY_OF_WEEK_EN[resolvedDow];
          }
          e.notes = buildEnglishNotes(e);
          delete e.weekday_js;
          delete e.sheet_name;
          parsed.push(e);
        }
      }
    }
  }

  return { parsed, skippedEmptyRows, blockCount };
}

function mergeParsedEntries(allParsed, warnings) {
  const byDate = new Map();
  for (const item of allParsed) {
    const existing = byDate.get(item.plan_date);
    if (!existing) {
      byDate.set(item.plan_date, item);
      continue;
    }

    const sameCounts =
      existing.full_test_subjects === item.full_test_subjects &&
      existing.jtac_subjects === item.jtac_subjects &&
      existing.day_status === item.day_status;

    if (!sameCounts) {
      const existingScore = existing.total_subjects + (existing.day_status !== 'NO_TESTING' ? 1 : 0);
      const nextScore = item.total_subjects + (item.day_status !== 'NO_TESTING' ? 1 : 0);
      if (nextScore > existingScore) {
        warnings.push(`Duplicate date ${item.plan_date}: kept the entry with scheduled activity (${item.notes}).`);
        byDate.set(item.plan_date, item);
      } else {
        warnings.push(`Duplicate date ${item.plan_date}: kept first entry (${existing.notes}).`);
      }
    }
  }

  return [...byDate.values()].sort((a, b) => a.plan_date.localeCompare(b.plan_date));
}

function summarizePlanEntries(entries) {
  const yearsSet = new Set();
  let activeDays = 0;
  let scheduledFullDays = 0;
  let scheduledJtacDays = 0;
  let noTestingDays = 0;
  let vacationDays = 0;
  let absentDays = 0;
  let totalFullSubjects = 0;
  let totalJtacSubjects = 0;
  let maxFullPerDay = 0;
  let maxJtacPerDay = 0;
  let maxTotalPerDay = 0;

  for (const e of entries) {
    const yr = Number(String(e.plan_date).slice(0, 4));
    if (yr) yearsSet.add(yr);

    const full = Number(e.full_test_subjects) || 0;
    const jtac = Number(e.jtac_subjects) || 0;
    const dayTotal = full + jtac + (Number(e.ffd_subjects) || 0) + (Number(e.rpa_subjects) || 0) + (Number(e.wsop_subjects) || 0);

    totalFullSubjects += full;
    totalJtacSubjects += jtac;
    if (full > 0) scheduledFullDays++;
    if (jtac > 0) scheduledJtacDays++;
    if (full > maxFullPerDay) maxFullPerDay = full;
    if (jtac > maxJtacPerDay) maxJtacPerDay = jtac;
    if (dayTotal > maxTotalPerDay) maxTotalPerDay = dayTotal;

    if (dayTotal > 0 || e.day_status === 'SCHEDULED') {
      activeDays++;
    } else if (e.day_status === 'VACATION') {
      vacationDays++;
    } else if (e.day_status === 'ABSENT') {
      absentDays++;
    } else {
      noTestingDays++;
    }
  }

  return {
    total_days: entries.length,
    active_days: activeDays,
    scheduled_full_days: scheduledFullDays,
    scheduled_jtac_days: scheduledJtacDays,
    no_testing_days: noTestingDays,
    vacation_days: vacationDays,
    absent_days: absentDays,
    total_full_test_subjects: totalFullSubjects,
    total_jtac_subjects: totalJtacSubjects,
    max_full_per_day: maxFullPerDay,
    max_jtac_per_day: maxJtacPerDay,
    max_subjects_per_day: maxTotalPerDay,
    date_from: entries[0]?.plan_date || null,
    date_to: entries[entries.length - 1]?.plan_date || null,
    years: [...yearsSet].sort((a, b) => a - b)
  };
}

function sheetToGrid(worksheet) {
  const rowCount = worksheet.rowCount || 0;
  const colCount = worksheet.columnCount || 0;
  const grid = [];
  for (let r = 1; r <= rowCount; r++) {
    const wsRow = worksheet.getRow(r);
    const outRow = [];
    for (let c = 1; c <= colCount; c++) {
      const cell = wsRow.getCell(c);
      outRow.push({
        value: cell.value,
        fillKey: extractFillKey(cell)
      });
    }
    grid.push(outRow);
  }
  return grid;
}

async function parseTestPlaceScheduleBuffer(buffer, filename = 'schedule.xlsx', { autoFixYearTypos = true } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { error: 'Uploaded file is empty.' };
  }

  const lowerName = String(filename || '').toLowerCase();
  if (lowerName.endsWith('.xls')) {
    return { error: 'Legacy .xls binary format is not supported. Please save the workbook as .xlsx or .csv and re-upload.' };
  }

  const warnings = [];
  const allParsed = [];
  let totalSkippedEmptyRows = 0;
  let totalBlocks = 0;
  let sheetsScanned = 0;

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    const grid = parseCsvRows(buffer.toString('utf8'));
    sheetsScanned = 1;
    const res = parseWorksheetGrid(grid, 'CSV', warnings, { autoFixYearTypos });
    allParsed.push(...res.parsed);
    totalSkippedEmptyRows += res.skippedEmptyRows;
    totalBlocks += res.blockCount;
  } else {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer);
    } catch (err) {
      return { error: `Unable to read Excel (.xlsx) workbook: ${err.message}` };
    }

    if (!workbook.worksheets || workbook.worksheets.length === 0) {
      return { error: 'Workbook contains no worksheets.' };
    }

    for (const ws of workbook.worksheets) {
      sheetsScanned++;
      const grid = sheetToGrid(ws);
      const res = parseWorksheetGrid(grid, ws.name, warnings, { autoFixYearTypos });
      allParsed.push(...res.parsed);
      totalSkippedEmptyRows += res.skippedEmptyRows;
      totalBlocks += res.blockCount;
    }
  }

  if (totalBlocks === 0) {
    return {
      error: 'No valid schedule blocks found. Expected weekly German schedule headers (KW / FlgDst / FFD / RPA / JTAC / WSOp).'
    };
  }

  const entries = mergeParsedEntries(allParsed, warnings);
  if (entries.length === 0) {
    return {
      error: 'Schedule headers were detected, but no valid dated rows were found.'
    };
  }

  return {
    entries,
    warnings,
    summary: {
      ...summarizePlanEntries(entries),
      sheets_scanned: sheetsScanned,
      blocks_detected: totalBlocks,
      skipped_empty_rows: totalSkippedEmptyRows
    }
  };
}

module.exports = {
  STATUS_LABELS_EN,
  DAY_OF_WEEK_EN,
  parseTestPlaceScheduleBuffer,
  summarizePlanEntries,
  extractDateIso,
  detectStatusFromText,
  normalizeWeekdayInfo
};
