// =============================================================================
// reports/render/pdf.js — Draws a report as PDF in the layout of the official template
// =============================================================================

const PDFDocument = require('pdfkit');
const { COLORS, SERIES_COLORS, PAGE, LINE, TYPE, COMPANY_NOTICE } = require('../theme');
const { fmtLongDate, formatValue } = require('../format');
const { cellRuns, totalCells, staysTogether, cardParagraphs, cardFractions } = require('../document');
const { TextLayout } = require('./text-layout');
const { fitColumns, rowPadding, CELL_MARGIN } = require('./table-widths');
const { chartTicks, showsValues } = require('./chart-scale');

/** Line around the cells. Word adds it to the height of every row, so the pages here must do the same. */
const BORDER = 0.5;

/** Where a page is full. Word needs a little more room than this file, so a page that is full here also fits there. */
const PAGE_END = PAGE.bodyBottom - 12;

/** The CAE logo of the template (576 x 216.4 units). */
const LOGO = 'M473.221 42.778 473.221 87.8245 563.165 87.8245 563.165 127.856 473.221 127.856 473.221 173.568 576 173.568 576 213.592 428.329 213.592 428.329 2.75308 576 2.75308 576 42.778 473.221 42.778ZM108.684 216.383C143.508 216.383 175.498 201.828 195.391 174.044L161.319 147.079C151.294 161.85 133.822 175.011 109.892 175.011 74.3441 175.011 46.4982 145.6 46.4982 108.191 46.4982 70.7825 74.3441 41.3716 109.892 41.3716 133.822 41.3716 151.294 54.5326 161.319 69.3042L195.391 42.3388C175.498 14.5551 143.508 0 108.684 0 49.6408 0 0 47.983 0 108.191 0 168.4 49.6408 216.383 108.684 216.383ZM325.943 2.75308 279.324 2.75312 361.397 213.592 408.388 213.592 325.943 2.75308ZM341.25 165.199 262.555 165.199 243.627 213.592 197.118 213.592 245.262 89.224 341.25 165.199Z';
const LOGO_WIDTH = 576;

const AXIS_TEXT = '#1436C9';
const GRID_LINE = '#C3CCF9';
const TOC_RIGHT = PAGE.left + 467.5;

class PdfRenderer {
  constructor(report) {
    this.report = report;
    this.doc = new PDFDocument({
      size: 'LETTER',
      margin: 0,
      bufferPages: true,
      autoFirstPage: false,
      lang: 'en',
      info: { Title: report.title, Author: report.preparedBy || 'SMaRT Platform', Subject: report.subtitle || '', Creator: 'SMaRT Platform' }
    });
    this.textLayout = new TextLayout(this.doc);
    this.page = 0;
    this.y = PAGE.top;
    this.after = 0;
    this.atTop = true;
    this.anchors = {};
    this.pageStarts = new Set(); // titles that begin a page, for Word to do the same
    this.references = [];
    this.columnWidths = new Map();
    this.grids = new Map();
  }

  // ── Pages ────────────────────────────────────────────────────────────────────

  addPage() {
    this.doc.addPage();
    this.page += 1;
    this.y = PAGE.top;
    this.after = 0;
    this.atTop = true;
  }

  /** Space between two blocks is the larger of the two, as Word does. */
  gap(before) {
    return this.atTop ? 0 : Math.max(this.after, before);
  }

  /** Moves to the position of the next block, on a new page when `height` does not fit. */
  place(before, height) {
    if (!this.atTop && this.y + this.gap(before) + height > PAGE_END) this.addPage();
    this.y += this.gap(before);
    this.atTop = false;
    this.after = 0;
  }

  drawLogo(x, y, width, color = COLORS.navy) {
    this.doc.save().translate(x, y).scale(width / LOGO_WIDTH).path(LOGO).fill(color).restore();
  }

  drawText(runs, x, top, width, size, { color = COLORS.text, align = 'left', lineHeight = size * LINE } = {}) {
    const lines = this.textLayout.lines(runs, width, size);
    lines.forEach((line, i) => this.textLayout.drawLine(line, x, top + i * lineHeight, width, { size, lineHeight, color, align }));
    return lines.length * lineHeight;
  }

