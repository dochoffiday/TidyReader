// Turns the cleaned, edited article (the DOM inside the viewer) into Markdown. It only has to understand
// what DOMPurify lets through, which is a small, regular subset of HTML, so it is a plain tree walk.
//
//   htmlToMarkdown(root, { images })            body text only (the title block, .pf-header, is skipped)
//   buildMarkdownDocument(job, root, prefs)     properties + title + body + footnotes, ready to save
//
// Footnotes: <sup role="doc-noteref">3</sup> in the text becomes [^3], and each
// <div role="doc-footnote"> becomes a "[^3]: ..." definition at the end (see content/extract.js).

import { frontMatter } from './export.js';

const INLINE = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'font', 'i', 'img', 'ins', 'kbd',
  'mark', 'picture', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'tt', 'u', 'var', 'wbr',
]);
const BLOCK_SELECTOR = 'p, div, ul, ol, li, blockquote, pre, table, h1, h2, h3, h4, h5, h6, hr, figure, section, article, dl';
const BREAK = '\u0001'; // stands for a hard line break until the paragraph is tidied
const MAX_DATA_IMAGE = 1000; // a longer data: URI is a picture's whole content, not a link worth keeping

const collapse = (s) => s.replace(/\s+/g, ' ');

// ------------------------------------------------------------------ escaping

function escapeInline(s) {
  return s
    .replace(/[\\`*[\]]/g, '\\$&')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_') // snake_case is left alone
    .replace(/<(?=[A-Za-z/!?])/g, '\\<')
    .replace(/~~/g, '\\~\\~');
}

/** A line that would turn into a heading, list, quote or rule gets a backslash. */
function escapeLineStarts(paragraph) {
  return paragraph
    .split('\n')
    .map((line) => {
      const t = line.match(/^(\s*)(.*)$/);
      const [, lead, body] = t;
      if (/^#{1,6}(\s|$)/.test(body)) return lead + '\\' + body;
      if (/^>/.test(body)) return lead + '\\' + body;
      if (/^[-+]\s/.test(body) || /^[-+]$/.test(body)) return lead + '\\' + body;
      if (/^(-{3,}|={3,}|_{3,})\s*$/.test(body)) return lead + '\\' + body;
      if (/^\d+[.)](\s|$)/.test(body)) return lead + body.replace(/^(\d+)([.)])/, '$1\\$2');
      return line;
    })
    .join('\n');
}

const encodeUrl = (url) => url.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');

function wrapInline(mark, inner) {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  return m[2] ? m[1] + mark + m[2] + mark + m[3] : inner; // "** word **" is not emphasis: move the spaces out
}

// ------------------------------------------------------------------ inline

function noteNumber(el) {
  const sup = el.querySelector('sup');
  const n = sup && /^\d{1,4}$/.exec(sup.textContent.trim());
  return n ? n[0] : '';
}

function inlineNodes(nodes, ctx) {
  let out = '';
  for (const node of nodes) out += inlineNode(node, ctx);
  return out;
}

function inlineNode(node, ctx) {
  if (node.nodeType === 3) return escapeInline(collapse(node.nodeValue));
  if (node.nodeType !== 1) return '';
  const name = node.localName;
  const inner = () => inlineNodes(node.childNodes, ctx);
  switch (name) {
    case 'br':
      return BREAK;
    case 'strong':
    case 'b':
      return wrapInline('**', inner());
    case 'em':
    case 'i':
    case 'cite':
    case 'dfn':
      return wrapInline('*', inner());
    case 's':
    case 'del':
    case 'strike':
      return wrapInline('~~', inner());
    case 'mark':
      return wrapInline('==', inner());
    case 'code':
    case 'kbd':
    case 'samp':
    case 'tt': {
      const code = node.textContent.replace(/\s+/g, ' ').trim();
      if (!code) return '';
      const fence = '`'.repeat(Math.max(...[0, ...(code.match(/`+/g) || []).map((m) => m.length)]) + 1);
      return fence + (code.startsWith('`') || code.endsWith('`') ? ` ${code} ` : code) + fence;
    }
    case 'a': {
      const text = inner();
      const href = (node.getAttribute('href') || '').trim();
      if (!text.trim()) return '';
      if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return text; // a link to nowhere
      return `[${text.trim()}](${encodeUrl(href)})`;
    }
    case 'img': {
      if (!ctx.images) return '';
      const src = (node.getAttribute('src') || '').trim();
      if (!src || (src.startsWith('data:') && src.length > MAX_DATA_IMAGE)) return '';
      const alt = collapse(node.getAttribute('alt') || '').trim().replace(/[[\]]/g, '');
      return `![${alt}](${encodeUrl(src)})`;
    }
    case 'sup': {
      const n = node.getAttribute('role') === 'doc-noteref' ? node.textContent.trim() : '';
      if (n && ctx.notes.has(n)) return `[^${n}]`;
      const t = inner();
      return t.trim() ? `<sup>${t}</sup>` : '';
    }
    case 'sub': {
      const t = inner();
      return t.trim() ? `<sub>${t}</sub>` : '';
    }
    case 'q':
      return `“${inner()}”`;
    case 'wbr':
      return '';
    default:
      return inner(); // span, abbr, time, picture, u, ins, font ...
  }
}

