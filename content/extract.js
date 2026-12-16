// Injected into the page (isolated content-script world) together with vendor/Readability.js.
// Defines globalThis.__tidyreaderExtract(), which returns plain, structured-cloneable data:
//
//   recipe     HTML for a compact recipe card, built from the page's schema.org Recipe (or null), and
//              recipeName, the recipe's own title (see content/recipe.js, which is injected first)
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

  /**
   * The file the browser really fetched and drew for this image, as an http(s) URL, or '' when it has not
   * loaded (yet), failed, or is a placeholder. A blob: URL belongs to the page and would not open in the viewer.
   */
  function shownSrc(img) {
    const url = img.currentSrc;
    if (!url || !/^https?:/i.test(url) || !img.complete || img.naturalWidth < 1) return '';
    return isPlaceholder(url) ? '' : url;
  }

  /**
   * Readability and the sanitiser need a plain src, and it should be one that is known to work. The src
   * attribute is only the fallback for browsers without srcset: it can be a placeholder, or a size the page
   * never requested (so the viewer, a different origin that sends no cookies, may be refused it by the CDN
   * where the file the page itself loaded would have come from the cache). So an image that loaded gets the
   * file it loaded; otherwise it keeps its own src, or gets the best one that can be found.
   */
  function giveImageSource(liveImg, cloneImg) {
    const shown = shownSrc(liveImg);
    if (shown) {
      cloneImg.setAttribute('src', shown);
      cloneImg.removeAttribute('srcset');
      cloneImg.removeAttribute('sizes');
      return;
    }
    const own = (cloneImg.getAttribute('src') || '').trim();
    if (own && !isPlaceholder(own)) return;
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

  // ---------------------------------------------------------------- lead picture
  // Readability scores blocks of text and keeps the best one. On a long article that is the body (a <section>
  // of paragraphs) and not the <article> around it, so the picture in the article's <header> is thrown away.
  // (The Atlantic: a short, paywalled copy keeps it, the full essay does not.) After Readability has chosen,
  // look in the live page for a picture that belongs to the same story (the <article>, or <main> on a page without
  // one, as on The Athletic), comes before the first paragraph, and that the page set up as the story's own: in a
  // <figure>, in a <header> (The New Yorker puts no <figure> around it), or in a wrapper whose class calls it the
  // lead picture (The Athletic: Article_FeaturedImageContainer). Put it back at the top if the extracted text has
  // no picture there.
  const squash = (text) => (text || '').replace(/\s+/g, ' ').trim();
  const LEAD_MIN_WIDTH = 300;
  const LEAD_MIN_HEIGHT = 120;

  const isBodyParagraph = (p) => squash(p.textContent).length >= 80;
  const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); // b comes after a

  function hiddenWithin(el, ancestor) {
    for (let e = el; e && e !== ancestor.parentElement; e = e.parentElement) if (isHidden(e)) return true;
    return false;
  }

  // Lead, lede, hero or featured, followed by a word for a picture ("lead" alone would also match leaderboard ads).
  const LEAD_WRAPPER = /(featured|lead|lede|hero)[-_]?(image|img|media|photo|picture|art|asset)/i;

  function inLeadWrapper(img, story) {
    for (let e = img; e && e !== story; e = e.parentElement) if (LEAD_WRAPPER.test(e.getAttribute('class') || '')) return true;
    return false;
  }

  /** The picture to put back, as { src, alt, caption }, or null when the text already has one or none fits. */
  function findLeadFigure(contentHtml) {
    const extracted = new DOMParser().parseFromString(contentHtml, 'text/html').body;
    const first = [...extracted.querySelectorAll('p')].find(isBodyParagraph);
    if (!first) return null;
    const present = [...extracted.querySelectorAll('img')];
    if (present.some((img) => follows(img, first))) return null; // the text already opens with a picture
    const key = squash(first.textContent).slice(0, 60);
    const livePara = [...doc.querySelectorAll('p')].find((p) => squash(p.textContent).startsWith(key) && !isHidden(p));
    const story = livePara && (livePara.closest('article') || livePara.closest('main, [role="main"]'));
    if (!story) return null;
    const known = new Set(present.map((img) => img.getAttribute('src')));
    for (const img of story.querySelectorAll('img')) {
      if (!follows(img, livePara)) break; // reached the text
      const figure = img.closest('figure');
      const inFigure = !!figure && story.contains(figure);
      const header = img.closest('header');
      const inHeader = !!header && story.contains(header);
      if ((!inFigure && !inHeader && !inLeadWrapper(img, story)) || hiddenWithin(img, story)) continue;
      const box = img.getBoundingClientRect();
      if (box.width < LEAD_MIN_WIDTH || box.height < LEAD_MIN_HEIGHT) continue; // an avatar, an icon
      const src = shownSrc(img) || bestImageSrc(img);
      if (!src || known.has(src)) continue;
      const caption = inFigure ? figure.querySelector('figcaption') : null;
      return { src, alt: img.getAttribute('alt') || '', caption: caption ? squash(caption.textContent) : '' };
    }
    return null;
  }

  function leadFigureHtml(lead) {
    const figure = doc.createElement('figure');
    const img = doc.createElement('img');
    img.setAttribute('src', lead.src);
    if (lead.alt) img.setAttribute('alt', lead.alt);
    figure.append(img);
    if (lead.caption) {
      const caption = doc.createElement('figcaption');
      caption.textContent = lead.caption;
      figure.append(caption);
    }
    return figure.outerHTML;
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
        const lead = findLeadFigure(parsed.content);
        if (lead) parsed.content = leadFigureHtml(lead) + parsed.content;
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
  // Lazy loaders put a stand-in in src until the real file is wanted: a tiny GIF or PNG, or an empty SVG
  // that only reserves the space (<svg viewBox="0 0 800 450"></svg>). An SVG that draws something is a real image.
  const PLACEHOLDER_IMG = /^data:image\/(gif|png);base64,.{0,200}$/i;
  const EMPTY_SVG = /^\s*(<\?xml[^>]*>\s*)?<svg\b[^>]*?(\/>|>\s*<\/svg>)\s*$/i;

  function isPlaceholder(src) {
    if (PLACEHOLDER_IMG.test(src)) return true;
    if (!/^data:image\/svg\+xml/i.test(src) || src.length > 1000) return false;
    try {
      const body = src.slice(src.indexOf(',') + 1);
      return EMPTY_SVG.test(/;base64,/i.test(src.slice(0, 60)) ? atob(body) : decodeURIComponent(body));
    } catch (err) {
      return false;
    }
  }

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
      if (c && c.trim() && !isPlaceholder(c.trim())) return c.startsWith('data:') ? c : absolute(c);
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

  /** Copies one node (and what is inside it) into `dst`, leaving out whatever is hidden, scripted or empty. */
  function copyNode(n, dst) {
    if (n.nodeType === Node.TEXT_NODE) {
      dst.appendChild(doc.createTextNode(n.nodeValue));
      return;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) return;
    const name = n.localName;
    if (SKIP.has(name) || n.namespaceURI !== XHTML) return;
    if (isHidden(n)) return;

    if (isFootnoteRef(n)) {
      dst.appendChild(superscript(doc, n.textContent, true));
      return;
    }
    if (isFootnote(n)) {
      const holder = doc.createElement('div');
      copyChildren(n.firstElementChild.nextElementSibling, holder);
      dst.appendChild(numberedNote(doc, n.firstElementChild.textContent, holder));
      return;
    }

    if (name === 'img') {
      const src = bestImageSrc(n);
      if (!src) return;
      if (n.complete && n.naturalWidth > 0 && n.naturalWidth < 3) return; // tracking pixel
      const copy = doc.createElement('img');
      copy.setAttribute('src', src);
      const alt = n.getAttribute('alt');
      if (alt) copy.setAttribute('alt', alt);
      dst.appendChild(copy);
      return;
    }

    const copy = doc.createElement(name);
    for (const attr of n.attributes) {
      if (!KEEP_ATTRS.has(attr.name)) continue;
      copy.setAttribute(attr.name, attr.name === 'href' ? absolute(attr.value) : attr.value);
    }
    copyChildren(n, copy);
    if (DROP_IF_EMPTY.has(name) && !copy.firstChild) return;
    if (DROP_IF_EMPTY.has(name) && !copy.textContent.trim() && !copy.querySelector('img,hr,br')) return;
    dst.appendChild(copy);
  }

  function copyChildren(src, dst) {
    for (let n = src.firstChild; n; n = n.nextSibling) copyNode(n, dst);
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

  // ---------------------------------------------------------------- recipe card
  // The recipe itself comes from the page's JSON-LD (content/recipe.js). Three things are not in it, or not in
  // a usable form, so they are read from the recipe card on the page: the photo (the one the page shows, which
  // is already loaded and in the cache), the Notes and Equipment sections, and the ingredient group names.
  const HEADING = 'h1,h2,h3,h4,h5,h6';
  const INGREDIENTS_TITLE = /^ingredients?:?$/i;
  const INSTRUCTIONS_TITLE = /^(?:instructions?|directions?|method|steps|preparation):?$/i;
  const jsonLdBlocks = () => {
    const blocks = [];
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        blocks.push(JSON.parse(script.textContent.replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '')));
      } catch (e) {
        // not JSON; the other blocks may still be
      }
    }
    return blocks;
  };

  /** The smallest element that holds both an "Ingredients" and an "Instructions" heading: the recipe card. */
  function findRecipeCard() {
    const titles = [...doc.querySelectorAll(HEADING)].filter((h) => INGREDIENTS_TITLE.test(squash(h.textContent)) && !isHidden(h));
    for (const heading of titles) {
      let el = heading.parentElement;
      for (let depth = 0; el && el !== doc.body && depth < 8; depth++, el = el.parentElement) {
        if ([...el.querySelectorAll(HEADING)].some((h) => INSTRUCTIONS_TITLE.test(squash(h.textContent)))) return { root: el, ingredients: heading };
      }
    }
    return null;
  }

  /** The photo shown in the card: a loaded, visible picture of some size that comes before the ingredients. */
  function recipeCardPhoto(card) {
    for (const img of card.root.querySelectorAll('img')) {
      if (!follows(img, card.ingredients) || hiddenWithin(img, card.root)) continue;
      const box = img.getBoundingClientRect();
      const src = shownSrc(img) || (img.complete ? '' : bestImageSrc(img));
      if (src && box.width >= 100 && box.height >= 100) return { src, alt: img.getAttribute('alt') || '' };
    }
    return null;
  }

  /** What sits under a heading in the card (Notes, Equipment), copied the way the whole-page view copies things. */
  function cardSection(card, title) {
    const heading = [...card.root.querySelectorAll(HEADING)].find((h) => title.test(squash(h.textContent)) && !isHidden(h));
    if (!heading) return '';
    const holder = doc.createElement('div');
    for (let n = heading.nextElementSibling; n && !n.matches(HEADING); n = n.nextElementSibling) copyNode(n, holder);
    return squash(holder.textContent) || holder.querySelector('img') ? holder.innerHTML : '';
  }

  /** WP Recipe Maker wraps each ingredient group in its own element, with the group's name inside. */
  function ingredientGroups(card) {
    const groups = [...card.root.querySelectorAll('.wprm-recipe-ingredient-group')].filter((g) => !isHidden(g));
    return groups.map((g) => {
      const name = g.querySelector('.wprm-recipe-group-name');
      return { name: name ? squash(name.textContent) : '', count: [...g.querySelectorAll('li')].filter((li) => !isHidden(li)).length };
    });
  }

  function extractRecipe() {
    try {
      const recipe = globalThis.__tidyreaderRecipe && globalThis.__tidyreaderRecipe.pickRecipe(jsonLdBlocks());
      if (!recipe) return null;
      const card = findRecipeCard();
      const extras = {};
      const photo = card && recipeCardPhoto(card);
      if (photo) {
        extras.cover = photo.src;
        extras.coverAlt = photo.alt;
      } else if (recipe.image) {
        extras.cover = absolute(recipe.image);
      }
      if (card) {
        extras.ingredientGroups = ingredientGroups(card);
        extras.equipmentHtml = cardSection(card, /^(?:equipment|tools?|special equipment):?$/i);
        extras.notesHtml = cardSection(card, /^(?:recipe )?notes?:?$/i);
      }
      return { name: recipe.name, html: globalThis.__tidyreaderRecipe.recipeHtml(recipe, extras) };
    } catch (err) {
      console.warn('TidyReader: could not read the recipe', err);
      return null;
    }
  }

  // ---------------------------------------------------------------- assemble
  const article = extractArticle();
  const recipe = extractRecipe();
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
    recipe: recipe ? recipe.html : null,
    recipeName: recipe ? recipe.name : '',
    article: article ? article.content : null,
    page: extractPage(),
    selection: extractSelection(),
  };
};

// scripting.executeScript({files}) hands back the script's completion value, and the assignment
// above evaluates to a function, which cannot be structured-cloned (Firefox rejects the whole call).
undefined;