  // ── Cover, contents and footers ──────────────────────────────────────────────

  drawCover() {
    const { report } = this;
    this.addPage();
    this.drawLogo(PAGE.width - PAGE.right - 173.3, 124, 173.3);
    const write = (value, center, size, lineHeight) => {
      const height = this.drawText([{ text: value }], PAGE.left, center - lineHeight / 2, PAGE.bodyWidth, size, {
        color: COLORS.navy, align: 'right', lineHeight
      });
      return center + height - lineHeight;
    };
    let center = write(report.title, 332, TYPE.coverTitle, TYPE.coverTitleLine);
    if (report.subtitle) center = write(report.subtitle, center + 62, TYPE.coverSubtitle, 23);
    if (report.preparedBy) center = write(`Prepared by ${report.preparedBy}`, center + 50, TYPE.coverDetail, 18);
    write(fmtLongDate(report.date), center + 48, TYPE.coverDetail, 18);
  }

  /** Title block of a report printed without the cover page. */
  drawTitleBlock() {
    const { report } = this;
    this.drawLogo(PAGE.width - PAGE.right - 86, 50, 86);
    const height = this.drawText([{ text: report.title }], PAGE.left, this.y, PAGE.bodyWidth, 22, { color: COLORS.navy });
    this.y += height;
    const details = [report.subtitle, report.preparedBy ? `Prepared by ${report.preparedBy}` : ''].filter(Boolean).join('  |  ');
    if (details) this.y += 4 + this.drawText([{ text: details }], PAGE.left, this.y + 4, PAGE.bodyWidth, TYPE.body, { color: COLORS.navy });
    this.after = 14;
    this.atTop = false;
  }

  contentsEntries() {
    return this.report.sections.flatMap((section) => [
      { id: section.id, text: section.title, level: 1 },
      ...section.blocks.filter((b) => b.type === 'heading').map((b) => ({ id: b.id, text: b.text, level: 2 }))
    ]);
  }

  /** Contents pages are laid out first, and their page numbers are written at the end. */
  drawContents() {
    this.addPage();
    this.y = 153;
    this.drawText([{ text: 'Table of Contents' }], PAGE.left, this.y, PAGE.bodyWidth, TYPE.section, { color: COLORS.navy });
    this.y += TYPE.section * LINE + 24;
    let first = true;
    for (const entry of this.contentsEntries()) {
      const main = entry.level === 1;
      const size = main ? TYPE.heading : TYPE.body;
      const x = PAGE.left + (main ? 0 : 14.4);
      const lineHeight = size * LINE;
      const width = TOC_RIGHT - x - 34;
      const lines = this.textLayout.lines([{ text: main ? entry.text.toUpperCase() : entry.text }], width, size);
      if (!first) this.y += 6;
      if (this.y + lines.length * lineHeight > PAGE_END) this.addPage();
      first = false;
      const color = main ? COLORS.navy : COLORS.text;
      lines.forEach((line, i) => this.textLayout.drawLine(line, x, this.y + i * lineHeight, width, { size, lineHeight, color }));
      const top = this.y + (lines.length - 1) * lineHeight;
      this.doc.goTo(x, this.y, TOC_RIGHT - x, lines.length * lineHeight, entry.id);
      this.references.push({ id: entry.id, page: this.page, dotsFrom: x + lines[lines.length - 1].width, right: TOC_RIGHT, top, size, lineHeight, color });
      this.y += lines.length * lineHeight;
    }
  }

  drawReferences() {
    for (const ref of this.references) {
      const number = String(this.anchors[ref.id] || '');
      this.doc.switchToPage(ref.page - 1);
      const width = this.textLayout.widthOf(number, 'regular', ref.size);
      if (ref.dotsFrom !== undefined) {
        const dot = this.textLayout.widthOf('.', 'regular', ref.size);
        const count = Math.max(0, Math.floor((ref.right - width - ref.dotsFrom - 2) / dot));
        const dots = '.'.repeat(count);
        this.drawText([{ text: dots }], ref.right - width - count * dot - 1, ref.top, count * dot + 5, ref.size, { color: ref.color, lineHeight: ref.lineHeight });
      }
      this.drawText([{ text: number }], ref.right - width, ref.top, width + 1, ref.size, { color: ref.color, lineHeight: ref.lineHeight });
    }
  }

