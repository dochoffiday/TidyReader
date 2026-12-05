// DOM editing operations on the cleaned article. Every function takes the content `root`
// (the #pf-content element) and plain elements, so they can be tested without any UI.

export const BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'pre', 'figure',
  'figcaption', 'table', 'caption', 'tr', 'img', 'hr', 'div', 'section', 'article', 'aside', 'header', 'footer',
  'nav', 'main', 'details', 'summary', 'address', 'picture', 'fieldset', 'center',
]);

const MEDIA_SELECTOR = 'img, picture, hr, video, audio, iframe, svg, canvas, table';
const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';

/** Classes the editor puts on elements for highlighting. They are stripped from snapshots. */
export const EDITOR_CLASSES = ['pf-sel', 'pf-h-delete', 'pf-h-select', 'pf-h-mark'];

export function headingLevel(el) {
  const m = /^h([1-6])$/.exec(el.localName);
  return m ? Number(m[1]) : 0;
}

/** Nearest block-level element at or above `node`, never `root` itself. */
export function blockTarget(node, root) {
  let n = node && node.nodeType === 3 ? node.parentElement : node;
  if (!n || !root.contains(n)) return null;
  while (n && n !== root) {
    if (n.nodeType === 1 && BLOCK_TAGS.has(n.localName)) return n;
    n = n.parentElement;
  }
  return null;
}

/** The element `levels` steps above `el`, stopping at the top-level children of `root`. */
export function ancestorTarget(el, levels, root) {
  let n = el;
  for (let i = 0; i < levels; i++) {
    const p = n.parentElement;
    if (!p || p === root) break;
    n = p;
  }
  return n;
}

export function isEmptyContent(el) {
  return !el.textContent.trim() && !el.querySelector(MEDIA_SELECTOR);
}

/** Removes `start` and then each ancestor that has just become empty, up to (not including) `root`. */
export function pruneEmpty(start, root) {
  let n = start;
  while (n && n !== root && n.parentNode && root.contains(n)) {
    if (!isEmptyContent(n)) break;
    const parent = n.parentNode;
    n.remove();
    n = parent;
  }
}

/** Removes the elements (ignoring ones nested inside other removed ones) and tidies up emptied wrappers. */
export function removeElements(root, els) {
  const set = new Set(els.filter((e) => e && e !== root && root.contains(e)));
  const top = [...set].filter((e) => {
    for (let p = e.parentElement; p && p !== root; p = p.parentElement) if (set.has(p)) return false;
    return true;
  });
  let removed = 0;
  for (const el of top) {
    if (!root.contains(el)) continue; // already pruned along with an emptied ancestor
    const parent = el.parentNode;
    el.remove();
    removed++;
    pruneEmpty(parent, root);
  }
  return removed;
}

/** A heading plus everything that follows it until the next heading of the same or a higher level. */
export function sectionOf(heading) {
  const level = headingLevel(heading);
  const out = [heading];
  for (let n = heading.nextElementSibling; n; n = n.nextElementSibling) {
    const own = headingLevel(n);
    if (own && own <= level) break;
    if (!own) {
      // A wrapper that contains a heading of the same/higher level starts the next section: leave it alone.
      const inner = [...n.querySelectorAll(HEADING_SELECTOR)].some((h) => headingLevel(h) <= level);
      if (inner) break;
    }
    out.push(n);
  }
  return out;
}

/** The heading that owns `el`: itself if it is a heading, else the closest heading before it. */
export function findSectionHeading(el, root) {
  if (headingLevel(el)) return el;
  let n = el;
  while (n && n !== root) {
    for (let s = n.previousElementSibling; s; s = s.previousElementSibling) {
      if (headingLevel(s)) return s;
    }
    n = n.parentElement;
  }
  return null;
}

