// Injected into the page (isolated content-script world) together with vendor/Readability.js.
// Defines globalThis.__tidyreaderExtract(), which returns plain, structured-cloneable data:
//
//   article    HTML from Mozilla Readability (or null if the page is not article-like)
//   page       a cleaned copy of everything that is actually visible on the page
//   selection  HTML of whatever the user has selected (or null)
//
// Nothing here is trusted by the viewer: it runs every variant through DOMPurify again.
'use strict';

// ---------------------------------------------------------------- srcset
// React-based sites (SFGate and many news sites) write only srcSet on their images, with no src. The
// viewer's sanitiser removes srcset, so such an image would be left with nothing to load. These pick one
// candidate to use as a plain src. They are pure functions, and are kept on globalThis (not as top-level
// declarations) because this file is injected again on every click.
globalThis.__tidyreaderSrcset = (function () {
  const TARGET_WIDTH = 1200; // wide enough for a printed column, without taking the biggest original

  /** "a.jpg 480w, b.jpg 960w" -> [{ url, width, density }]. URLs may contain commas (Cloudinary's do). */
  function parseSrcset(value) {
    const text = String(value || '');
    const out = [];
    let i = 0;
    while (i < text.length) {
      while (i < text.length && /[\s,]/.test(text[i])) i++;
      if (i >= text.length) break;
      const start = i;
      while (i < text.length && !/\s/.test(text[i])) i++;
      let url = text.slice(start, i);
      let descriptor = '';
      if (url.endsWith(',')) {
        url = url.replace(/,+$/, ''); // a comma straight after the URL ends the candidate: no descriptor
      } else {
        let end = text.indexOf(',', i);
        if (end < 0) end = text.length;
        descriptor = text.slice(i, end).trim();
        i = end + 1;
      }
      if (!url) continue;
      const m = /^(\d+(?:\.\d+)?)\s*([wx])$/.exec(descriptor);
      out.push({
        url,
        width: m && m[2] === 'w' ? Number(m[1]) : 0,
        density: m && m[2] === 'x' ? Number(m[1]) : m ? 0 : 1,
      });
    }
    return out;
  }

  /** One URL from a srcset: the smallest candidate that is wide enough to print well, else the largest. */
  function pickFromSrcset(value) {
    const all = parseSrcset(value);
    const wide = all.filter((c) => c.width).sort((a, b) => a.width - b.width);
    if (wide.length) return (wide.find((c) => c.width >= TARGET_WIDTH) || wide[wide.length - 1]).url;
    const dense = all.filter((c) => c.density).sort((a, b) => a.density - b.density);
    if (dense.length) return ([...dense].reverse().find((c) => c.density <= 2) || dense[0]).url;
    return all.length ? all[0].url : '';
  }

  return { parseSrcset, pickFromSrcset };
})();