  drawFooters(hasCover) {
    const total = this.page;
    const line = TYPE.footer * 1.149;
    const pageLine = TYPE.tiny * 1.149;
    for (let i = 0; i < total; i += 1) {
      this.doc.switchToPage(i);
      this.drawText([{ text: `Publication date: ${fmtLongDate(this.report.date)}` }], PAGE.left, 737.2, 300, TYPE.footer, { lineHeight: line });
      this.drawText([{ text: COMPANY_NOTICE }], PAGE.left, 747.6, 300, TYPE.footer, { lineHeight: line });
      this.doc.rect(0, 783.4, PAGE.width, PAGE.height - 783.4).fill(COLORS.navy);
      if (hasCover && i === 0) continue;
      const pageOf = [{ text: 'Page ' }, { text: String(i + 1), bold: true }, { text: ' of ' }, { text: String(total), bold: true }];
      this.drawText(pageOf, 380, 744.4, 112.8, TYPE.tiny, { align: 'right', lineHeight: pageLine, color: COLORS.navy });
      this.doc.moveTo(513.4, 741.2).lineTo(513.4, 756.9).lineWidth(0.5).strokeColor(COLORS.blue).stroke();
      this.drawLogo(526.9, 741.3, 41.7);
    }
  }

  // ── Blocks ───────────────────────────────────────────────────────────────────

  /** A short sentence before a table, a chart or cards belongs to it. */
  introduces(block, next) {
    return block?.type === 'text' && ['table', 'chart', 'cards'].includes(next?.type) && (next.rows || next.items || next.labels).length > 0
      && this.textLayout.lines(block.runs, PAGE.bodyWidth, TYPE.body).length <= 2;
  }

  /** Height that must stay together with the title above a block. */
  startHeight(blocks, index) {
    const block = blocks[index];
    if (!block) return 0;
    if (this.introduces(block, blocks[index + 1])) return 36 + this.startHeight(blocks, index + 1);
    switch (block.type) {
      case 'heading':
      case 'subheading': return TYPE.heading * LINE + 14 + this.startHeight(blocks, index + 1);
      case 'chart': return block.height;
      case 'table': return block.rows.length ? this.gridStart(this.tableGrid(block)) : 26;
      case 'attention': return block.points.length ? this.gridStart(this.attentionGrid(block)) : 26;
      case 'cards': return block.items.length ? Math.min(this.cardHeight(block, block.items[0], 0), 330) : 20;
      default: return 26;
    }
  }

  drawHeadingText(value, size, before, after, runsStyle, following) {
    const lineHeight = size * LINE;
    const height = this.textLayout.lines([{ text: value, ...runsStyle }], PAGE.bodyWidth, size).length * lineHeight;
    this.place(before, height + after + following);
    this.drawText([{ text: value, ...runsStyle }], PAGE.left, this.y, PAGE.bodyWidth, size, { color: COLORS.navy });
    this.y += height;
    this.after = after;
  }

  /** Remembers where a title is. `from` is the page before it was drawn. */
  mark(id, from) {
    this.anchors[id] = this.page;
    if (this.page > from) this.pageStarts.add(id);
    this.doc.addNamedDestination(id, 'XYZ', 0, Math.max(0, this.y - 40), null);
  }

  drawSection(section) {
    const from = this.page;
    if (section.newPage && !this.atTop) this.addPage();
    this.drawHeadingText(section.title, TYPE.section, 24, 8, {}, this.startHeight(section.blocks, 0));
    this.mark(section.id, from);
    this.doc.outline.addItem(this.textLayout.safe(section.title));
    section.blocks.forEach((_, i) => this.drawBlock(section.blocks, i));
  }

