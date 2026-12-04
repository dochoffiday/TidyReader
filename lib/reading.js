// The text the RSVP reader shows: the article's paragraphs, headings, list items, quotes and table
// cells in reading order, one string per block. It reads the live, edited article (so deleted parts
// are not read) and leaves out the title block, footnotes and footnote numbers.

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'IMG', 'SVG', 'HR', 'VIDEO', 'AUDIO', 'IFRAME', 'CANVAS']);
const BLOCK = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD', 'BLOCKQUOTE', 'PRE',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'FIGURE', 'FIGCAPTION', 'SECTION',
  'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'NAV', 'DETAILS', 'SUMMARY', 'ADDRESS', 'FORM', 'FIELDSET',
]);

const skipped = (el) =>
  SKIP.has(el.tagName.toUpperCase()) ||
  el.classList.contains('pf-header') ||
  el.getAttribute('role') === 'doc-footnote' ||
  el.getAttribute('role') === 'doc-noteref';

/**
 * @param {Element} root   the article element
 * @param {{ title?: string }} [options]  `title`: read first, as its own block (leave empty to skip it)
 * @returns {string[]}
 */
export function readingBlocks(root, { title = '' } = {}) {
  const blocks = [];
  if (title && title.trim()) blocks.push(title.trim());
  let run = '';
  const flush = () => {
    const text = run.replace(/\s+/g, ' ').trim();
    if (text) blocks.push(text);
    run = '';
  };
  (function walk(node) {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        run += child.nodeValue;
      } else if (child.nodeType === 1) {
        if (skipped(child)) continue;
        if (child.tagName === 'BR') run += ' ';
        else if (BLOCK.has(child.tagName.toUpperCase())) {
          flush();
          walk(child);
          flush();
        } else walk(child); // inline: part of the current block
      }
    }
  })(root);
  flush();
  return blocks;
}