/** The inline content of `nodes` as one tidy line (or lines, where there are hard breaks). */
function inlineText(nodes, ctx) {
  return inlineNodes(nodes, ctx)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ ?\u0001 ?/g, BREAK)
    .replace(/^\u0001+|\u0001+$/g, '')
    .replace(/\u0001+/g, '  \n')
    .trim();
}

// ------------------------------------------------------------------ blocks

const hasBlock = (el) => !!el.querySelector(BLOCK_SELECTOR);

/**
 * The children of `parent` as blocks separated by blank lines. Runs of inline content become
 * paragraphs. With `tight`, a list right after the text of a list item sits directly under it.
 */
function convertBlocks(parent, ctx, { tight = false } = {}) {
  const blocks = []; // { md, kind }
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const t = inlineText(run, ctx);
    if (t) blocks.push({ md: escapeLineStarts(t), kind: 'para' });
    run = [];
  };
  for (const node of parent.childNodes) {
    if (node.nodeType === 3) {
      run.push(node);
      continue;
    }
    if (node.nodeType !== 1 || ctx.skip.has(node)) continue;
    if (INLINE.has(node.localName) && !hasBlock(node)) {
      run.push(node);
      continue;
    }
    flush();
    const md = convertBlock(node, ctx);
    if (md) blocks.push({ md, kind: /^(ul|ol)$/.test(node.localName) ? 'list' : 'block' });
  }
  flush();
  return blocks
    .map((b, i) => (i === 0 ? '' : tight && b.kind === 'list' && blocks[i - 1].kind === 'para' ? '\n' : '\n\n') + b.md)
    .join('');
}