/** `el` and everything after it, in document order, as top-level nodes to remove. */
export function nodesFromHere(root, el) {
  const nodes = [];
  let n = el;
  let first = true;
  while (n && n !== root) {
    if (first) nodes.push(n);
    for (let s = n.nextSibling; s; s = s.nextSibling) nodes.push(s);
    first = false;
    n = n.parentNode;
  }
  return nodes;
}

export function removeFromHere(root, el) {
  const parent = el.parentNode;
  const nodes = nodesFromHere(root, el);
  const elements = nodes.filter((n) => n.nodeType === 1).length;
  for (const n of nodes) n.remove();
  pruneEmpty(parent, root);
  return elements;
}

/** Elements to highlight / act on for "section" and "to end" without mutating anything. */
export function elementsFromHere(root, el) {
  return nodesFromHere(root, el).filter((n) => n.nodeType === 1);
}

/** Everything between `a` and `b` (inclusive) at the level of their lowest common ancestor. */
export function rangeBetween(a, b, root) {
  if (a === b) return [a];
  let common = a.parentElement;
  while (common && !common.contains(b)) common = common.parentElement;
  if (!common || common === a || common === b || a.contains(b) || b.contains(a)) return [b];
  const branch = (el) => {
    let n = el;
    while (n.parentElement !== common) n = n.parentElement;
    return n;
  };
  const A = branch(a);
  const B = branch(b);
  const kids = [...common.children];
  const [from, to] = [kids.indexOf(A), kids.indexOf(B)].sort((x, y) => x - y);
  const range = kids.slice(from, to + 1);
  return common === root || root.contains(common) ? range : [b];
}

// ------------------------------------------------------------------ bulk removal

/** Removes everything matching a CSS selector. Returns how many elements were removed, or -1 for a bad selector. */
export function removeBySelector(root, selector) {
  let found;
  try {
    found = [...root.querySelectorAll(selector)];
  } catch (err) {
    return -1;
  }
  return removeElements(root, found);
}

export function unwrapLinks(root) {
  const links = [...root.querySelectorAll('a')];
  for (const a of links) a.replaceWith(...a.childNodes);
  return links.length;
}

export function removeEmptyElements(root) {
  let removed = 0;
  for (const el of [...root.querySelectorAll('*')].reverse()) {
    if (!root.contains(el) || el.localName === 'br') continue;
    if (isEmptyContent(el)) {
      el.remove();
      removed++;
    }
  }
  return removed;
}

/** The entries of the "Remove all..." menu. `run` returns the number of things changed. */
export const QUICK_REMOVE = [
  { id: 'images', label: 'Images', run: (root) => removeBySelector(root, 'img:not(.pf-favicon), picture') },
  { id: 'figures', label: 'Figures (image + caption)', run: (root) => removeBySelector(root, 'figure') },
  { id: 'tables', label: 'Tables', run: (root) => removeBySelector(root, 'table') },
  { id: 'lists', label: 'Lists', run: (root) => removeBySelector(root, 'ul, ol, dl') },
  { id: 'quotes', label: 'Block quotes', run: (root) => removeBySelector(root, 'blockquote') },
  { id: 'code', label: 'Code blocks', run: (root) => removeBySelector(root, 'pre') },
  { id: 'rules', label: 'Horizontal rules', run: (root) => removeBySelector(root, 'hr') },
  { id: 'chrome', label: 'Navigation, sidebars and footers', run: (root) => removeBySelector(root, 'nav, aside, footer, header:not(.pf-header)') },
  { id: 'links', label: 'Links (keep the text)', run: (root) => unwrapLinks(root) },
  { id: 'empty', label: 'Empty elements', run: (root) => removeEmptyElements(root) },
];

// ------------------------------------------------------------------ marks

/** Toggles "span all columns" on an element. Returns true when the mark is now on. */
export function toggleSpan(el) {
  if (el.hasAttribute('data-pf-span')) {
    el.removeAttribute('data-pf-span');
    return false;
  }
  el.setAttribute('data-pf-span', '');
  return true;
}

