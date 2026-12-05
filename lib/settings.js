// Settings model: schema, defaults, built-in presets, normalisation.
// Pure data + functions, no browser APIs, so it can be unit-tested in Node.

export const SCHEMA_VERSION = 1;

/** Rows shown in the "Element styles" table. `late` rows are emitted after the tag rows so they win. */
export const ELEMENT_ROWS = [
  { key: 'title', label: 'Article title', selector: '.pf-title', late: true, hint: 'Falls back to h1.' },
  { key: 'subtitle', label: 'Subtitle', selector: '.pf-subtitle', late: true },
  { key: 'meta', label: 'Byline / source line', selector: '.pf-meta', late: true },
  { key: 'h1', label: 'h1', selector: 'h1', placeholders: { fontSize: '2em' } },
  { key: 'h2', label: 'h2', selector: 'h2', placeholders: { fontSize: '1.5em' } },
  { key: 'h3', label: 'h3', selector: 'h3', placeholders: { fontSize: '1.25em' } },
  { key: 'h4', label: 'h4', selector: 'h4', placeholders: { fontSize: '1.1em' } },
  { key: 'h5', label: 'h5', selector: 'h5', placeholders: { fontSize: '1em' } },
  { key: 'h6', label: 'h6', selector: 'h6', placeholders: { fontSize: '0.9em' } },
  { key: 'p', label: 'Paragraph', selector: 'p' },
  { key: 'li', label: 'List item', selector: 'li' },
  { key: 'blockquote', label: 'Quote', selector: 'blockquote' },
  { key: 'pre', label: 'Code block', selector: 'pre', placeholders: { fontSize: '0.9em' } },
  { key: 'code', label: 'Inline code', selector: 'code' },
  { key: 'a', label: 'Link', selector: 'a' },
  { key: 'figcaption', label: 'Caption', selector: 'figcaption', placeholders: { fontSize: '0.85em' } },
  { key: 'td', label: 'Table cell', selector: 'td, th' },
];

export const ELEMENT_PROPS = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'color', 'extra'];

export const HEADING_SCALE = { h1: '2em', h2: '1.5em', h3: '1.25em', h4: '1.1em', h5: '1em', h6: '0.9em' };

export const PAPERS = {
  auto: { label: 'Browser default' },
  letter: { label: 'Letter', size: ['8.5in', '11in'] },
  legal: { label: 'Legal', size: ['8.5in', '14in'] },
  a4: { label: 'A4', size: ['210mm', '297mm'] },
  a5: { label: 'A5', size: ['148mm', '210mm'] },
  a3: { label: 'A3', size: ['297mm', '420mm'] },
};

export const FONT_SUGGESTIONS = [
  'Georgia, "Times New Roman", serif',
  '"Times New Roman", Times, serif',
  'Cambria, Georgia, serif',
  '"Palatino Linotype", Palatino, serif',
  'Garamond, serif',
  'system-ui, sans-serif',
  '"Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  'Arial, Helvetica, sans-serif',
  'Verdana, Geneva, sans-serif',
  'Tahoma, sans-serif',
  '"Trebuchet MS", sans-serif',
  'Calibri, Carlito, sans-serif',
  'Consolas, "Courier New", monospace',
  '"Courier New", Courier, monospace',
  'serif',
  'sans-serif',
  'monospace',
];

export const DEFAULT_SETTINGS = Object.freeze({
  v: SCHEMA_VERSION,
  header: { title: true, subtitle: true, favicon: true, url: true, date: true, site: true, byline: true },
  // CSS shorthand order: top right bottom left.
  page: { paper: 'auto', orientation: 'portrait', margin: '0.5in 0.75in 0.5in 0.75in' },
  columns: { count: 1, gap: '2em', ruleWidth: '', ruleStyle: 'solid', ruleColor: '#999999', fill: 'balance', headerSpan: true },
  text: {
    fontFamily: 'Georgia, "Times New Roman", serif',
    fontSize: '16px',
    lineHeight: '1.55',
    color: '#111111',
    align: 'left',
    hyphens: false,
    paragraphGap: '0.8em',
    linkStyle: 'underline',
    showUrls: false,
  },
  images: { show: true, grayscale: false, maxHeight: '', avoidSplit: true },
  // "Links at the end" (lib/links.js): list each link's address below the article, and number the links in the text.
  links: { index: false, numbers: true },
  elements: {},
  customCss: '',
});

