// =============================================================================
// reports/theme.js — Measures and colours of the official report template
// -----------------------------------------------------------------------------
// Taken from assets/official-template.docx. The PDF renderer draws with them and the
// Word renderer starts from the template itself, so both must keep these values.
// Lengths are in points (1/72 inch).
// =============================================================================

const COLORS = {
  navy: '#06103D',
  blue: '#2969F2',
  lime: '#B4F62A',
  amber: '#F59B40',
  coral: '#F55C38',
  cyan: '#31C6DE',
  grid: '#C3CEF0',
  text: '#000000',
  white: '#FFFFFF'
};

/** Chart series colours, in the order used by the template chart. */
const SERIES_COLORS = [COLORS.blue, COLORS.navy, COLORS.lime, COLORS.amber, COLORS.cyan, COLORS.coral];

const PAGE = {
  width: 612,
  height: 792,
  left: 49.5,
  right: 72,
  top: 99.7,
  bottom: 72
};
PAGE.bodyWidth = PAGE.width - PAGE.left - PAGE.right;
PAGE.bodyBottom = PAGE.height - PAGE.bottom;

/** Line height of the template: Arial natural height (1.149) times the 259/240 line rule. */
const LINE = 1.149 * (259 / 240);

const TYPE = {
  coverTitle: 36,
  coverTitleLine: 52,
  coverSubtitle: 18,
  coverDetail: 14,
  section: 18,
  heading: 12,
  subheading: 11,
  body: 10,
  small: 9,
  footer: 9,
  tiny: 8
};

const COMPANY_NOTICE = 'Privileged and Confidential';

module.exports = { COLORS, SERIES_COLORS, PAGE, LINE, TYPE, COMPANY_NOTICE };