/** Cycles the forced break before an element: none -> page -> column -> none. Returns the new value. */
export function cycleBreak(el) {
  const order = ['', 'page', 'column'];
  const next = order[(order.indexOf(el.getAttribute('data-pf-break') || '') + 1) % order.length];
  if (next) el.setAttribute('data-pf-break', next);
  else el.removeAttribute('data-pf-break');
  return next;
}

// ------------------------------------------------------------------ block quotes

/** Parts that are only valid inside one kind of container, and how to find that container. */
const QUOTE_CONTAINER = {
  li: 'ul, ol',
  dt: 'dl',
  dd: 'dl',
  caption: 'table',
  thead: 'table',
  tbody: 'table',
  tfoot: 'table',
  tr: 'table',
  td: 'table',
  th: 'table',
  figcaption: 'figure',
  summary: 'details',
};

/** What to quote for a selected element: the element itself, or the list / table / figure it is a part of. */
function quotable(el, root) {
  const container = QUOTE_CONTAINER[el.localName];
  const whole = container ? el.parentElement && el.parentElement.closest(container) : el;
  if (!whole || whole === root || !root.contains(whole)) return null;
  return whole.closest('.pf-header') ? null : whole; // the title block is not article text
}

/**
 * Wraps the given elements in <blockquote>. Elements that sit next to each other share one quote;
 * elements that are apart get a quote each, so nothing is moved around the page. A list item,
 * table row or figure caption stands for its whole list, table or figure. Returns how many quotes
 * were made and how many blocks went into them.
 */
export function wrapInQuote(root, els) {
  const picked = new Set();
  for (const el of els) {
    const whole = el && root.contains(el) ? quotable(el, root) : null;
    if (whole) picked.add(whole);
  }
  const top = [...picked].filter((e) => {
    for (let p = e.parentElement; p && p !== root; p = p.parentElement) if (picked.has(p)) return false;
    return true;
  });
  top.sort((a, b) => (a.compareDocumentPosition(b) & 4 /* b follows a */ ? -1 : 1));

  const runs = [];
  for (const el of top) {
    const run = runs[runs.length - 1];
    if (run && run.last.parentNode === el.parentNode && run.last.nextElementSibling === el) {
      run.last = el;
      run.count++;
    } else {
      runs.push({ first: el, last: el, count: 1 });
    }
  }

  for (const { first, last } of runs) {
    const quote = root.ownerDocument.createElement('blockquote');
    first.before(quote);
    let n = first;
    while (n) {
      const next = n.nextSibling; // also carries any loose text between the first and last block
      quote.append(n);
      if (n === last) break;
      n = next;
    }
  }
  return { quotes: runs.length, blocks: top.length };
}

/** Takes the nearest enclosing quote off each element, keeping its content. Returns how many quotes went. */
export function unwrapQuote(root, els) {
  const quotes = new Set();
  for (const el of els) {
    const quote = el && root.contains(el) ? el.closest('blockquote') : null;
    if (quote && quote !== root && root.contains(quote)) quotes.add(quote);
  }
  for (const quote of quotes) quote.replaceWith(...quote.childNodes);
  return quotes.size;
}

// ------------------------------------------------------------------ snapshots

/** HTML of the content with all editor highlighting, and the link numbers (lib/links.js), removed. */
export function serialize(root) {
  const clone = root.cloneNode(true);
  for (const el of clone.querySelectorAll('[class]')) {
    el.classList.remove(...EDITOR_CLASSES);
    if (!el.getAttribute('class')) el.removeAttribute('class');
  }
  for (const el of clone.querySelectorAll('[data-pf-ref]')) el.removeAttribute('data-pf-ref');
  return clone.innerHTML;
}

export function describe(el) {
  const text = el.textContent.replace(/\s+/g, ' ').trim();
  const preview = text.length > 60 ? text.slice(0, 57) + '…' : text;
  return `<${el.localName}>` + (preview ? ` “${preview}”` : el.localName === 'img' ? ` ${el.getAttribute('alt') || ''}`.trimEnd() : '');
}