// ------------------------------------------------------------------ normalisation

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const FORBIDDEN_VALUE = /[{};<>\\]|url\s*\(|@import|image-set\s*\(|expression\s*\(/i;
const MAX_CUSTOM_CSS = 200000;

/** A single CSS value typed into a form field. Anything that could break out of a declaration is dropped. */
export function cleanValue(value, max = 300) {
  if (typeof value !== 'string') return '';
  const v = value.replace(CONTROL_CHARS, ' ').trim().slice(0, max);
  return FORBIDDEN_VALUE.test(v) ? '' : v;
}

/** Free-form "prop: value; prop: value" text. Each declaration is validated on its own. */
export function cleanDeclarations(value) {
  if (typeof value !== 'string') return '';
  const kept = [];
  for (const piece of value.replace(CONTROL_CHARS, ' ').split(';')) {
    const m = /^\s*(-{0,2}[a-zA-Z][\w-]*)\s*:\s*([^]+?)\s*$/.exec(piece);
    if (!m) continue;
    const safe = cleanValue(m[2], 300);
    if (safe) kept.push(m[1] + ': ' + safe);
  }
  return kept.join('; ');
}

const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const int = (value, min, max, fallback) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const text = (value, fallback) => (typeof value === 'string' ? cleanValue(value) : fallback);

/** Accepts anything (including data from an older version or a hand-edited file) and returns a complete, safe settings object. */
export function normalizeSettings(input) {
  const src = input && typeof input === 'object' ? input : {};
  const d = DEFAULT_SETTINGS;
  const h = { ...d.header, ...(src.header || {}) };
  const p = { ...d.page, ...(src.page || {}) };
  const c = { ...d.columns, ...(src.columns || {}) };
  const t = { ...d.text, ...(src.text || {}) };
  const i = { ...d.images, ...(src.images || {}) };
  const l = { ...d.links, ...(src.links || {}) };

  const elements = {};
  const srcElements = src.elements && typeof src.elements === 'object' ? src.elements : {};
  for (const row of ELEMENT_ROWS) {
    const e = srcElements[row.key];
    if (!e || typeof e !== 'object') continue;
    const clean = {};
    for (const prop of ELEMENT_PROPS) {
      const v = prop === 'extra' ? cleanDeclarations(e[prop]) : cleanValue(e[prop]);
      if (v) clean[prop] = v;
    }
    if (Object.keys(clean).length) elements[row.key] = clean;
  }

  return {
    v: SCHEMA_VERSION,
    header: {
      title: bool(h.title, d.header.title),
      subtitle: bool(h.subtitle, d.header.subtitle),
      favicon: bool(h.favicon, d.header.favicon),
      url: bool(h.url, d.header.url),
      date: bool(h.date, d.header.date),
      site: bool(h.site, d.header.site),
      byline: bool(h.byline, d.header.byline),
    },
    page: {
      paper: oneOf(p.paper, Object.keys(PAPERS), d.page.paper),
      orientation: oneOf(p.orientation, ['portrait', 'landscape'], d.page.orientation),
      margin: text(p.margin, d.page.margin),
    },
    columns: {
      count: int(c.count, 1, 8, d.columns.count),
      gap: text(c.gap, d.columns.gap),
      ruleWidth: text(c.ruleWidth, d.columns.ruleWidth),
      ruleStyle: oneOf(c.ruleStyle, ['solid', 'dashed', 'dotted', 'double'], d.columns.ruleStyle),
      ruleColor: text(c.ruleColor, d.columns.ruleColor),
      fill: oneOf(c.fill, ['balance', 'auto'], d.columns.fill),
      headerSpan: bool(c.headerSpan, d.columns.headerSpan),
    },
    text: {
      fontFamily: text(t.fontFamily, d.text.fontFamily),
      fontSize: text(t.fontSize, d.text.fontSize),
      lineHeight: text(t.lineHeight, d.text.lineHeight),
      color: text(t.color, d.text.color),
      align: oneOf(t.align, ['left', 'justify', 'right', 'center'], d.text.align),
      hyphens: bool(t.hyphens, d.text.hyphens),
      paragraphGap: text(t.paragraphGap, d.text.paragraphGap),
      linkStyle: oneOf(t.linkStyle, ['underline', 'color', 'plain'], d.text.linkStyle),
      showUrls: bool(t.showUrls, d.text.showUrls),
    },
    images: {
      show: bool(i.show, d.images.show),
      grayscale: bool(i.grayscale, d.images.grayscale),
      maxHeight: text(i.maxHeight, d.images.maxHeight),
      avoidSplit: bool(i.avoidSplit, d.images.avoidSplit),
    },
    links: {
      index: bool(l.index, d.links.index),
      numbers: bool(l.numbers, d.links.numbers),
    },
    elements,
    customCss: typeof src.customCss === 'string' ? src.customCss.slice(0, MAX_CUSTOM_CSS) : '',
  };
}

/** Key order independent, so two equal settings objects always compare equal. */
export function stableStringify(value) {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function settingsEqual(a, b) {
  return stableStringify(normalizeSettings(a)) === stableStringify(normalizeSettings(b));
}

export function cloneSettings(settings) {
  return normalizeSettings(JSON.parse(JSON.stringify(settings)));
}

// ------------------------------------------------------------------ built-in presets
// Written as overrides on top of DEFAULT_SETTINGS; they are normalised when used.

export const BUILTIN_PRESETS = [
  {
    id: 'builtin:default',
    name: 'Default',
    settings: {},
  },
  {
    id: 'builtin:two-column',
    name: 'Two columns',
    settings: {
      page: { paper: 'letter', margin: '0.5in 0.75in 0.5in 0.75in' },
      columns: { count: 2, gap: '1.6em', ruleWidth: '1px', ruleColor: '#bbbbbb' },
      text: { fontSize: '10.5pt', lineHeight: '1.4', align: 'justify', hyphens: true, paragraphGap: '0.6em' },
      elements: {
        h2: { fontFamily: 'Arial, Helvetica, sans-serif', fontSize: '16px', fontWeight: '700' },
        h3: { fontFamily: 'Arial, Helvetica, sans-serif', fontSize: '13px', fontWeight: '700' },
      },
    },
  },
  {
    id: 'builtin:newspaper',
    name: 'Newspaper (3 columns)',
    settings: {
      page: { paper: 'letter', orientation: 'landscape', margin: '0.5in' },
      columns: { count: 3, gap: '1.4em', ruleWidth: '1px', ruleStyle: 'solid', ruleColor: '#999999' },
      text: { fontFamily: '"Times New Roman", Times, serif', fontSize: '10pt', lineHeight: '1.3', align: 'justify', hyphens: true, paragraphGap: '0.5em' },
      images: { grayscale: true },
      elements: {
        title: { fontFamily: 'Georgia, serif', fontSize: '30px', fontWeight: '800', lineHeight: '1.1' },
        h2: { fontFamily: 'Arial, Helvetica, sans-serif', fontSize: '14px', fontWeight: '700', extra: 'text-transform: uppercase; letter-spacing: 0.04em' },
        figcaption: { fontFamily: 'Arial, Helvetica, sans-serif', fontSize: '8pt' },
      },
    },
  },
  {
    id: 'builtin:large-print',
    name: 'Large print',
    settings: {
      page: { paper: 'letter', margin: '1in' },
      text: { fontFamily: 'Verdana, Geneva, sans-serif', fontSize: '20px', lineHeight: '1.7', paragraphGap: '1em', linkStyle: 'underline' },
      header: { favicon: false, url: false },
    },
  },
  {
    id: 'builtin:compact',
    name: 'Compact (save paper)',
    settings: {
      page: { margin: '0.4in' },
      columns: { count: 2, gap: '1.2em' },
      text: { fontFamily: 'Arial, Helvetica, sans-serif', fontSize: '9pt', lineHeight: '1.3', paragraphGap: '0.4em' },
      images: { maxHeight: '3in' },
      header: { byline: false, favicon: false, url: false },
    },
  },
];

export const DEFAULT_PRESET_ID = 'builtin:default';

export function builtinPreset(id) {
  const found = BUILTIN_PRESETS.find((p) => p.id === id);
  return found ? { ...found, settings: normalizeSettings(found.settings) } : null;
}
