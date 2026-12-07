// Changing what the article says: typing into it (the Edit tool) and rewriting the HTML of a block
// (Actions → Edit HTML…). Both change the live article, and the viewer records them in the undo history.

import { pruneEmpty, serialize } from './dom-ops.js';
import { PURIFY_CONFIG } from './content.js';

// ------------------------------------------------------------------ typing

/**
 * Makes the article editable while the Edit tool is on.
 *
 * `onCommit` is called after a pause in typing, when the focus leaves the article, and by flush() / stop(),
 * and only if something was typed since the last time. `onExit` is called when Esc is pressed.
 * Pasting inserts plain text only (a page's own markup and styles stay out; Edit HTML is there for markup),
 * and dropping is off for the same reason.
 */
export function createTyping({ root, onCommit, onExit = () => {}, delay = 1000 }) {
  const doc = root.ownerDocument;
  let on = false;
  let timer = null;

  function flush() {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    onCommit();
  }

  const listeners = {
    input: () => {
      clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    focusout: flush,
    paste: (e) => {
      e.preventDefault();
      const text = e.clipboardData && e.clipboardData.getData('text/plain');
      if (text) doc.execCommand('insertText', false, text);
    },
    drop: (e) => e.preventDefault(),
    keydown: (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onExit();
    },
  };

  return {
    start() {
      if (on) return;
      on = true;
      root.setAttribute('contenteditable', 'true');
      doc.execCommand('defaultParagraphSeparator', false, 'p'); // Enter makes a paragraph, styled like the others
      for (const [type, fn] of Object.entries(listeners)) root.addEventListener(type, fn);
    },
    stop() {
      if (!on) return;
      flush();
      on = false;
      for (const [type, fn] of Object.entries(listeners)) root.removeEventListener(type, fn);
      root.blur();
      root.removeAttribute('contenteditable');
    },
    flush,
    get active() {
      return on;
    },
  };
}

// ------------------------------------------------------------------ Edit HTML

/**
 * Sanitiser settings for HTML the user typed. Still no scripts, event handlers, frames, forms or <style>
 * (the same tag list as for page content), but style="", class="" and the Span / Break marks are theirs to use.
 */
export const EDIT_CONFIG = {
  ...PURIFY_CONFIG,
  FORBID_ATTR: ['id', 'name', 'srcset', 'sizes', 'loading'],
  ADD_ATTR: ['data-pf-span', 'data-pf-break'],
  RETURN_DOM_FRAGMENT: true,
};

/**
 * The blocks Edit HTML works on: the picked elements in page order, if they are one element or a run of
 * neighbours. Returns null when they are apart (rewriting them together would move things around).
 */
export function editRun(root, els) {
  const picked = new Set(els.filter((e) => e && e !== root && root.contains(e)));
  const top = [...picked].filter((e) => {
    for (let p = e.parentElement; p && p !== root; p = p.parentElement) if (picked.has(p)) return false;
    return true;
  });
  top.sort((a, b) => (a.compareDocumentPosition(b) & 4 /* b follows a */ ? -1 : 1));
  if (!top.length) return null;
  for (let i = 1; i < top.length; i++) if (top[i - 1].nextElementSibling !== top[i]) return null;
  return top;
}

/** The run's nodes, including any loose text between its first and last element. */
function nodesOf(run) {
  const nodes = [];
  for (let n = run[0]; n; n = n.nextSibling) {
    nodes.push(n);
    if (n === run[run.length - 1]) break;
  }
  return nodes;
}

const BLOCK_BREAK = /(<\/(?:p|div|li|ul|ol|h[1-6]|blockquote|figure|figcaption|table|thead|tbody|tfoot|tr|td|th|caption|section|article|header|footer|aside|nav|dl|dt|dd|pre)>|<(?:ul|ol|table|thead|tbody|tfoot|tr|blockquote|figure|dl)(?: [^>]*)?>)(?=<)/g;

/** One block tag per line, so the text box is readable. Inside <pre>, where a new line shows, nothing is added. */
const onLines = (html) =>
  html
    .split(/(<pre[\s>][\s\S]*?<\/pre>)/)
    .map((part, i) => (i % 2 ? part : part.replace(BLOCK_BREAK, '$1\n')))
    .join('');

/** The HTML to show for a run: what is in the article, minus what TidyReader added and will add again. */
export function htmlOf(run) {
  const box = run[0].ownerDocument.createElement('div');
  box.append(...nodesOf(run).map((n) => n.cloneNode(true)));
  for (const a of box.querySelectorAll('a[target="_blank"]')) a.removeAttribute('target');
  for (const a of box.querySelectorAll('a[rel="noopener noreferrer"]')) a.removeAttribute('rel');
  for (const img of box.querySelectorAll('img[referrerpolicy="no-referrer"]')) img.removeAttribute('referrerpolicy');
  return onLines(serialize(box)).trim();
}

// A table's parts only survive parsing inside a table: [what goes before, after, where the result then is].
const CELL = ['<table><tbody><tr>', '</tr></tbody></table>', 'tr'];
const PART = ['<table>', '</table>', 'table'];
const CONTEXT = {
  td: CELL,
  th: CELL,
  tr: ['<table><tbody>', '</tbody></table>', 'tbody'],
  thead: PART,
  tbody: PART,
  tfoot: PART,
  caption: PART,
};

/** What the sanitiser took out, as tag and attribute names, for telling the user. */
function removedNames(removed) {
  const names = removed.map((r) => (r.attribute ? r.attribute.name : r.element && r.element.nodeName.toLowerCase()));
  return [...new Set(names.filter((n) => n && !['body', 'remove', '#comment'].includes(n)))];
}

/**
 * Replaces the run with `html`, sanitised. Empty HTML deletes the run (and any wrapper that leaves empty).
 *
 * @param {object} purify  DOMPurify (sanitize() and removed)
 * @returns {{ elements: Element[], removed: string[] }}
 */
export function replaceRun(root, run, html, purify) {
  const context = CONTEXT[run[0].localName];
  const clean = purify.sanitize(context ? context[0] + html + context[1] : html, EDIT_CONFIG);
  const removed = removedNames(purify.removed || []);
  const from = context ? clean.querySelector(context[2]) : clean;
  const nodes = from ? [...from.childNodes] : [];

  const parent = run[0].parentNode;
  const old = nodesOf(run);
  old[0].before(...nodes);
  for (const n of old) n.remove();

  const elements = nodes.filter((n) => n.nodeType === 1);
  if (!elements.length && !nodes.some((n) => n.nodeType === 3 && n.textContent.trim())) pruneEmpty(parent, root);

  // The same care page content gets: links open apart from the viewer, images send no referrer.
  for (const el of elements) {
    for (const a of [el, ...el.querySelectorAll('a[href]')].filter((n) => n.matches('a[href]'))) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
    for (const img of [el, ...el.querySelectorAll('img')].filter((n) => n.matches('img'))) img.setAttribute('referrerpolicy', 'no-referrer');
  }
  return { elements, removed };
}