  drawBlock(blocks, index) {
    const block = blocks[index];
    const following = this.startHeight(blocks, index + 1);
    const from = this.page;
    switch (block.type) {
      case 'heading':
        this.drawHeadingText(block.text, TYPE.heading, 14, 8, { bold: true }, following);
        this.mark(block.id, from);
        return;
      case 'subheading':
        this.drawHeadingText(block.text, TYPE.subheading, 12, 6, { bold: true }, following);
        return;
      case 'text': this.drawParagraph(block.runs, { align: 'justify', following: this.introduces(block, blocks[index + 1]) ? following + 8 : 0 }); return;
      case 'quote': this.drawParagraph(block.runs.map((r) => ({ ...r, italic: true })), { indent: 18 }); return;
      case 'list': this.drawList(block); return;
      case 'code': this.drawCode(block); return;
      case 'facts': this.drawFacts(block); return;
      case 'table': this.drawTable(block); return;
      case 'attention': this.drawAttention(block); return;
      case 'chart': this.drawChart(block); return;
      case 'cards': this.drawCards(block); return;
      default: throw new Error(`Unknown report block: ${block.type}`);
    }
  }

  /** Text that can continue on the next page, never leaving a single line behind. */
  drawParagraph(runs, { align = 'left', indent = 0, marker = null, before = 6, after = 6, size = TYPE.body, following = 0 } = {}) {
    const lineHeight = size * LINE;
    const x = PAGE.left + indent;
    const width = PAGE.bodyWidth - indent;
    const lines = this.textLayout.lines(runs, width, size);
    this.place(before, Math.min(lines.length, lines.length === 3 ? 3 : 2) * lineHeight + following);
    if (marker) this.drawText([{ text: marker }], x - 16, this.y, 16, size);
    lines.forEach((line, i) => {
      const left = lines.length - i;
      if (this.y + lineHeight > PAGE_END || (left === 2 && this.y + 2 * lineHeight > PAGE_END)) this.addPage();
      this.atTop = false;
      this.textLayout.drawLine(line, x, this.y, width, { size, lineHeight, color: COLORS.text, align });
      this.y += lineHeight;
    });
    this.after = after;
  }

  drawList(block) {
    block.items.forEach((runs, i) => {
      this.drawParagraph(runs, { indent: 30, marker: block.ordered ? `${i + 1}.` : '•', before: i ? 3 : 6, after: i === block.items.length - 1 ? 6 : 3 });
    });
  }

  drawCode(block) {
    const size = TYPE.small;
    const lineHeight = size * LINE;
    const width = PAGE.bodyWidth - 16;
    const lines = block.text.split('\n').flatMap((row) => this.textLayout.lines([{ text: row.replace(/^ +/, (s) => '\u00a0'.repeat(s.length)) }], width, size));
    this.place(6, Math.min(lines.length, 3) * lineHeight + 10);
    let start = 0;
    while (start < lines.length) {
      const fit = Math.max(1, Math.floor((PAGE_END - this.y - 10) / lineHeight));
      const part = lines.slice(start, start + fit);
      const height = part.length * lineHeight + 10;
      this.doc.rect(PAGE.left, this.y, PAGE.bodyWidth, height).lineWidth(BORDER).strokeColor(COLORS.text).stroke();
      part.forEach((line, i) => this.textLayout.drawLine(line, PAGE.left + 8, this.y + 5 + i * lineHeight, width, { size, lineHeight, color: COLORS.text }));
      this.y += height;
      this.atTop = false;
      start += fit;
      if (start < lines.length) this.addPage();
    }
    this.after = 8;
  }

  // ── Tables ───────────────────────────────────────────────────────────────────

