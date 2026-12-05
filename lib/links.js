// "Links at the end": every link in the article gets a bracketed number, and the addresses are listed
// once each in a section below the article (and below any footnotes) instead of in the middle of the text.
//
// Nothing here is part of the editable article. The numbers are a data-pf-ref attribute that CSS turns
// into "[3]" after the link, and the list is built into its own element outside the article. So neither
// reaches the undo history (serialize() strips the attribute), the Markdown export or the RSVP reader,
// and both are rebuilt from whatever is left of the article after every edit.

import { findSectionHeading } from './dom-ops.js';

/** Query-string names that only say where a visitor came from. They are left out of the printed address. */
const TRACKING = /^(?:utm_[\w-]*|fbclid|gclid|gclsrc|dclid|msclkid|yclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|vero_id|ref_src|ref_url)$/i;

/** Link texts that say nothing about where the link goes: when a page has a better one for the same address, use that. */
const GENERIC_TEXT = /^(?:here|this|that|link|this link|click here|read more|more|learn more|source|via|see|website)$/i;

/** Headings (and ARIA roles) of sections that are already a list of references: their links are not listed twice. */
const NOTES_HEADING = /^(?:(?:foot|end)?notes?|references?|bibliography|works cited|citations?)(?:\s+(?:and|&)\s+\w+)?\s*:?$/i;
const NOTES_ROLES = [
  'doc-endnotes', 'doc-footnotes', 'doc-endnote', 'doc-footnote', 'doc-bibliography', 'doc-biblioentry', 'doc-noteref', 'doc-backlink',
]
  .map((role) => `[role="${role}"]`)
  .join(',');

const MAX_LABEL = 100;

const squash = (text) => String(text || '').replace(/\s+/g, ' ').trim();

/** The address as printed: tracking parameters dropped, an empty "?" or "#" gone, nothing else changed. */
export function displayUrl(href) {
  let u;
  try {
    u = new URL(href);
  } catch (e) {
    return String(href);
  }
  if (!/^https?:$/.test(u.protocol)) return String(href);
  const kept = u.search
    .slice(1)
    .split('&')
    .filter((pair) => pair && !TRACKING.test(pair.split('=')[0]));
  const bare = u.pathname === '/' && !kept.length && !u.hash; // "https://example.com", not "https://example.com/"
  return u.origin + (bare ? '' : u.pathname) + (kept.length ? '?' + kept.join('&') : '') + u.hash;
}

/** For comparing a link's text with its address: scheme, "www." and a closing slash do not count. */
const bareAddress = (text) => text.toLowerCase().replace(/^(?:https?:\/\/)?(?:www\.)?/, '').replace(/\/$/, '');

/**
 * What to call a link in the list: the first text that says something (not "here" or "read more"),
 * shortened if long, or '' when the text is only the address again (then the address says it all).
 */
export function labelFor(texts, address) {
  const own = texts.map(squash).filter(Boolean);
  const pick = own.find((t) => !GENERIC_TEXT.test(t.replace(/[\s.:…»>]+$/, ''))) || own[0] || '';
  const label = pick.length > MAX_LABEL ? pick.slice(0, MAX_LABEL - 1).trimEnd() + '…' : pick;
  const shown = bareAddress(label);
  const full = bareAddress(address);
  if (shown === full) return '';
  // A site that shortens the visible address itself ("example.com/long/pa…").
  if (/(?:…|\.\.\.)$/.test(shown) && full.startsWith(shown.replace(/(?:…|\.\.\.)$/, ''))) return '';
  return label;
}

const withoutHash = (url) => {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href;
  } catch (e) {
    return String(url).split('#')[0];
  }
};

/** Inside a section that is itself a list of notes or references (by ARIA role, or by its heading). */
function inNotes(a, root) {
  if (a.closest(NOTES_ROLES)) return true;
  const heading = findSectionHeading(a, root);
  return Boolean(heading) && NOTES_HEADING.test(squash(heading.textContent));
}

/**
 * The links to list, one entry per address, numbered in order of first appearance:
 *   [{ n, href, display, label, anchors: [<a>, …] }]
 * Left out: links to a spot on this same page, footnote references and their "back" links, anything that
 * is not http(s) (mailto:, tel:, javascript:), links with no text (image links), and links that sit inside
 * a Notes / References / Bibliography section.
 *
 * @param {Element} root  the article
 * @param {{ pageUrl?: string }} [options]  the page's own address, to tell its own anchors from other pages
 */
export function collectLinks(root, { pageUrl = '' } = {}) {
  const here = pageUrl ? withoutHash(pageUrl) : '';
  const byAddress = new Map();
  const entries = [];

  for (const a of root.querySelectorAll('a[href]')) {
    const raw = (a.getAttribute('href') || '').trim();
    if (!raw || raw.startsWith('#')) continue;
    let url;
    try {
      url = new URL(raw, pageUrl || undefined);
    } catch (e) {
      continue; // a relative address on a page whose own address is unknown
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    if (url.hash && here && withoutHash(url.href) === here) continue;
    const text = squash(a.textContent);
    if (!text) continue;
    if (inNotes(a, root)) continue;

    const display = displayUrl(url.href);
    let entry = byAddress.get(display);
    if (!entry) {
      entry = { n: entries.length + 1, href: url.href, display, label: '', texts: [], anchors: [] };
      byAddress.set(display, entry);
      entries.push(entry);
    }
    entry.texts.push(text);
    entry.anchors.push(a);
  }

  for (const entry of entries) {
    entry.label = labelFor(entry.texts, entry.display);
    delete entry.texts;
  }
  return entries;
}

function buildList(doc, entries) {
  const make = (tag, className, text) => {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const title = make('h2', 'pf-links-title', 'Links');
  const list = make('ol', 'pf-links-list');
  for (const entry of entries) {
    const item = make('li');
    item.append(make('span', 'pf-ref-n', `[${entry.n}]`), ' ');
    if (entry.label) item.append(make('span', 'pf-ref-text', entry.label), ' ', make('span', 'pf-ref-dash', '—'), ' ');
    const link = make('a', 'pf-ref-url', entry.display);
    link.setAttribute('href', entry.href);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    item.append(link);
    list.append(item);
  }
  return [title, list];
}

/** Removes the numbers from the article's links. */
export function clearLinkNumbers(root) {
  for (const a of root.querySelectorAll('[data-pf-ref]')) a.removeAttribute('data-pf-ref');
}

/**
 * Brings the numbers in the article and the list in `container` up to date with the article as it is now.
 * With `on` false it only clears them. The container is hidden while it has nothing to list.
 * Returns the entries that are listed.
 */
export function refreshLinkIndex(root, container, { on, pageUrl = '' }) {
  clearLinkNumbers(root);
  container.replaceChildren();
  const entries = on ? collectLinks(root, { pageUrl }) : [];
  container.hidden = entries.length === 0;
  if (!entries.length) return entries;
  for (const entry of entries) for (const a of entry.anchors) a.setAttribute('data-pf-ref', String(entry.n));
  container.append(...buildList(container.ownerDocument, entries));
  return entries;
}
