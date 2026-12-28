// =============================================================================
// reports/render/docx.js — Writes a report into the official Word template
// -----------------------------------------------------------------------------
// The document starts from assets/official-template.docx: its styles, cover, header,
// footers, contents field and chart style are kept, and only the body is written.
// Page numbers of the contents come from the PDF layout, because Word calculates them only
// when the reader updates the field.
// =============================================================================

const fs = require('fs');
const path = require('path');
const PizZip = require('pizzip');
const ExcelJS = require('exceljs');
const { PAGE, TYPE } = require('../theme');
const { fmtLongDate } = require('../format');
const { cellRuns, totalCells, staysTogether, cardParagraphs, cardFractions } = require('../document');
const { rowPadding } = require('./table-widths');
const { chartTicks, showsValues } = require('./chart-scale');

const TEMPLATE = path.resolve(__dirname, '../assets/official-template.docx');
const EMU = 12700;
const BODY_TWIPS = Math.round(PAGE.bodyWidth * 20);
const NAVY = '<w:color w:val="06103D" w:themeColor="text1"/>';
const WHITE = '<w:color w:val="FFFFFF" w:themeColor="background1"/>';
const BORDER = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
  .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join('');
const BULLET_ABSTRACT = 90;
const NUMBER_ABSTRACT = 91;
const BULLET_NUM = 90;

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

/** Space that Word itself adds above a block. Tables have none. */
const SPACE_BEFORE = { section: 24, heading: 14, subheading: 12, text: 6, quote: 6, list: 6, chart: 8 };

const twips = (points) => Math.round(points * 20);

const esc = (value) => String(value ?? '')
  // Characters that XML does not allow would make Word refuse the file.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const fonts = (name = 'Arial') => `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:eastAsia="${name}" w:cs="${name}"/>`;

const runProps = ({ bold, italic, size, color = '' } = {}, font) => [
  '<w:rPr>', fonts(font), bold ? '<w:b/><w:bCs/>' : '', italic ? '<w:i/><w:iCs/>' : '', color,
  size ? `<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>` : '', '</w:rPr>'
].join('');

const textRun = (value, props) => {
  const parts = String(value ?? '').split('\n');
  return parts.map((part, i) => `<w:r>${runProps(props)}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${esc(part)}</w:t></w:r>`).join('');
};

const runsXml = (runs, props = {}) => runs.map((run) => {
  if (run.check !== undefined) return `<w:r>${runProps(props, 'MS Gothic')}<w:t>${run.check ? '☒' : '☐'}</w:t></w:r>`;
  return textRun(run.text, { ...props, bold: props.bold || run.bold, italic: props.italic || run.italic });
}).join('');