  /** Measures the rows of a table. A row is never split, unless it is taller than a page. */
  layoutGrid(widths, header, rows, { size, headerPad = 4, pad = rowPadding(size) }) {
    const lineHeight = size * LINE;
    const prepare = (cells, padding) => {
      const laid = cells.map((cell, i) => {
        const inner = widths[i] - CELL_MARGIN * 2;
        return { ...cell, lines: this.textLayout.lines(cell.runs, inner, size), inner };
      });
      return { cells: laid, pad: padding, height: Math.max(...laid.map((c) => c.lines.length)) * lineHeight + padding * 2 + BORDER };
    };
    const maxHeight = PAGE_END - PAGE.top - 40;
    const cut = (row) => {
      if (row.height <= maxHeight) return [row];
      const perPart = Math.floor((maxHeight - row.pad * 2 - BORDER) / lineHeight);
      const parts = Math.ceil(Math.max(...row.cells.map((c) => c.lines.length)) / perPart);
      return Array.from({ length: parts }, (_, i) => {
        const cells = row.cells.map((c) => ({ ...c, lines: c.lines.slice(i * perPart, (i + 1) * perPart) }));
        return { ...row, cells, height: Math.max(...cells.map((c) => c.lines.length)) * lineHeight + row.pad * 2 + BORDER };
      });
    };
    return { widths, size, lineHeight, head: prepare(header, headerPad), body: rows.flatMap((cells) => cut(prepare(cells, pad))) };
  }

  /** Height a table needs on the page where it starts: all of a short one, or two rows. */
  gridStart({ head, body }) {
    const rows = staysTogether(body.length) ? body : body.slice(0, 2);
    const height = rows.reduce((sum, row) => sum + row.height, head.height);
    const room = PAGE_END - PAGE.top - 60;
    return height <= room ? height : Math.min(room, head.height + body[0].height);
  }

  /** Draws a table, with the header again on every page it continues on. */
  drawGrid(grid) {
    const { widths, size, lineHeight, head, body } = grid;
    const drawRow = (row, isHeader) => {
      const top = this.y;
      let x = PAGE.left;
      row.cells.forEach((cell, i) => {
        if (isHeader) this.doc.rect(x, top, widths[i], row.height).fill(COLORS.navy);
        cell.lines.forEach((line, n) => this.textLayout.drawLine(line, x + CELL_MARGIN, top + row.pad + n * lineHeight, cell.inner, {
          size, lineHeight, color: isHeader ? COLORS.white : COLORS.text, align: cell.align
        }));
        if (cell.reference) {
          this.references.push({ id: cell.reference, page: this.page, right: x + widths[i] - CELL_MARGIN, top: top + row.pad, size, lineHeight, color: COLORS.text });
          this.doc.goTo(x, top, widths[i], row.height, cell.reference);
        }
        this.doc.rect(x, top, widths[i], row.height).lineWidth(BORDER).strokeColor(COLORS.text).stroke();
        x += widths[i];
      });
      this.y += row.height;
      this.atTop = false;
    };

    this.place(8, this.gridStart(grid));
    drawRow(head, true);
    body.forEach((row, i) => {
      // The last row never goes to a new page alone.
      const needed = i === body.length - 2 ? row.height + body[i + 1].height : row.height;
      if (this.y + needed > PAGE_END && i > 0) {
        this.addPage();
        drawRow(head, true);
      }
      drawRow(row, false);
    });
    this.after = 12;
  }

  /** The measured table of a block. Titles need its height before it is drawn. */
  gridOf(block, build) {
    if (!this.grids.has(block)) this.grids.set(block, build());
    return this.grids.get(block);
  }

  tableGrid(block) {
    return this.gridOf(block, () => this.buildTable(block));
  }

  attentionGrid(block) {
    return this.gridOf(block, () => this.buildAttention(block));
  }

  buildTable(block) {
    const size = block.compact ? TYPE.tiny : TYPE.small;
    const widths = fitColumns(block, PAGE.bodyWidth, size, this.textLayout);
    this.columnWidths.set(block, widths);
    const cellsOf = (row) => block.columns.map((column) => ({ runs: cellRuns(row, column), align: column.align }));
    const rows = block.rows.map(cellsOf);
    if (block.totals) rows.push(totalCells(block).map((runs, i) => ({ runs, align: block.columns[i].align })));
    return this.layoutGrid(widths, block.columns.map((c) => ({ runs: [{ text: c.label }], align: c.align })), rows, { size });
  }

  drawTable(block) {
    if (!block.rows.length) {
      this.drawParagraph([{ text: block.empty }]);
      return;
    }
    this.drawGrid(this.tableGrid(block));
    if (block.note) this.drawParagraph([{ text: block.note }], { size: TYPE.tiny, before: 4 });
  }