globalThis.__tidyreaderExtract = function __tidyreaderExtract() {
  const doc = document;
  const { pickFromSrcset } = globalThis.__tidyreaderSrcset;
  const XHTML = 'http://www.w3.org/1999/xhtml';
  const MAX_PAGE_HTML = 3000000; // keep the job comfortably inside the storage.session quota

  const metaContent = (...names) => {
    for (const name of names) {
      const el = doc.querySelector(
        'meta[property="' + name + '" i], meta[name="' + name + '" i], meta[itemprop="' + name + '" i]',
      );
      const value = el && el.getAttribute('content');
      if (value && value.trim()) return value.trim();
    }
    return '';
  };

  const absolute = (value) => {
    try {
      return new URL(value, doc.baseURI).href;
    } catch (e) {
      return value;
    }
  };

  // ---------------------------------------------------------------- selection
  function extractSelection() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const box = doc.createElement('div');
    for (let i = 0; i < sel.rangeCount; i++) box.appendChild(sel.getRangeAt(i).cloneContents());
    for (const a of box.querySelectorAll('a[href]')) a.setAttribute('href', a.href);
    for (const img of box.querySelectorAll('img[src]')) img.setAttribute('src', img.src);
    return box.textContent.trim() || box.querySelector('img') ? box.innerHTML : null;
  }

  // ---------------------------------------------------------------- footnotes (Substack)
  // Substack marks a reference in the text as <a class="footnote-anchor">3</a>, and each note as
  //   <div class="footnote"><a class="footnote-number">3</a><div class="footnote-content">...</div></div>
  // Left alone, three things go wrong: Readability's clean-up deletes notes that are mostly a link or an
  // image ("See ..."), it wraps the number in a paragraph of its own so the note starts on the next line,
  // and DOMPurify strips the classes that made the number small. So the references become <sup>, and
  // each note becomes a plain block with its number as a <sup> at the start of its first paragraph.
  // Both carry the standard DPUB roles (doc-noteref, doc-footnote): the role attribute survives DOMPurify,
  // and it lets the Markdown export and the RSVP reader find notes exactly instead of guessing.
  const isFootnoteRef = (el) => el.localName === 'a' && el.classList.contains('footnote-anchor');
  const isFootnote = (el) =>
    el.localName === 'div' &&
    el.classList.contains('footnote') &&
    !!el.firstElementChild &&
    el.firstElementChild.localName === 'a' &&
    el.firstElementChild.classList.contains('footnote-number') &&
    !!el.firstElementChild.nextElementSibling;

  const INLINE = new Set(['span', 'a', 'em', 'i', 'b', 'strong', 'u', 's', 'sup', 'sub', 'code', 'small', 'mark', 'abbr', 'cite', 'q', 'time', 'br']);

  function superscript(owner, text, isReference = false) {
    const sup = owner.createElement('sup');
    sup.textContent = text.trim();
    if (isReference) sup.setAttribute('role', 'doc-noteref');
    return sup;
  }

  /** A note block: the children of `content` with the number put in front of the first line. */
  function numberedNote(owner, number, content) {
    const note = owner.createElement('div');
    note.setAttribute('role', 'doc-footnote');
    while (content.firstChild) note.appendChild(content.firstChild);
    const sup = superscript(owner, number);
    const first = [...note.childNodes].find((n) => n.nodeType !== Node.TEXT_NODE || n.nodeValue.trim());
    if (first && first.nodeType === Node.ELEMENT_NODE && first.localName === 'p') {
      first.prepend(sup, ' ');
    } else if (first && (first.nodeType === Node.TEXT_NODE || INLINE.has(first.localName))) {
      first.before(sup, ' ');
    } else {
      const p = owner.createElement('p'); // the note starts with a figure, list ...: the number gets its own line
      p.append(sup);
      note.prepend(p);
    }
    return note;
  }

  /** In the clone given to Readability: references become <sup>; notes are taken out and returned. */
  function liftFootnotes(cloneDoc) {
    for (const a of [...cloneDoc.querySelectorAll('a.footnote-anchor')]) a.replaceWith(superscript(cloneDoc, a.textContent, true));
    const notes = [];
    for (const el of [...cloneDoc.querySelectorAll('div.footnote')]) {
      if (!isFootnote(el)) continue;
      const note = numberedNote(cloneDoc, el.firstElementChild.textContent, el.firstElementChild.nextElementSibling);
      // These skip Readability's own link fixing, so make links and images absolute here.
      for (const a of note.querySelectorAll('a[href]')) a.setAttribute('href', absolute(a.getAttribute('href')));
      for (const img of note.querySelectorAll('img[src]')) img.setAttribute('src', absolute(img.getAttribute('src')));
      notes.push(note);
      el.remove();
    }
    return notes;
  }

  // ---------------------------------------------------------------- Readability
  // A cloned document has no layout, so Readability cannot tell that an element is hidden by a
  // stylesheet or is a fixed cookie banner. Walk the live and the cloned body in lockstep (they have
  // the same shape) and drop from the clone whatever is hidden or fixed on the live page. The same walk
  // gives images that have no src of their own one (srcset-only images), since the live page knows which
  // file the browser picked and the clone does not.
  //
  // Elements that are never rendered (scripts, styles, <template> ...) are "hidden" by definition but
  // must be left alone: pages such as Substack put their JSON-LD metadata (publish date, site name) in
  // a <script> inside <body>, and Readability reads that before it discards scripts itself.
  const NEVER_RENDERED = new Set(['script', 'style', 'noscript', 'template', 'link', 'meta']);

  /** Readability and the sanitiser need a plain src: take it from what the live image resolved to. */
  function giveImageSource(liveImg, cloneImg) {
    const own = (cloneImg.getAttribute('src') || '').trim();
    if (own && !PLACEHOLDER_IMG.test(own)) return;
    const src = bestImageSrc(liveImg);
    if (src) cloneImg.setAttribute('src', src);
  }

  function prepareClone(liveRoot, cloneRoot) {
    if (!liveRoot || !cloneRoot) return;
    const live = doc.createTreeWalker(liveRoot, NodeFilter.SHOW_ELEMENT);
    const copy = cloneRoot.ownerDocument.createTreeWalker(cloneRoot, NodeFilter.SHOW_ELEMENT);
    const doomed = [];
    while (live.nextNode() && copy.nextNode()) {
      if (live.currentNode.localName !== copy.currentNode.localName) break; // shapes diverged: stop, do not guess
      if (NEVER_RENDERED.has(live.currentNode.localName)) continue;
      if (isHidden(live.currentNode)) doomed.push(copy.currentNode);
      else if (live.currentNode.localName === 'img') giveImageSource(live.currentNode, copy.currentNode);
    }
    for (const node of doomed) node.remove();
  }

  function extractArticle() {
    try {
      const clone = doc.cloneNode(true);
      prepareClone(doc.body, clone.body);
      // Readability discards any element whose class or id looks like page furniture ("header", "menu",
      // "sidebar" ...). Substack gives every heading class="header-anchor-post", so every heading in
      // the post was thrown away. What a heading is called says nothing about whether it is content
      // (its container's name still does, and still gets checked), so take the names off headings.
      for (const h of clone.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
        h.removeAttribute('class');
        h.removeAttribute('id');
      }
      const notes = liftFootnotes(clone);
      const parsed = new Readability(clone, { keepClasses: false, charThreshold: 200 }).parse();
      if (parsed && parsed.content && (parsed.textContent || '').trim().length > 80) {
        if (notes.length) parsed.content += '<hr>' + notes.map((note) => note.outerHTML).join('');
        return parsed;
      }
    } catch (err) {
      console.warn('TidyReader: Readability failed', err);
    }
    return null;
  }

  // ---------------------------------------------------------------- whole page
  const SKIP = new Set([
    'script', 'style', 'noscript', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed', 'link',
    'meta', 'svg', 'math', 'canvas', 'audio', 'video', 'source', 'track', 'map', 'area', 'dialog', 'input',
    'button', 'select', 'textarea', 'option', 'datalist', 'head', 'title', 'base',
  ]);
  const KEEP_ATTRS = new Set([
    'href', 'alt', 'title', 'colspan', 'rowspan', 'lang', 'dir', 'datetime', 'start', 'reversed', 'cite',
    'scope', 'headers', 'abbr',
  ]);
  const DROP_IF_EMPTY = new Set([
    'div', 'span', 'p', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'ul', 'ol', 'li',
    'a', 'b', 'i', 'em', 'strong', 'small', 'figure', 'blockquote', 'dl', 'dt', 'dd', 'table', 'tbody',
    'thead', 'tfoot', 'tr', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'form', 'font', 'center',
  ]);
  const PLACEHOLDER_IMG = /^data:image\/(gif|png);base64,.{0,200}$/i;

  function bestImageSrc(img) {
    const candidates = [
      img.currentSrc,
      img.getAttribute('src'),
      img.dataset.src,
      img.dataset.lazySrc,
      img.dataset.original,
      img.dataset.lazyload,
    ];
    for (const c of candidates) {
      if (c && c.trim() && !PLACEHOLDER_IMG.test(c)) return c.startsWith('data:') ? c : absolute(c);
    }
    // Images with only a srcset (React sites), or lazy loaders that keep it in data-srcset.
    const fromSet = pickFromSrcset(img.getAttribute('srcset') || img.dataset.srcset);
    if (fromSet) return absolute(fromSet);
    const picture = img.parentElement && img.parentElement.localName === 'picture' ? img.parentElement : null;
    if (picture) {
      for (const source of picture.querySelectorAll('source')) {
        const url = pickFromSrcset(source.getAttribute('srcset') || source.dataset.srcset);
        if (url) return absolute(url);
      }
    }
    return '';
  }

  function isHidden(el) {
    if (el.hidden) return true;
    if (el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true') return true;
    const cs = getComputedStyle(el);
    return (
      cs.display === 'none' ||
      cs.visibility === 'hidden' ||
      cs.visibility === 'collapse' ||
      cs.position === 'fixed' ||
      cs.opacity === '0'
    );
  }

  function copyChildren(src, dst) {
    for (let n = src.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === Node.TEXT_NODE) {
        dst.appendChild(doc.createTextNode(n.nodeValue));
        continue;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const name = n.localName;
      if (SKIP.has(name) || n.namespaceURI !== XHTML) continue;
      if (isHidden(n)) continue;

      if (isFootnoteRef(n)) {
        dst.appendChild(superscript(doc, n.textContent, true));
        continue;
      }
      if (isFootnote(n)) {
        const holder = doc.createElement('div');
        copyChildren(n.firstElementChild.nextElementSibling, holder);
        dst.appendChild(numberedNote(doc, n.firstElementChild.textContent, holder));
        continue;
      }

      if (name === 'img') {
        const src = bestImageSrc(n);
        if (!src) continue;
        if (n.complete && n.naturalWidth > 0 && n.naturalWidth < 3) continue; // tracking pixel
        const copy = doc.createElement('img');
        copy.setAttribute('src', src);
        const alt = n.getAttribute('alt');
        if (alt) copy.setAttribute('alt', alt);
        dst.appendChild(copy);
        continue;
      }

      const copy = doc.createElement(name);
      for (const attr of n.attributes) {
        if (!KEEP_ATTRS.has(attr.name)) continue;
        copy.setAttribute(attr.name, attr.name === 'href' ? absolute(attr.value) : attr.value);
      }
      copyChildren(n, copy);
      if (DROP_IF_EMPTY.has(name) && !copy.firstChild) continue;
      if (DROP_IF_EMPTY.has(name) && !copy.textContent.trim() && !copy.querySelector('img,hr,br')) continue;
      dst.appendChild(copy);
    }
  }

  function extractPage() {
    const holder = doc.createElement('div');
    copyChildren(doc.body, holder);
    const html = holder.innerHTML;
    return html.length > MAX_PAGE_HTML ? null : html;
  }

  // ---------------------------------------------------------------- date and favicon
  const validDate = (value) => (typeof value === 'string' && value.trim() && !Number.isNaN(new Date(value).getTime()) ? value.trim() : '');

  const DATE_METAS = [
    'article:published_time', 'og:article:published_time', 'article:published', 'datePublished', 'parsely-pub-date',
    'sailthru.date', 'dc.date.issued', 'dcterms.created', 'dcterms.date', 'dc.date', 'citation_publication_date',
    'citation_date', 'publish-date', 'publication_date', 'pubdate', 'date',
  ];

  /** First "datePublished" in the page's JSON-LD blocks (any schema.org type, arrays and @graph included). */
  function jsonLdDate() {
    const seek = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 6) return '';
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = seek(item, depth + 1);
          if (found) return found;
        }
        return '';
      }
      const own = validDate(node.datePublished);
      if (own) return own;
      return seek(node['@graph'], depth + 1) || seek(node.mainEntity, depth + 1) || '';
    };
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const found = seek(JSON.parse(script.textContent.replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '')), 0);
        if (found) return found;
      } catch (e) {
        // not JSON; try the next block
      }
    }
    return '';
  }

  /** A visible <time datetime> that looks like the post's own date (not a "latest posts" sidebar). */
  function timeElementDate() {
    const times = [...doc.querySelectorAll('time[datetime]')].filter(
      (t) => validDate(t.getAttribute('datetime')) && !t.closest('footer, aside, nav, [class*="comment" i], [id*="comment" i], [class*="related" i]'),
    );
    const own = times.find((t) => t.matches('[itemprop="datePublished"], [pubdate], .published, .entry-date, .post-date'));
    // The article body beats a page <header> (a site banner can carry a date of its own).
    const inArticle = times.find((t) => t.closest('article, main, [role="main"]'));
    const inHeader = times.find((t) => t.closest('header'));
    const pick = own || inArticle || inHeader || times[0];
    return pick ? validDate(pick.getAttribute('datetime')) : '';
  }

  function findPublishedTime(article) {
    const fromReadability = validDate(article && article.publishedTime);
    if (fromReadability) return fromReadability;
    for (const name of DATE_METAS) {
      const found = validDate(metaContent(name));
      if (found) return found;
    }
    return jsonLdDate() || timeElementDate();
  }

  /** Absolute http(s)/data:image URL of the page's icon, preferring one that is sharp at 16 px. */
  function findFavicon() {
    const usable = (href) => (/^(https?:|data:image\/)/i.test(href || '') ? href : '');
    const links = [...doc.querySelectorAll('link[rel~="icon" i]')].filter((l) => usable(l.href));
    const rank = (l) => {
      const sizes = (l.getAttribute('sizes') || '').toLowerCase();
      if (/\b(16x16|32x32)\b/.test(sizes)) return 0;
      if ((l.getAttribute('type') || '').includes('svg') || /\.svg(\?|$)/i.test(l.href)) return 1;
      return sizes ? 3 : 2;
    };
    links.sort((a, b) => rank(a) - rank(b)); // stable: ties keep document order
    if (links.length) return links[0].href;
    const touch = [...doc.querySelectorAll('link[rel~="apple-touch-icon" i]')].find((l) => usable(l.href));
    if (touch) return touch.href;
    return /^https?:$/.test(location.protocol) ? location.origin + '/favicon.ico' : '';
  }

  // ---------------------------------------------------------------- subtitle
  // The subtitle / standfirst / dek usually sits in the same "post header" block as the title, and
  // Readability throws that whole block away (its class says "header"). Look for it on the live page.
  const SUBTITLE_SELECTOR = [
    '[itemprop="alternativeHeadline"]', '.subtitle', '.sub-title', '.subhead', '.subheading', '.subheadline',
    '.sub-headline', '.dek', '.deck', '.standfirst', '.stand-first', '[class*="subtitle" i]',
    '[class*="standfirst" i]', '[class*="subheadline" i]',
  ].join(',');
  const NOT_A_SUBTITLE =
    'nav, aside, footer, form, button, a[role="button"], video, audio, label, [class*="comment" i], [id*="comment" i], [class*="related" i]';

  function findSubtitle(article, title) {
    const squash = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const same = (a, b) => squash(a).toLowerCase() === squash(b).toLowerCase();
    const candidates = [...doc.querySelectorAll(SUBTITLE_SELECTOR)].filter((el) => {
      if (['html', 'body', 'main', 'article', 'header'].includes(el.localName)) return false;
      if (el.closest(NOT_A_SUBTITLE) || isHidden(el)) return false;
      const t = squash(el.innerText || el.textContent);
      return t.length >= 3 && t.length <= 300 && !same(t, title);
    });
    const pick = candidates.find((el) => el.closest('article, main, [role="main"]')) || candidates[0];
    if (!pick) return '';
    const text = squash(pick.innerText || pick.textContent);
    // Already part of the article text (a site that keeps its standfirst in the body): do not print it twice.
    return article && squash(article.textContent).includes(text) ? '' : text;
  }

  // ---------------------------------------------------------------- assemble
  const article = extractArticle();
  const publishedTime = findPublishedTime(article);
  const title = (article && article.title) || doc.title || location.hostname;

  return {
    url: location.href,
    title,
    subtitle: findSubtitle(article, title),
    siteName: (article && article.siteName) || metaContent('og:site_name') || location.hostname.replace(/^www\./, ''),
    byline: (article && article.byline) || metaContent('author', 'article:author'),
    publishedTime,
    favicon: findFavicon(),
    lang: (article && article.lang) || doc.documentElement.lang || '',
    dir: (article && article.dir) || doc.documentElement.dir || '',
    article: article ? article.content : null,
    page: extractPage(),
    selection: extractSelection(),
  };
};

// scripting.executeScript({files}) hands back the script's completion value, and the assignment
// above evaluates to a function, which cannot be structured-cloned (Firefox rejects the whole call).
undefined;