/** `size` is for text smaller than its style: Word also counts the paragraph mark in the height of the line. */
const paragraph = (content, { style, size, align, before, after, line, keepNext, pageBreak, indent, tabs, num, outline } = {}) => {
  const spacing = [
    before !== undefined ? ` w:before="${twips(before)}"` : '', after !== undefined ? ` w:after="${twips(after)}"` : '', line || ''
  ].join('');
  return [
    '<w:p><w:pPr>', style ? `<w:pStyle w:val="${style}"/>` : '', keepNext ? '<w:keepNext/>' : '', pageBreak ? '<w:pageBreakBefore/>' : '',
    num ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr>` : '', tabs || '',
    spacing ? `<w:spacing${spacing}/>` : '', indent ? `<w:ind ${indent}/>` : '', align ? `<w:jc w:val="${align}"/>` : '',
    outline !== undefined ? `<w:outlineLvl w:val="${outline}"/>` : '', size ? runProps({ size }) : '',
    '</w:pPr>', content, '</w:p>'
  ].join('');
};

const field = (instruction, result, props) => [
  `<w:r>${runProps(props)}<w:fldChar w:fldCharType="begin"/></w:r>`,
  `<w:r>${runProps(props)}<w:instrText xml:space="preserve"> ${esc(instruction)} </w:instrText></w:r>`,
  `<w:r>${runProps(props)}<w:fldChar w:fldCharType="separate"/></w:r>`,
  textRun(result, props),
  `<w:r>${runProps(props)}<w:fldChar w:fldCharType="end"/></w:r>`
].join('');

const tableXml = (gridTwips, rows, margins = '') => [
  `<w:tbl><w:tblPr><w:tblW w:w="${gridTwips.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${BORDER}</w:tblBorders><w:tblLayout w:type="fixed"/>${margins}<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>`,
  `<w:tblGrid>${gridTwips.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`, ...rows, '</w:tbl>'
].join('');

const rowXml = (cells, { header = false, height = 0 } = {}) => [
  '<w:tr><w:trPr><w:cantSplit/>', height ? `<w:trHeight w:val="${twips(height)}"/>` : '', header ? '<w:tblHeader/>' : '', '</w:trPr>', ...cells, '</w:tr>'
].join('');

const cellXml = (content, width, { fill = false, span = 1, center = false } = {}) => [
  `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>`, span > 1 ? `<w:gridSpan w:val="${span}"/>` : '',
  fill ? '<w:shd w:val="clear" w:color="auto" w:fill="06103D" w:themeFill="text1"/>' : '', center ? '<w:vAlign w:val="center"/>' : '',
  '</w:tcPr>', content, '</w:tc>'
].join('');

/** Whole twips that add up exactly to the width of the page body. */
const toTwips = (widths) => {
  const out = widths.map((w) => Math.round((w / PAGE.bodyWidth) * BODY_TWIPS));
  out[out.length - 1] += BODY_TWIPS - out.reduce((a, b) => a + b, 0);
  return out;
};

class DocxRenderer {
  constructor(report, layout) {
    this.report = report;
    this.layout = layout;
    this.zip = new PizZip(fs.readFileSync(TEMPLATE));
    this.charts = [];
    this.numberings = [];
    this.bookmarkId = 100;
    this.drawingId = 100;
    this.nextSpace = 0;
  }

  read(name) {
    return this.zip.file(name).asText();
  }

  bookmarkName(id) {
    return `_Toc_${String(id).replace(/[^A-Za-z0-9_]/g, '_')}`.slice(0, 40);
  }

  bookmarked(id, content) {
    this.bookmarkId += 1;
    return `<w:bookmarkStart w:id="${this.bookmarkId}" w:name="${this.bookmarkName(id)}"/>${content}<w:bookmarkEnd w:id="${this.bookmarkId}"/>`;
  }

  pageOf(id) {
    return String(this.layout.anchors[id] || '');
  }

  // ── Cover and contents ───────────────────────────────────────────────────────

  logo(width, position = '') {
    this.drawingId += 1;
    const cx = Math.round(width * EMU);
    const cy = Math.round((width * 65.3 * EMU) / 173.3);
    const picture = `<a:graphic xmlns:a="${NS_A}"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${this.drawingId}" name="CAE logo"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId11"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rId12"/></a:ext></a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
    const common = `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>`;
    const name = `<wp:docPr id="${this.drawingId}" name="CAE logo" descr="CAE logo"/><wp:cNvGraphicFramePr/>`;
    if (!position) return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">${common}${name}${picture}</wp:inline></w:drawing></w:r>`;
    return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251700000" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>${position}${common}<wp:wrapNone/>${name}${picture}</wp:anchor></w:drawing></w:r>`;
  }

  cover() {
    const { report } = this;
    const line = (value, style, size, extra = {}) => paragraph(textRun(value, { size, color: NAVY }), { style, align: 'right', ...extra });
    return [
      paragraph(this.logo(173.3), { align: 'right', before: 30, after: 0, line: ' w:line="240" w:lineRule="auto"' }),
      line(report.title, 'Titre-Title', TYPE.coverTitle, { before: 114 }),
      report.subtitle ? line(report.subtitle, 'SousTitre-Cover', TYPE.coverSubtitle) : '',
      report.preparedBy ? line(`Prepared by ${report.preparedBy}`, 'ProjectNumber', TYPE.coverDetail) : '',
      line(fmtLongDate(report.date), 'ProjectNumber', TYPE.coverDetail)
    ].join('');
  }

  contents() {
    const entries = this.report.sections.flatMap((section) => [
      { id: section.id, text: section.title, level: 1 },
      ...section.blocks.filter((b) => b.type === 'heading').map((b) => ({ id: b.id, text: b.text, level: 2 }))
    ]);
    const start = [
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r>',
      '<w:r><w:instrText xml:space="preserve"> TOC \\h \\t "SousTitre - 01,1,Sous-Titre - 02,2,Appendix - SousTitre,1" </w:instrText></w:r>',
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'
    ].join('');
    const lines = entries.map((entry, i) => {
      const props = entry.level === 1 ? { color: NAVY } : {};
      const link = `<w:hyperlink w:anchor="${this.bookmarkName(entry.id)}" w:history="1">${textRun(entry.text, props)}<w:r><w:tab/></w:r>${field(`PAGEREF ${this.bookmarkName(entry.id)} \\h`, this.pageOf(entry.id))}</w:hyperlink>`;
      return paragraph(`${i ? '' : start}${link}`, { style: `TOC${entry.level}` });
    });
    const title = paragraph(textRun('Table of Contents', { size: TYPE.section, color: NAVY }), { style: 'ToC-Titre', before: 0 });
    // The template has an empty line here. Its height is fixed, because programs add up spaces differently.
    const space = paragraph('', { pageBreak: true, before: 0, after: 0, line: ` w:line="${twips(53.8)}" w:lineRule="exact"` });
    return [
      space,
      '<w:sdt><w:sdtPr><w:id w:val="1422060959"/><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>',
      title, ...lines, '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>', '</w:sdtContent></w:sdt>'
    ].join('');
  }

  titleBlock() {
    const { report } = this;
    const x = Math.round((PAGE.width - PAGE.right - 86) * EMU);
    const position = `<wp:positionH relativeFrom="page"><wp:posOffset>${x}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${50 * EMU}</wp:posOffset></wp:positionV>`;
    const details = [report.subtitle, report.preparedBy ? `Prepared by ${report.preparedBy}` : ''].filter(Boolean).join('  |  ');
    return paragraph(this.logo(86, position) + textRun(report.title, { size: 22, color: NAVY }), { before: 0, after: 4 })
      + (details ? paragraph(textRun(details, { size: TYPE.body, color: NAVY }), { size: TYPE.body, before: 0, after: 14 }) : '');
  }

  // ── Blocks ───────────────────────────────────────────────────────────────────

  section(section, index) {
    const first = index === 0;
    const pageBreak = first ? Boolean(this.report.cover) : this.layout.pageStarts.has(section.id);
    const style = first || section.appendix ? 'Appendix-SousTitre' : 'SousTitre-01';
    const title = paragraph(this.bookmarked(section.id, textRun(section.title, { size: TYPE.section, color: NAVY })), {
      style, keepNext: true, pageBreak, before: pageBreak ? 0 : 24, after: 8
    });
    return title + section.blocks.map((block, i) => {
      const next = section.blocks[i + 1] || { type: 'section' };
      this.keepNext = ['table', 'chart', 'cards'].includes(next.type);
      this.nextSpace = next.type === 'table' && !next.rows.length ? SPACE_BEFORE.text : SPACE_BEFORE[next.type] || 0;
      return this.block(block);
    }).join('');
  }

  block(block) {
    switch (block.type) {
      case 'heading': {
        const pageBreak = this.layout.pageStarts.has(block.id);
        return paragraph(this.bookmarked(block.id, textRun(block.text, { bold: true, color: NAVY })), {
          style: 'Sous-Titre-02', keepNext: true, pageBreak, before: pageBreak ? 0 : 14, after: 8
        });
      }
      case 'subheading':
        return paragraph(textRun(block.text, { bold: true, color: NAVY }), { style: 'Sous-Titre-03', keepNext: true, before: 12, after: 6 });
      case 'text': return paragraph(runsXml(block.runs), { style: 'TexteCourant', keepNext: this.keepNext });
      case 'quote': return paragraph(runsXml(block.runs, { italic: true }), { style: 'TexteCourant', align: 'left', indent: 'w:left="360"' });
      case 'list': return this.list(block);
      case 'code': return this.code(block);
      case 'facts': return this.facts(block);
      case 'table': return this.table(block);
      case 'attention': return this.attention(block);
      case 'chart': return this.chart(block);
      case 'cards': return this.cards(block);
      default: throw new Error(`Unknown report block: ${block.type}`);
    }
  }

  list(block) {
    let num = BULLET_NUM;
    if (block.ordered) {
      num = BULLET_NUM + 1 + this.numberings.length;
      this.numberings.push(num);
    }
    return block.items.map((runs, i) => paragraph(runsXml(runs), {
      style: 'TexteCourant', align: 'left', num, before: i ? 3 : 6, after: i === block.items.length - 1 ? 6 : 3
    })).join('');
  }

  /**
   * The paragraph after a table. Without it two tables in a row would become one. It adds
   * the space that the next block does not already have above it.
   */
  afterTable(space = 12) {
    const height = Math.max(1, space - this.nextSpace);
    return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${twips(height)}" w:lineRule="exact"/></w:pPr></w:p>`;
  }

  code(block) {
    const rows = block.text.split('\n');
    const lines = rows.map((line, i) => paragraph(textRun(line, { size: TYPE.small }), { size: TYPE.small, before: i ? 0 : 5, after: i === rows.length - 1 ? 5 : 0 })).join('');
    return tableXml([BODY_TWIPS], [`<w:tr>${cellXml(lines, BODY_TWIPS)}</w:tr>`]) + this.afterTable(8);
  }

  facts(block) {
    const labelWidth = twips(104);
    const valueWidth = BODY_TWIPS / 2 - labelWidth;
    const grid = [labelWidth, valueWidth, labelWidth, valueWidth];
    const rows = [];
    for (let i = 0; i < block.items.length; i += 2) {
      const cells = [block.items[i], block.items[i + 1]].flatMap((item) => [
        cellXml(paragraph(item ? textRun(item.label, { size: TYPE.small, bold: true }) : '', { size: TYPE.small, before: 3.5, after: 3.5 }), labelWidth),
        cellXml(paragraph(item ? runsXml(item.runs, { size: TYPE.small }) : '', { size: TYPE.small, before: 3.5, after: 3.5 }), valueWidth)
      ]);
      rows.push(rowXml(cells));
    }
    return tableXml(grid, rows) + this.afterTable();
  }

  grid(widths, header, rows, { size, headerPad = 4, pad = rowPadding(size) }) {
    const grid = toTwips(widths);
    const cell = (content, i, fill, keepNext) => cellXml(paragraph(content.xml, {
      size, align: content.align, before: fill ? headerPad : pad, after: fill ? headerPad : pad, keepNext
    }), grid[i], { fill });
    return tableXml(grid, [
      rowXml(header.map((h, i) => cell({ xml: textRun(h.label, { size, color: WHITE }), align: h.align }, i, true, true)), { header: true }),
      ...rows.map((cells, r) => rowXml(cells.map((c, i) => cell(c, i, false, r < rows.length - 1 && (staysTogether(rows.length) || r === rows.length - 2)))))
    ]);
  }

  table(block) {
    if (!block.rows.length) return paragraph(textRun(block.empty), { style: 'TexteCourant' });
    const size = block.compact ? TYPE.tiny : TYPE.small;
    const rows = block.rows.map((row) => block.columns.map((column) => ({ xml: runsXml(cellRuns(row, column), { size }), align: column.align })));
    if (block.totals) rows.push(totalCells(block).map((runs, i) => ({ xml: runsXml(runs, { size }), align: block.columns[i].align })));
    const note = block.note ? paragraph(textRun(block.note, { size: TYPE.tiny }), { style: 'TexteCourant', size: TYPE.tiny, align: 'left', before: 4 }) : '';
    return this.grid(this.layout.columnWidths.get(block), block.columns, rows, { size }) + (note || this.afterTable());
  }

  attention(block) {
    if (!block.points.length) return paragraph(textRun('No point needs attention.'), { style: 'TexteCourant' });
    const size = TYPE.body;
    const rows = block.points.map((point, i) => [
      { xml: textRun(`${i + 1}.  ${point.text}`, { size }) },
      { xml: textRun(point.level, { size, bold: point.level === 'High' }) },
      { xml: point.section ? field(`PAGEREF ${this.bookmarkName(point.section)} \\h`, this.pageOf(point.section), { size }) : textRun('–', { size }), align: 'right' }
    ]);
    const header = [{ label: 'Point' }, { label: 'Level' }, { label: 'Page', align: 'right' }];
    return this.grid([PAGE.bodyWidth - 98, 54, 44], header, rows, { size, headerPad: 5, pad: 3 }) + this.afterTable();
  }

  /** All cards are one table, as in the template. Each row can divide the width differently. */
  /** Space above and below the text is in the paragraphs: cell margins would be added to the row height. */
  cards(block) {
    if (!block.items.length) return paragraph(textRun(block.empty), { style: 'TexteCourant' });
    const tagWidth = twips(126);
    const edgesOf = (row) => {
      let edge = 0;
      return cardFractions(row).map((f) => { edge += f; return Math.round(edge * BODY_TWIPS); });
    };
    const edges = new Set([BODY_TWIPS]);
    for (const item of block.items) {
      if (item.tag) edges.add(BODY_TWIPS - tagWidth);
      item.rows.forEach((row) => edgesOf(row).forEach((e) => edges.add(e)));
    }
    const sorted = [...edges].sort((a, b) => a - b);
    const grid = sorted.map((e, i) => e - (i ? sorted[i - 1] : 0));
    const spanOf = (from, to) => sorted.filter((e) => e > from && e <= to).length;

    const rows = block.items.flatMap((item, index) => {
      const title = block.numbered ? `${index + 1}.   ${item.title}` : item.title;
      const head = (value, from, to) => cellXml(paragraph(textRun(value, { size: TYPE.body, bold: true, color: WHITE }), { size: TYPE.body, before: 4.5, after: 4.5, keepNext: true }), to - from, { fill: true, center: true, span: spanOf(from, to) });
      const titleEnd = item.tag ? BODY_TWIPS - tagWidth : BODY_TWIPS;
      const headRow = rowXml([head(title, 0, titleEnd), item.tag ? head(item.tag, titleEnd, BODY_TWIPS) : ''], { height: 21.6 });
      const body = item.rows.map((row, r) => {
        const ends = edgesOf(row);
        const cells = row.map((cell, i) => {
          const from = i ? ends[i - 1] : 0;
          const width = ends[i] - from;
          const content = cardParagraphs(cell).map((p, n, all) => paragraph(
            runsXml(p.runs, { size: TYPE.small }) + (p.dotted ? `<w:r>${runProps({ size: TYPE.small })}<w:tab/></w:r>` : ''),
            {
              size: TYPE.small, before: (n ? 3 : 5) + (p.dotted ? 6 : 0), after: n === all.length - 1 ? 4 : 0, line: ' w:line="208" w:lineRule="atLeast"', keepNext: r < item.rows.length - 1, align: cell.align,
              tabs: p.dotted ? `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${width - 288}"/></w:tabs>` : ''
            }
          )).join('');
          return cellXml(content, width, { span: spanOf(from, ends[i]) });
        });
        return rowXml(cells, { height: 20 });
      });
      return [headRow, ...body];
    });
    const margins = '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="144" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="144" w:type="dxa"/></w:tblCellMar>';
    return tableXml(grid, rows, margins) + this.afterTable();
  }

  chart(block) {
    this.charts.push(block);
    this.drawingId += 1;
    const id = `rIdChart${this.charts.length}`;
    const cx = Math.round(PAGE.bodyWidth * EMU);
    const cy = Math.round(block.height * EMU);
    const drawing = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${this.drawingId}" name="Chart ${this.charts.length}" descr="${esc(block.title)}"/><wp:cNvGraphicFramePr/><a:graphic xmlns:a="${NS_A}"><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" r:id="${id}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    return paragraph(drawing, { before: 8, after: 12, line: ' w:line="240" w:lineRule="auto"' });
  }

  // ── Parts of the package ─────────────────────────────────────────────────────

  chartXml(block) {
    const letter = (i) => String.fromCharCode(66 + i);
    const rows = block.labels.length;
    const labelFont = '<a:latin typeface="Arial"/><a:cs typeface="Arial"/>';
    const softText = '<a:solidFill><a:schemeClr val="tx1"><a:lumMod val="65000"/><a:lumOff val="35000"/></a:schemeClr></a:solidFill>';
    const softLine = '<a:ln w="9525"><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="15000"/><a:lumOff val="85000"/></a:schemeClr></a:solidFill></a:ln>';
    const textProps = (size, fill = softText) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="0">${fill}${labelFont}</a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
    const colors = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
    const categories = `<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$${rows + 1}</c:f><c:strCache><c:ptCount val="${rows}"/>${block.labels.map((l, i) => `<c:pt idx="${i}"><c:v>${esc(l)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef></c:cat>`;
    const values = showsValues(block);
    const ticks = chartTicks(block);
    const format = block.decimals ? `#,##0.${'0'.repeat(block.decimals)}` : '#,##0';
    const series = block.series.map((s, i) => [
      `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>Sheet1!$${letter(i)}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`,
      `<c:spPr><a:solidFill><a:schemeClr val="${colors[i % colors.length]}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>`,
      values ? `<c:dLbls><c:numFmt formatCode="${format};;" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${textProps(900, '<a:solidFill><a:schemeClr val="tx1"/></a:solidFill>')}<c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>` : '',
      categories,
      `<c:val><c:numRef><c:f>Sheet1!$${letter(i)}$2:$${letter(i)}$${rows + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${rows}"/>${s.values.map((v, n) => `<c:pt idx="${n}"><c:v>${Number(v) || 0}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val></c:ser>`
    ].join('')).join('');
    return [
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${REL}"><c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart>`,
      `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="0"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="0"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>${labelFont}</a:rPr><a:t>${esc(block.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`,
      `<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="${block.stacked ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${series}`,
      `<c:gapWidth val="${block.series.length > 1 && !block.stacked ? 160 : 100}"/><c:overlap val="${block.stacked ? 100 : -27}"/><c:axId val="1178823232"/><c:axId val="1178815328"/></c:barChart>`,
      `<c:catAx><c:axId val="1178823232"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr>${softLine}</c:spPr>${textProps(900)}<c:crossAx val="1178815328"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`,
      `<c:valAx><c:axId val="1178815328"/><c:scaling><c:orientation val="minMax"/><c:max val="${ticks[ticks.length - 1]}"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr>${softLine}</c:spPr></c:majorGridlines><c:numFmt formatCode="${ticks.some((t) => !Number.isInteger(t)) ? '#,##0.0' : '#,##0'}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${textProps(900)}<c:crossAx val="1178823232"/><c:crosses val="autoZero"/><c:crossBetween val="between"/><c:majorUnit val="${ticks[1]}"/></c:valAx>`,
      '<c:spPr><a:noFill/></c:spPr></c:plotArea>',
      block.series.length > 1 ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${textProps(900)}</c:legend>` : '',
      '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>'
    ].join('');
  }

  /** Every chart carries its numbers in a small workbook, so "Edit data" works in Word. */
  async addCharts() {
    for (const name of Object.keys(this.zip.files)) {
      if (/^word\/(charts|embeddings)\//.test(name)) this.zip.remove(name);
    }
    let types = this.read('[Content_Types].xml').replace(/<Override PartName="\/word\/charts\/[^>]*>/g, '');
    let rels = this.read('word/_rels/document.xml.rels').replace(/<Relationship [^>]*relationships\/chart"[^>]*>/g, '');
    let index = 0;
    for (const block of this.charts) {
      index += 1;
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Sheet1');
      sheet.addRow(['', ...block.series.map((s) => s.name)]);
      block.labels.forEach((l, i) => sheet.addRow([l, ...block.series.map((s) => Number(s.values[i]) || 0)]));
      this.zip.file(`word/charts/chart${index}.xml`, this.chartXml(block));
      this.zip.file(`word/charts/_rels/chart${index}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/package" Target="../embeddings/chart${index}.xlsx"/></Relationships>`);
      this.zip.file(`word/embeddings/chart${index}.xlsx`, Buffer.from(await workbook.xlsx.writeBuffer()));
      types = types.replace('</Types>', `<Override PartName="/word/charts/chart${index}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`);
      rels = rels.replace('</Relationships>', `<Relationship Id="rIdChart${index}" Type="${REL}/chart" Target="charts/chart${index}.xml"/></Relationships>`);
    }
    this.zip.file('[Content_Types].xml', types);
    this.zip.file('word/_rels/document.xml.rels', rels);
  }

  addNumbering() {
    const level = (format, text, font) => `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="600" w:hanging="320"/></w:pPr><w:rPr>${font}</w:rPr></w:lvl>`;
    const abstracts = [
      `<w:abstractNum w:abstractNumId="${BULLET_ABSTRACT}"><w:multiLevelType w:val="singleLevel"/>${level('bullet', '•', fonts())}</w:abstractNum>`,
      `<w:abstractNum w:abstractNumId="${NUMBER_ABSTRACT}"><w:multiLevelType w:val="singleLevel"/>${level('decimal', '%1.', fonts())}</w:abstractNum>`
    ].join('');
    const nums = [
      `<w:num w:numId="${BULLET_NUM}"><w:abstractNumId w:val="${BULLET_ABSTRACT}"/></w:num>`,
      ...this.numberings.map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${NUMBER_ABSTRACT}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`)
    ].join('');
    const xml = this.read('word/numbering.xml');
    const lastNum = xml.lastIndexOf('</w:num>') + '</w:num>'.length;
    const withNums = `${xml.slice(0, lastNum)}${nums}${xml.slice(lastNum)}`;
    this.zip.file('word/numbering.xml', withNums.replace(/<w:num /, `${abstracts}<w:num `));
  }

  addDetails() {
    const date = fmtLongDate(this.report.date);
    for (const name of ['word/footer1.xml', 'word/footer2.xml']) {
      const xml = this.read(name).replace(/<w:t>Month day<\/w:t>([\s\S]*?)<w:t>, 202<\/w:t>([\s\S]*?)<w:t>2<\/w:t>/, (_, a, b) => `<w:t>${date}</w:t>${a}<w:t></w:t>${b}<w:t></w:t>`);
      this.zip.file(name, xml);
    }
    const stamp = `${new Date(this.report.date).toISOString().slice(0, 19)}Z`;
    this.zip.file('docProps/core.xml', [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
      `<dc:title>${esc(this.report.title)}</dc:title><dc:subject>${esc(this.report.subtitle)}</dc:subject><dc:creator>${esc(this.report.preparedBy || 'SMaRT Platform')}</dc:creator>`,
      `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`
    ].join(''));
  }

  async render() {
    const { report } = this;
    const template = this.read('word/document.xml');
    const opening = template.slice(0, template.indexOf('<w:body>') + '<w:body>'.length);
    let layout = template.match(/<w:sectPr[\s\S]*?<\/w:sectPr>(?=<\/w:body>)/)[0];
    // The template counts the cover as page 0 but still includes it in the total.
    layout = layout.replace(/<w:pgNumType[^>]*>/, '');
    if (!report.cover) layout = layout.replace('<w:titlePg/>', '');
    const body = [
      report.cover ? this.cover() + this.contents() : this.titleBlock(),
      ...report.sections.map((section, i) => this.section(section, i))
    ].join('');
    this.zip.file('word/document.xml', `${opening}${body}${layout}</w:body></w:document>`);
    await this.addCharts();
    this.addNumbering();
    this.addDetails();
    // Word can refuse a package that lists folders.
    for (const [name, file] of Object.entries(this.zip.files)) if (file.dir) delete this.zip.files[name];
    return this.zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
  }
}

/** `layout` is the result of renderPdf for the same report: page numbers, page starts and column widths. */
const renderDocx = (report, layout) => new DocxRenderer(report, layout).render();

module.exports = { renderDocx };