  buildAttention(block) {
    const widths = [PAGE.bodyWidth - 98, 54, 44];
    const header = ['Point', 'Level', 'Page'].map((text) => ({ runs: [{ text }], align: text === 'Page' ? 'right' : 'left' }));
    const rows = block.points.map((point, i) => [
      { runs: [{ text: `${i + 1}.  ${point.text}` }] },
      { runs: [{ text: point.level, bold: point.level === 'High' }] },
      point.section ? { runs: [], reference: point.section } : { runs: [{ text: '–' }], align: 'right' }
    ]);
    return this.layoutGrid(widths, header, rows, { size: TYPE.body, headerPad: 5, pad: 3 });
  }

  drawAttention(block) {
    if (block.points.length) this.drawGrid(this.attentionGrid(block));
    else this.drawParagraph([{ text: 'No point needs attention.' }]);
  }

  drawFacts(block) {
    const size = TYPE.small;
    const lineHeight = size * LINE;
    const pairs = [];
    for (let i = 0; i < block.items.length; i += 2) pairs.push([block.items[i], block.items[i + 1]]);
    const labelWidth = 104;
    const valueWidth = PAGE.bodyWidth / 2 - labelWidth;
    const rows = pairs.map((pair) => {
      const cells = pair.flatMap((item) => (item
        ? [{ lines: this.textLayout.lines([{ text: item.label, bold: true }], labelWidth - CELL_MARGIN * 2, size), width: labelWidth },
          { lines: this.textLayout.lines(item.runs, valueWidth - CELL_MARGIN * 2, size), width: valueWidth }]
        : [{ lines: [], width: labelWidth }, { lines: [], width: valueWidth }]));
      return { cells, height: Math.max(...cells.map((c) => c.lines.length)) * lineHeight + 7 + BORDER };
    });
    this.place(6, rows.slice(0, 3).reduce((s, r) => s + r.height, 0));
    for (const row of rows) {
      if (this.y + row.height > PAGE_END) this.addPage();
      let x = PAGE.left;
      for (const cell of row.cells) {
        cell.lines.forEach((line, i) => this.textLayout.drawLine(line, x + CELL_MARGIN, this.y + 3.5 + i * lineHeight, cell.width - CELL_MARGIN * 2, { size, lineHeight, color: COLORS.text }));
        this.doc.rect(x, this.y, cell.width, row.height).lineWidth(BORDER).strokeColor(COLORS.text).stroke();
        x += cell.width;
      }
      this.y += row.height;
      this.atTop = false;
    }
    this.after = 12;
  }

  // ── Cards ────────────────────────────────────────────────────────────────────

  cardTitle(block, item, index) {
    return block.numbered ? `${index + 1}.   ${item.title}` : item.title;
  }

  layoutCard(block, item, index) {
    const size = TYPE.small;
    const lineHeight = 10.4;
    const margin = 7.2;
    const tagWidth = item.tag ? 126 : 0;
    const title = this.textLayout.lines([{ text: this.cardTitle(block, item, index), bold: true }], PAGE.bodyWidth - tagWidth - margin * 2, TYPE.body);
    const head = { title, tagWidth, height: Math.max(21.6, title.length * TYPE.body * LINE + 9) + BORDER };
    const rows = item.rows.map((row) => {
      const fractions = cardFractions(row);
      const cells = row.map((cell, i) => {
        const width = fractions[i] * PAGE.bodyWidth;
        const paragraphs = cardParagraphs(cell).map((p) => ({ ...p, lines: this.textLayout.lines(p.runs, width - margin * 2, size) }));
        const height = paragraphs.reduce((sum, p) => sum + p.lines.length * lineHeight + (p.dotted ? 9 : 3), 0) - 3;
        return { width, paragraphs, height, align: cell.align || 'left' };
      });
      return { cells, height: Math.max(20, Math.max(...cells.map((c) => c.height)) + 9) + BORDER };
    });
    return { head, rows, size, lineHeight, margin, height: head.height + rows.reduce((s, r) => s + r.height, 0) };
  }

  cardHeight(block, item, index) {
    return this.layoutCard(block, item, index).height;
  }

