// =============================================================================
// reports/render/text-layout.js — Measures and wraps text for the PDF renderer
// =============================================================================

const path = require('path');

const FONT_DIR = path.resolve(__dirname, '../assets/fonts');

/**
 * The template is set in Arial, which cannot be distributed with the platform. Liberation
 * Sans has exactly the same character widths, so lines and pages break at the same points.
 */
const FONT_FILES = {
  regular: 'LiberationSans-Regular.ttf',
  bold: 'LiberationSans-Bold.ttf',
  italic: 'LiberationSans-Italic.ttf',
  boldItalic: 'LiberationSans-BoldItalic.ttf'
};

/** Written instead of symbols that are not in the font. Other missing symbols are left out. */
const REPLACEMENTS = {
  '✓': 'Yes', '✔': 'Yes', '✅': 'Yes', '✗': 'No', '✘': 'No', '❌': 'No', '⚠': '!', '⇒': '→', '➜': '→', '➔': '→',
  '●': '•', '▪': '•', '■': '•', '‑': '-', '\u202f': ' ', '\u2009': ' ', '\u200b': ''
};

const fontOf = (run) => {
  if (run.bold && run.italic) return 'boldItalic';
  if (run.bold) return 'bold';
  return run.italic ? 'italic' : 'regular';
};

class TextLayout {
  constructor(doc) {
    this.doc = doc;
    for (const [name, file] of Object.entries(FONT_FILES)) doc.registerFont(name, path.join(FONT_DIR, file));
    doc.font('regular');
    this.glyphs = doc._font.font;
    this.widths = new Map();
    this.clean = new Map();
  }

  /** Text with only characters that the font can draw. */
  safe(text) {
    const source = String(text ?? '');
    const cached = this.clean.get(source);
    if (cached !== undefined) return cached;
    let out = '';
    for (const char of source.normalize('NFC')) {
      if (char === '\n' || char === '\t') out += char === '\n' ? '\n' : ' ';
      else if (REPLACEMENTS[char] !== undefined && !this.glyphs.hasGlyphForCodePoint(char.codePointAt(0))) out += REPLACEMENTS[char];
      else if (char.codePointAt(0) >= 32 && this.glyphs.hasGlyphForCodePoint(char.codePointAt(0))) out += char;
    }
    if (this.clean.size < 20000) this.clean.set(source, out);
    return out;
  }

  widthOf(text, font, size) {
    const key = `${font}|${text}`;
    let unit = this.widths.get(key);
    if (unit === undefined) {
      unit = this.doc.font(font).fontSize(100).widthOfString(text) / 100;
      this.widths.set(key, unit);
    }
    return unit * size;
  }

  /** Words of a run list. Pieces of one word can have different fonts: **3**, for example. */
  words(runs, size) {
    const words = [];
    let current = null;
    const close = (breakAfter = false) => {
      if (current) words.push(current);
      else if (breakAfter) words.push({ pieces: [], width: 0 });
      if (breakAfter) words[words.length - 1].breakAfter = true;
      current = null;
    };
    const add = (piece) => {
      if (!current) current = { pieces: [], width: 0 };
      current.pieces.push(piece);
      current.width += piece.width;
    };
    for (const run of runs) {
      if (run.check !== undefined) {
        add({ check: run.check, width: size });
        continue;
      }
      const font = fontOf(run);
      for (const part of this.safe(run.text).split(/(\n|[^\S\n\u00a0]+)/)) {
        if (part === '\n') close(true);
        else if (part && !part.trim() && part !== '\u00a0') {
          // Several spaces in a row are kept: forms use them to separate the boxes.
          if (part.length > 1) add({ text: '', font, width: this.widthOf(' ', font, size) * (part.length - 1) });
          close();
        } else if (part) add({ text: part, font, width: this.widthOf(part, font, size) });
      }
    }
    close();
    return words;
  }

