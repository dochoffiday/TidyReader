// Turns a settings object into CSS. Pure, no DOM, unit-testable in Node.
//
// The article lives in a shadow root:
//
//   <div id="pf-page">            the "sheet": width, padding (= page margin), base font
//     <article id="pf-content">   columns live here
//       <header class="pf-header">...</header>
//       ...cleaned content...
//
// Everything generated here is wrapped in :where(...) so it has zero specificity. That means
// plain selectors in the user's custom CSS ("h2 { ... }") always win over the generated rules,
// no matter what order they were written in.
//
// @page rules are ignored inside shadow trees, so they are returned separately (`pageCss`) and
// the viewer puts them in the main document. @page rules found in the user's custom CSS are
// hoisted there too.

import { DEFAULT_SETTINGS, ELEMENT_ROWS, HEADING_SCALE, PAPERS, normalizeSettings } from './settings.js';

const orDefault = (value, fallback) => (value && String(value).trim() ? value : fallback);

// ======================================================================================
// TITLE-BLOCK SPACING: edit these to taste. Any CSS length works (em, px, in, 0 ...).
// After changing a value, reload the add-on (about:debugging -> This Firefox -> Reload).
// You can also change them without touching code: put e.g. `.pf-by { margin-top: .4em }`
// in the Custom CSS box in the viewer.
//
//     title
//     subtitle                                          <- titleToSubtitle above the subtitle
//     ----------------------------------------          <- aboveRule between the text and the rule
//     [icon] address                                    <- ruleToAddress above this row
//     site name                                         <- betweenRows above this row
//     author ............................... date     <- betweenRows above this row
//                                                       <- toArticle below the author
// ======================================================================================
export const HEADER_SPACING = Object.freeze({
  titleToSubtitle: '.25em', // the title -> the subtitle (measured in the subtitle's own text size)
  aboveRule: '.6em', //        the title or subtitle -> the rule under them
  ruleToAddress: '.95em', //   the rule -> the address row (measured in the small header text size)
  betweenRows: '.25rem', //         address row -> site name -> author row (the gap between the rows)
  toArticle: '1.2em', //       the last line of the title block -> the first line of the article
});

/** Wrap one or more comma-separated selectors, scoped to the content root, in a zero-specificity :where(). */
const scoped = (selectors) =>
  ':where(' + selectors.split(',').map((s) => '#pf-content ' + s.trim()).join(', ') + ')';

/**
 * Pulls top-level @page rules out of a stylesheet so they can be placed in the main document.
 * Understands comments, strings and nested braces.
 */
export function splitPageRules(css) {
  const pages = [];
  let rest = '';
  let depth = 0;
  let i = 0;
  const n = css.length;
  while (i < n) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      rest += css.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n && css[j] !== ch) {
        if (css[j] === '\\') j++;
        j++;
      }
      rest += css.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (depth === 0 && ch === '@' && /^@page\b/i.test(css.slice(i, i + 6))) {
      const open = css.indexOf('{', i);
      if (open < 0) {
        rest += css.slice(i);
        break;
      }
      let d = 1;
      let j = open + 1;
      while (j < n && d > 0) {
        if (css[j] === '{') d++;
        else if (css[j] === '}') d--;
        j++;
      }
      pages.push(css.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    rest += ch;
    i++;
  }
  return { pages, rest };
}

/** Width of the on-screen "sheet", so the preview wraps text roughly like the printed page will. */
export function sheetWidth(page) {
  const paper = PAPERS[page.paper];
  if (!paper || !paper.size) return page.orientation === 'landscape' ? '11in' : '8.5in';
  return page.orientation === 'landscape' ? paper.size[1] : paper.size[0];
}

function declarations(pairs) {
  return pairs
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
}