  drawCards(block) {
    if (!block.items.length) {
      this.drawParagraph([{ text: block.empty }]);
      return;
    }
    const pageRoom = PAGE_END - PAGE.top;
    block.items.forEach((item, index) => {
      const card = this.layoutCard(block, item, index);
      this.place(index ? 0 : 8, Math.min(card.height, pageRoom));
      this.drawCardHead(card, item);
      for (const row of card.rows) {
        if (this.y + row.height > PAGE_END && !this.atTop) {
          this.addPage();
          this.drawCardHead(card, item);
        }
        this.drawCardRow(card, row);
      }
    });
    this.after = 12;
  }

  drawCardHead({ head, margin }, item) {
    const lineHeight = TYPE.body * LINE;
    const boxes = [[PAGE.left, PAGE.bodyWidth - head.tagWidth, head.title]];
    if (item.tag) {
      const width = head.tagWidth;
      boxes.push([PAGE.left + PAGE.bodyWidth - width, width, this.textLayout.lines([{ text: item.tag, bold: true }], width - margin, TYPE.body)]);
    }
    for (const [x, width, lines] of boxes) {
      this.doc.rect(x, this.y, width, head.height).fill(COLORS.navy);
      this.doc.rect(x, this.y, width, head.height).lineWidth(BORDER).strokeColor(COLORS.text).stroke();
      const top = this.y + (head.height - lines.length * lineHeight) / 2;
      lines.forEach((line, i) => this.textLayout.drawLine(line, x + margin, top + i * lineHeight, width - margin, { size: TYPE.body, lineHeight, color: COLORS.white }));
    }
    this.y += head.height;
    this.atTop = false;
  }

  drawCardRow({ size, lineHeight, margin }, row) {
    let x = PAGE.left;
    for (const cell of row.cells) {
      let top = this.y + 5;
      for (const paragraph of cell.paragraphs) {
        const height = paragraph.lines.length * lineHeight + (paragraph.dotted ? 6 : 0);
        const base = top + (paragraph.dotted ? 6 : 0);
        paragraph.lines.forEach((line, i) => this.textLayout.drawLine(line, x + margin, base + i * lineHeight, cell.width - margin * 2, { size, lineHeight, color: COLORS.text, align: cell.align }));
        if (paragraph.dotted) {
          const from = x + margin + (paragraph.lines[0].width ? paragraph.lines[0].width + 6 : 0);
          this.doc.save().moveTo(from, base + lineHeight - 1.5).lineTo(x + cell.width - margin, base + lineHeight - 1.5)
            .lineWidth(0.7).dash(1, { space: 2 }).strokeColor(COLORS.text).stroke().restore();
        }
        top += height + 3;
      }
      this.doc.rect(x, this.y, cell.width, row.height).lineWidth(BORDER).strokeColor(COLORS.text).stroke();
      x += cell.width;
    }
    this.y += row.height;
    this.atTop = false;
  }

  // ── Chart ────────────────────────────────────────────────────────────────────