  /** Splits a word that is wider than the column. */
  split(word, width, size) {
    const parts = [];
    let current = { pieces: [], width: 0 };
    for (const piece of word.pieces) {
      if (piece.check !== undefined || !piece.text) {
        current.pieces.push(piece);
        current.width += piece.width;
        continue;
      }
      let text = '';
      for (const char of piece.text) {
        const next = this.widthOf(text + char, piece.font, size);
        if (current.width + next > width && (text || current.pieces.length)) {
          if (text) current.pieces.push({ text, font: piece.font, width: this.widthOf(text, piece.font, size) });
          parts.push(current);
          current = { pieces: [], width: 0 };
          text = char;
        } else text += char;
      }
      if (text) {
        const w = this.widthOf(text, piece.font, size);
        current.pieces.push({ text, font: piece.font, width: w });
        current.width += w;
      }
    }
    parts.push({ ...current, breakAfter: word.breakAfter });
    return parts;
  }

  /** Lines that fit `width`. Each line knows if it ends a paragraph, so it is not justified. */
  lines(runs, width, size) {
    const space = this.widthOf(' ', 'regular', size);
    const lines = [];
    let line = { words: [], width: 0 };
    const push = (end) => {
      lines.push({ ...line, end });
      line = { words: [], width: 0 };
    };
    const queue = this.words(runs, size);
    for (let i = 0; i < queue.length; i += 1) {
      const word = queue[i];
      if (word.width > width + 0.01) {
        const parts = this.split(word, width, size);
        if (parts.length > 1) {
          queue.splice(i, 1, ...parts);
          i -= 1;
          continue;
        }
      }
      const extra = line.words.length ? space : 0;
      if (line.words.length && line.width + extra + word.width > width + 0.01) push(false);
      line.width += (line.words.length ? space : 0) + word.width;
      line.words.push(word);
      if (word.breakAfter) push(true);
    }
    if (line.words.length || !lines.length) push(true);
    else lines[lines.length - 1].end = true;
    return lines;
  }

  /** Width of the longest word, and of the whole text on one line. */
  extent(runs, size) {
    const space = this.widthOf(' ', 'regular', size);
    let min = 0;
    let max = 0;
    let line = 0;
    for (const word of this.words(runs, size)) {
      min = Math.max(min, word.width);
      line += (line ? space : 0) + word.width;
      max = Math.max(max, line);
      if (word.breakAfter) line = 0;
    }
    return { min, max };
  }

  /** Draws one line. `top` is the top of the line box, `lineHeight` its height. */
  drawLine(line, x, top, width, { size, lineHeight, color, align = 'left' }) {
    const { doc } = this;
    const space = this.widthOf(' ', 'regular', size);
    const free = Math.max(0, width - line.width);
    const justify = align === 'justify' && !line.end && line.words.length > 1;
    const stretch = justify ? free / (line.words.length - 1) : 0;
    let cursor = x;
    if (align === 'right') cursor += free;
    if (align === 'center') cursor += free / 2;
    const y = top + (lineHeight - size * 1.117) / 2;

    let segment = null;
    const flush = () => {
      if (segment && segment.text) {
        doc.font(segment.font).fontSize(size).fillColor(color)
          .text(segment.text, segment.x, y, { lineBreak: false, wordSpacing: stretch });
      }
      segment = null;
    };
    line.words.forEach((word, index) => {
      if (index) {
        cursor += space + stretch;
        if (segment) segment.text += ' ';
      }
      for (const piece of word.pieces) {
        if (piece.check !== undefined) {
          flush();
          this.drawCheckbox(cursor, top + (lineHeight - size * 0.9) / 2, size * 0.9, piece.check);
        } else if (!piece.text) flush();
        else if (segment && segment.font === piece.font) segment.text += piece.text;
        else {
          flush();
          segment = { font: piece.font, text: piece.text, x: cursor };
        }
        cursor += piece.width;
      }
    });
    flush();
  }

  drawCheckbox(x, y, side, checked) {
    const { doc } = this;
    doc.save().lineWidth(0.8).strokeColor('#000000').rect(x, y, side, side).stroke();
    if (checked) {
      doc.moveTo(x + 1.6, y + 1.6).lineTo(x + side - 1.6, y + side - 1.6)
        .moveTo(x + side - 1.6, y + 1.6).lineTo(x + 1.6, y + side - 1.6).stroke();
    }
    doc.restore();
  }
}

module.exports = { TextLayout, FONT_DIR };