export function buildCss(input) {
  const s = normalizeSettings(input);
  const { text, columns, images, page, header, links } = s;
  const D = DEFAULT_SETTINGS;

  const family = orDefault(text.fontFamily, D.text.fontFamily);
  const size = orDefault(text.fontSize, D.text.fontSize);
  const lineHeight = orDefault(text.lineHeight, D.text.lineHeight);
  const color = orDefault(text.color, D.text.color);
  const gap = orDefault(text.paragraphGap, D.text.paragraphGap);
  const colGap = orDefault(columns.gap, D.columns.gap);
  const multi = columns.count > 1;

  const css = [];

  // ---- the sheet
  css.push(
    `:where(#pf-page){` +
      declarations([
        ['--pf-font', family],
        ['--pf-size', size],
        ['--pf-line', lineHeight],
        ['--pf-color', color],
        ['--pf-gap', gap],
        ['--pf-columns', String(columns.count)],
        ['--pf-column-gap', colGap],
        ['box-sizing', 'border-box'],
        ['width', `min(100%, ${sheetWidth(page)})`],
        ['margin', '0 auto'],
        ['padding', orDefault(page.margin, D.page.margin)],
        ['background', '#fff'],
        ['color', 'var(--pf-color)'],
        ['font-family', 'var(--pf-font)'],
        ['font-size', 'var(--pf-size)'],
        ['line-height', 'var(--pf-line)'],
        ['text-align', text.align],
        ['hyphens', text.hyphens ? 'auto' : 'manual'],
        ['overflow-wrap', 'break-word'],
        ['box-shadow', '0 1px 6px rgba(0,0,0,.28)'],
      ]) +
      `}`,
    `@media print{:where(#pf-page){width:auto;margin:0;padding:0;box-shadow:none;background:none}}`,
  );

  // ---- columns
  if (multi) {
    const rule =
      columns.ruleWidth && columns.ruleWidth !== '0'
        ? `${columns.ruleWidth} ${columns.ruleStyle} ${orDefault(columns.ruleColor, D.columns.ruleColor)}`
        : '';
    css.push(
      `:where(#pf-content){` +
        declarations([
          ['column-count', String(columns.count)],
          ['column-gap', colGap],
          ['column-fill', columns.fill],
          ['column-rule', rule],
        ]) +
        `}`,
    );
  }

  // ---- element defaults
  const headingRules = Object.entries(HEADING_SCALE).map(
    ([tag, fs]) => `${scoped(tag)}{font-size:${fs}}`,
  );
  css.push(
    `${scoped('h1,h2,h3,h4,h5,h6')}{font-weight:700;line-height:1.25;margin:1.1em 0 .4em;break-after:avoid}`,
    ...headingRules,
    `${scoped('p')}{margin:0 0 var(--pf-gap);orphans:3;widows:3}`,
    `${scoped('ul,ol')}{margin:0 0 var(--pf-gap);padding-left:1.5em}`,
    `${scoped('li')}{margin:0 0 .25em}`,
    `${scoped('blockquote')}{margin:1em 0;padding:0 0 0 1em;border-left:3px solid #c8c8c8;color:#444}`,
    `${scoped('pre')}{font-family:Consolas,"Courier New",monospace;font-size:.9em;line-height:1.35;background:#f4f4f4;padding:.6em .8em;white-space:pre-wrap;overflow-wrap:anywhere;margin:1em 0}`,
    `${scoped('code')}{font-family:Consolas,"Courier New",monospace;font-size:.92em}`,
    `${scoped('hr')}{border:0;border-top:1px solid #c8c8c8;margin:1.2em 0}`,
    `${scoped('figure')}{margin:1em 0}`,
    `${scoped('figcaption')}{font-size:.85em;color:#555;margin-top:.3em}`,
    `${scoped('table')}{border-collapse:collapse;max-width:100%;margin:1em 0}`,
    `${scoped('td,th')}{border:1px solid #bbb;padding:.3em .5em;vertical-align:top;text-align:left}`,
    `${scoped('th')}{background:#f0f0f0}`,
    `${scoped('tr')}{break-inside:avoid}`,
  );

  // ---- header: title and subtitle, a rule, then [favicon + address], site name, [author ... date].
  // Emitted after the element defaults on purpose: .pf-title is an <h1>, and the generic heading
  // margins would otherwise win and silently override HEADER_SPACING. Parts are hidden with CSS so
  // toggling never rebuilds the DOM. (The favicon's own size rule comes after the image rules below,
  // because the generic img rule would otherwise override it.)
  css.push(
    `${scoped('.pf-header')}{margin:0 0 ${HEADER_SPACING.toArticle}${multi && columns.headerSpan ? ';column-span:all' : ''}}`,
    `${scoped('.pf-top')}{padding-bottom:${HEADER_SPACING.aboveRule};border-bottom:1px solid #c8c8c8}`,
    `${scoped('.pf-title')}{margin:0}`,
    `${scoped('.pf-subtitle')}{margin:${HEADER_SPACING.titleToSubtitle} 0 0;font-size:1.15em;font-weight:400;line-height:1.35;color:#444}`,
    `${scoped('.pf-meta')}{display:flex;flex-direction:column;gap:${HEADER_SPACING.betweenRows};margin-top:${HEADER_SPACING.ruleToAddress};font-size:.85em;line-height:1.45;color:#555}`,
    `${scoped('.pf-source')}{display:flex;align-items:center;gap:1em}`,
    `${scoped('.pf-origin')}{display:flex;align-items:center;gap:.4em;min-width:0}`,
    `${scoped('.pf-url')}{min-width:0;overflow-wrap:anywhere}`,
    `${scoped('.pf-credit')}{display:flex;align-items:baseline;justify-content:space-between;gap:1em}`,
    `${scoped('.pf-by')}{min-width:0}`,
    `${scoped('.pf-date')}{flex:none;margin-left:auto;white-space:nowrap}`,
  );
  const hidden = [];
  if (!header.title) hidden.push('.pf-title');
  if (!header.subtitle) hidden.push('.pf-subtitle');
  if (!header.title && !header.subtitle) hidden.push('.pf-top'); // no rule under nothing
  if (!header.favicon) hidden.push('.pf-favicon');
  if (!header.url) hidden.push('.pf-url');
  if (!header.date) hidden.push('.pf-date');
  if (!header.site) hidden.push('.pf-site');
  if (!header.byline) hidden.push('.pf-by');
  // A row with nothing left in it would still take its gap.
  if (!header.favicon && !header.url) hidden.push('.pf-source');
  if (!header.byline && !header.date) hidden.push('.pf-credit');
  if (hidden.length) css.push(`${scoped(hidden.join(','))}{display:none}`);

  // The first block gets no space above it: the content's very first block, and whatever follows the
  // title block (which already has its own bottom spacing). Headings carry a big top margin that
  // is only useful between sections. Wrapper <div>s are followed down a few levels, because the
  // extracted article usually arrives wrapped. This comes after the element defaults and before the
  // per-element rows, so an explicit "margin-top" in Element styles or custom CSS still wins.
  const chain = (head) => Array.from({ length: 4 }, (_, i) => head + ' > :first-child'.repeat(i));
  css.push(`${scoped([...chain('> :first-child'), ...chain('> .pf-header + *')].join(','))}{margin-top:0}`);

  // ---- links
  if (text.linkStyle === 'plain') {
    css.push(`${scoped('a')}{color:inherit;text-decoration:none}`);
  } else if (text.linkStyle === 'color') {
    css.push(`${scoped('a')}{color:#0b57d0;text-decoration:underline}`);
  } else {
    css.push(`${scoped('a')}{color:inherit;text-decoration:underline}`);
  }
  if (text.showUrls) {
    // A link that is in the list at the end is found there: it does not get its address here as well.
    const printed = links.index ? 'a[href^="http"]:not([data-pf-ref])' : 'a[href^="http"]';
    css.push(`${scoped(printed)}::after{content:" (" attr(href) ")";font-size:.8em;color:#555;overflow-wrap:anywhere}`);
  }

  // ---- "Links at the end" (lib/links.js): a bracketed number after each listed link, and the list itself.
  // The list is outside #pf-content (below the columns and below any footnotes), so it is styled here
  // with :where() directly, and the Element styles / "p" and "a" rules above do not reach it.
  // A bracketed number rather than a superscript, so it cannot be mistaken for a footnote.
  if (links.index) {
    if (links.numbers) {
      css.push(
        `${scoped('a[data-pf-ref]')}::after{content:"[" attr(data-pf-ref) "]";display:inline-block;margin-left:.15em;font-size:.72em;font-weight:400;font-style:normal;line-height:1;text-decoration:none;white-space:nowrap;color:#555}`,
      );
    }
    const list = ':where(#pf-links)';
    css.push(
      `${list}{margin:1.6em 0 0;padding-top:1rem;border-top:1px solid #c8c8c8;font-size:.82em;line-height:1.4;color:#333}`,
      `${list} :where(.pf-links-title){margin:0 0 .5em;font-size:1.15em;font-weight:700;line-height:1.25;break-after:avoid}`,
      `${list} :where(.pf-links-list){margin:0;padding:0;list-style:none}`,
      // [n] hangs in the margin so the second line of a long entry lines up under the first.
      `${list} :where(li){margin:0 0 .3em;padding-left:${links.numbers ? '2.8em' : '0'};text-indent:${links.numbers ? '-2.8em' : '0'};break-inside:avoid;overflow-wrap:anywhere}`,
      links.numbers
        ? `${list} :where(.pf-ref-n){display:inline-block;min-width:2.5em;text-indent:0;color:#555}`
        : `${list} :where(.pf-ref-n){display:none}`,
      `${list} :where(.pf-ref-url){color:#444;text-decoration:none;overflow-wrap:anywhere}`,
    );
  }

  // ---- images
  css.push(
    `${scoped('img')}{max-width:100%;height:auto${images.avoidSplit ? ';break-inside:avoid' : ''}${
      images.maxHeight ? `;max-height:${images.maxHeight};width:auto;object-fit:contain` : ''
    }${images.grayscale ? ';filter:grayscale(1)' : ''}}`,
  );
  if (images.avoidSplit) css.push(`${scoped('figure')}{break-inside:avoid}`);
  // The recipe card's photo (role="doc-cover") is a thumbnail at the side, with the description and times beside
  // it, not a full-width hero; the user's own height limit, if any, replaces ours.
  css.push(`${scoped('figure[role="doc-cover"]')}{float:right;max-width:40%;margin:.2em 0 .8em 1.4em}`);
  if (!images.maxHeight) css.push(`${scoped('figure[role="doc-cover"] img')}{max-height:2.2in;width:auto;object-fit:contain}`);
  if (!images.show) css.push(`${scoped('img:not(.pf-favicon),picture')}{display:none}`);
  css.push(`${scoped('.pf-favicon')}{width:1.15em;height:1.15em;max-width:none;max-height:none;flex:none;object-fit:contain}`);

  // ---- per-element overrides (blank = inherit from the defaults above)
  const emitRow = (row) => {
    const e = s.elements[row.key];
    if (!e) return;
    const body = [
      declarations([
        ['font-family', e.fontFamily],
        ['font-size', e.fontSize],
        ['font-weight', e.fontWeight],
        ['font-style', e.fontStyle],
        ['line-height', e.lineHeight],
        ['color', e.color],
      ]),
      e.extra,
    ]
      .filter(Boolean)
      .join(';');
    if (body) css.push(`${scoped(row.selector)}{${body}}`);
  };
  ELEMENT_ROWS.filter((r) => !r.late).forEach(emitRow);
  ELEMENT_ROWS.filter((r) => r.late).forEach(emitRow);

  // Code inside <pre> follows the <pre> rule, whatever the inline-code rule says.
  css.push(`${scoped('pre code')}{font:inherit;color:inherit;background:none;padding:0}`);

  // ---- marks made with the Span / Break tools
  css.push(
    `${scoped('[data-pf-span]')}{column-span:all}`,
    `${scoped('[data-pf-break="page"]')}{break-before:page}`,
    `${scoped('[data-pf-break="column"]')}{break-before:column}`,
  );

  // ---- @page (document level) + user CSS (last, so it wins ties)
  const { pages: userPages, rest: userCss } = splitPageRules(s.customCss);
  const pageDecl = [];
  if (page.paper !== 'auto') pageDecl.push(`size:${page.paper} ${page.orientation}`);
  else if (page.orientation === 'landscape') pageDecl.push('size:landscape');
  if (page.margin) pageDecl.push(`margin:${page.margin}`);
  const pageCss = [pageDecl.length ? `@page{${pageDecl.join(';')}}` : '', ...userPages].filter(Boolean).join('\n');

  if (userCss.trim()) css.push('/* custom CSS */', userCss);

  return { pageCss, contentCss: css.join('\n') };
}