function convertBlock(el, ctx) {
  const name = el.localName;
  if (el.classList.contains('pf-header')) return '';
  if (/^h[1-6]$/.test(name)) {
    const t = inlineText(el.childNodes, ctx).replace(/\s*\n\s*/g, ' ');
    return t ? '#'.repeat(Number(name[1])) + ' ' + t : '';
  }
  switch (name) {
    case 'p':
      return hasBlock(el) ? convertBlocks(el, ctx) : escapeLineStarts(inlineText(el.childNodes, ctx));
    case 'blockquote': {
      const inner = convertBlocks(el, ctx);
      return inner ? inner.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n') : '';
    }
    case 'ul':
    case 'ol':
      return convertList(el, ctx);
    case 'pre': {
      const code = el.textContent.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
      if (!code.trim()) return '';
      const fence = '`'.repeat(Math.max(2, ...(code.match(/`+/g) || []).map((m) => m.length)) + 1);
      return `${fence}\n${code}\n${fence}`;
    }
    case 'hr':
      return '---';
    case 'table':
      return convertTable(el, ctx);
    case 'figcaption': {
      const t = inlineText(el.childNodes, ctx);
      return t ? wrapInline('*', t) : '';
    }
    case 'summary':
    case 'dt': {
      const t = inlineText(el.childNodes, ctx);
      return t ? wrapInline('**', t) : '';
    }
    case 'br':
      return '';
    default:
      return convertBlocks(el, ctx); // div, section, figure, dl, dd, details, li outside a list ...
  }
}

function convertList(list, ctx) {
  const ordered = list.localName === 'ol';
  let n = parseInt(list.getAttribute('start'), 10);
  if (!Number.isFinite(n)) n = 1;
  const items = [];
  for (const li of list.children) {
    if (ctx.skip.has(li)) continue;
    const body = convertBlocks(li, ctx, { tight: true });
    if (!body.trim()) continue;
    const marker = ordered ? `${n++}. ` : '- ';
    const pad = ' '.repeat(marker.length);
    items.push(body.split('\n').map((line, i) => (i === 0 ? marker + line : line ? pad + line : line)).join('\n'));
  }
  return items.join('\n');
}

function convertTable(table, ctx) {
  const rows = [...table.querySelectorAll('tr')].filter((tr) => tr.closest('table') === table);
  const cell = (c) =>
    convertBlocks(c, ctx)
      .split(/ *\n+/) // paragraphs and hard breaks both become <br>: a table row has to stay on one line
      .join('<br>')
      .replace(/\|/g, '\\|')
      .trim();
  const grid = rows.map((tr) => [...tr.children].filter((c) => /^t[dh]$/.test(c.localName)).map(cell)).filter((r) => r.length);
  if (!grid.length) return '';
  const width = Math.max(...grid.map((r) => r.length));
  const line = (r) => '| ' + [...r, ...Array(width - r.length).fill('')].join(' | ') + ' |';
  return [line(grid[0]), line(Array(width).fill('---')), ...grid.slice(1).map(line)].join('\n');
}

// ------------------------------------------------------------------ public

/** Body text and footnote definitions as Markdown. */
export function htmlToMarkdown(root, { images = true } = {}) {
  const noteEls = [...root.querySelectorAll('[role="doc-footnote"]')];
  const notes = new Map(); // number -> element
  for (const el of noteEls) {
    const n = noteNumber(el);
    if (n && !notes.has(n)) notes.set(n, el);
  }
  const ctx = { images, notes, skip: new Set(noteEls) };

  const body = convertBlocks(root, ctx);

  const definitions = [];
  for (const [n, el] of notes) {
    // The number sits in a <sup> at the start of the note: it is the marker, not part of the text.
    const copy = el.cloneNode(true);
    const sup = copy.querySelector('sup');
    if (sup) sup.remove();
    const text = convertBlocks(copy, { images, notes: new Map(), skip: new Set() });
    if (!text.trim()) continue;
    definitions.push(`[^${n}]: ` + text.split('\n').map((l, i) => (i === 0 || !l ? l : '    ' + l)).join('\n'));
  }
  return [body, definitions.join('\n\n')].filter((p) => p.trim()).join('\n\n');
}

/** The finished note: properties, title, subtitle, body and footnotes. */
export function buildMarkdownDocument(job, root, prefs, now = new Date()) {
  const m = prefs.markdown;
  const oneLine = (s) => escapeInline(collapse(String(s || '')).trim());
  const parts = [];
  if (m.properties) parts.push(frontMatter(job, m, now));
  if (m.titleHeading && job.title) parts.push('# ' + oneLine(job.title));
  if (job.subtitle) parts.push('*' + oneLine(job.subtitle) + '*');
  const body = htmlToMarkdown(root, { images: m.images });
  if (body) parts.push(body);
  return parts.join('\n\n') + '\n';
}