  drawChart(block) {
    this.place(8, block.height);
    const top = this.y;
    const { doc, textLayout } = this;
    const width = PAGE.bodyWidth;
    this.drawText([{ text: block.title }], PAGE.left, top, width, 14, { align: 'center', color: COLORS.navy });

    const legend = block.series.length > 1;
    const ticks = chartTicks(block);
    const decimals = ticks.some((t) => !Number.isInteger(t)) ? 1 : 0;
    const tickLabels = ticks.map((t) => formatValue(t, 'number', decimals));
    const axisWidth = Math.max(...tickLabels.map((t) => textLayout.widthOf(t, 'regular', 9))) + 8;
    const plotLeft = PAGE.left + axisWidth;
    const plotWidth = width - axisWidth - 6;
    const slot = plotWidth / Math.max(1, block.labels.length);

    // Labels under the bars: on up to two lines, and only every nth one when they are many.
    const widest = Math.max(...block.labels.map((l) => textLayout.widthOf(textLayout.safe(l), 'regular', 9)));
    const wraps = block.labels.length <= 12;
    const step = wraps ? 1 : Math.max(1, Math.ceil((widest + 6) / slot));
    const labelLines = block.labels.map((l) => (wraps ? textLayout.lines([{ text: l }], slot - 4, 9).slice(0, 2) : textLayout.lines([{ text: l }], widest + 4, 9)));
    const labelHeight = Math.max(...labelLines.map((l) => l.length)) * 10.4;

    const plotTop = top + 30;
    const plotBottom = top + block.height - (legend ? 22 : 6) - labelHeight - 4;
    const highest = ticks[ticks.length - 1];
    const yOf = (value) => plotBottom - (value / highest) * (plotBottom - plotTop);

    ticks.forEach((tick, i) => {
      doc.moveTo(plotLeft, yOf(tick)).lineTo(plotLeft + plotWidth, yOf(tick)).lineWidth(0.75).strokeColor(GRID_LINE).stroke();
      this.drawText([{ text: tickLabels[i] }], PAGE.left, yOf(tick) - 5.2, axisWidth - 8, 9, { align: 'right', color: AXIS_TEXT, lineHeight: 10.4 });
    });

    // Proportions of the template chart: a gap of 2.19 bars between the groups.
    const count = block.stacked ? 1 : block.series.length;
    const overlap = block.stacked ? 0 : 0.27;
    const barWidth = Math.min(38, slot / (count + (count - 1) * overlap + (count === 1 ? 1 : 1.6)));
    const groupWidth = barWidth * (count + (count - 1) * overlap);
    block.labels.forEach((_, i) => {
      const start = plotLeft + slot * i + (slot - groupWidth) / 2;
      let base = 0;
      block.series.forEach((series, s) => {
        const value = Math.max(0, Number(series.values[i]) || 0);
        if (!value) return;
        const x = block.stacked ? start : start + s * barWidth * (1 + overlap);
        doc.rect(x, yOf(base + value), barWidth, yOf(base) - yOf(base + value)).fill(SERIES_COLORS[s % SERIES_COLORS.length]);
        if (showsValues(block)) {
          this.drawText([{ text: formatValue(value, 'number', block.decimals) }], x - 20, yOf(value) - 11.5, barWidth + 40, 9, { align: 'center', color: COLORS.navy, lineHeight: 10.4 });
        }
        if (block.stacked) base += value;
      });
      if (i % step === 0) {
        const labelWidth = wraps ? slot : widest + 4;
        labelLines[i].forEach((line, n) => textLayout.drawLine(line, plotLeft + slot * (i + 0.5) - labelWidth / 2, plotBottom + 4 + n * 10.4, labelWidth, { size: 9, lineHeight: 10.4, color: AXIS_TEXT, align: 'center' }));
      }
    });

    if (legend) {
      const names = block.series.map((s) => textLayout.safe(s.name));
      const total = names.reduce((sum, n) => sum + textLayout.widthOf(n, 'regular', 9) + 22, -12);
      let x = PAGE.left + (width - total) / 2;
      const y = top + block.height - 13;
      names.forEach((name, i) => {
        doc.rect(x, y + 3, 5, 5).fill(SERIES_COLORS[i % SERIES_COLORS.length]);
        this.drawText([{ text: name }], x + 8, y, 200, 9, { color: AXIS_TEXT, lineHeight: 10.4 });
        x += textLayout.widthOf(name, 'regular', 9) + 22;
      });
    }
    this.y = top + block.height;
    this.after = 12;
  }

  // ── Document ─────────────────────────────────────────────────────────────────

  render() {
    const { report, doc } = this;
    const chunks = [];
    const done = new Promise((resolve, reject) => {
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });
    if (report.cover) {
      this.drawCover();
      this.drawContents();
    }
    this.addPage();
    if (!report.cover) this.drawTitleBlock();
    report.sections.forEach((section) => this.drawSection(section));
    this.drawReferences();
    this.drawFooters(report.cover);
    doc.end();
    return done.then((buffer) => ({ buffer, pages: this.page, anchors: this.anchors, pageStarts: this.pageStarts, columnWidths: this.columnWidths }));
  }
}

const renderPdf = async (report) => new PdfRenderer(report).render();

module.exports = { renderPdf };
