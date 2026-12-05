// Builds the HTML that goes into the editable article from an extraction job.
// `sanitize` is injected (DOMPurify in the viewer, a stub in tests).

export const SOURCES = ['recipe', 'article', 'page', 'selection'];

export const SOURCE_LABELS = {
  recipe: 'Recipe card',
  article: 'Article (reader view)',
  page: 'Whole page',
  selection: 'Selection',
};

/** DOMPurify configuration. Strict: no scripts, forms, frames, inline styles, classes or ids. */
export const PURIFY_CONFIG = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: [
    'style', 'form', 'input', 'button', 'select', 'textarea', 'iframe', 'object', 'embed', 'link', 'meta',
    'script', 'svg', 'math', 'audio', 'video', 'source', 'dialog', 'base',
  ],
  FORBID_ATTR: ['style', 'class', 'id', 'srcset', 'sizes', 'loading', 'name'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  KEEP_CONTENT: true,
};

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Which sources the job actually has data for. */
export function availableSources(job) {
  return SOURCES.filter((s) => typeof job[s] === 'string' && job[s].trim());
}

/** The wanted source if it has data, otherwise the best one that does. */
export function chooseSource(job, wanted) {
  const have = availableSources(job);
  for (const candidate of [wanted, 'article', 'page', 'selection']) {
    if (have.includes(candidate)) return candidate;
  }
  return null;
}

/**
 * Source to show first: a selection if the user clicked "Open selection in TidyReader", else the recipe card
 * when the page has a recipe, else the article.
 */
export function initialSource(job) {
  return chooseSource(job, job.preferred === 'selection' ? 'selection' : 'recipe');
}

/**
 * The job as the title block and the exports should see it for this source. The recipe card carries the
 * recipe's own title, and the page's subtitle ("Available Now", a standfirst) does not belong above it.
 */
export function jobForSource(job, source) {
  return source === 'recipe' ? { ...job, title: job.recipeName || job.title, subtitle: '' } : job;
}

export function formatDate(value) {
  if (!value) return '';
  // A bare "2026-10-13" is a calendar date. new Date() would read it as UTC midnight, which is the
  // previous day for anyone west of Greenwich, so build it as a local date instead.
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  const d = bare ? new Date(+bare[1], +bare[2] - 1, +bare[3]) : new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

/** The page's icon, if it is something an <img> can safely show. Comes from the page, so it is checked. */
export function safeIconUrl(url) {
  return typeof url === 'string' && /^(https?:\/\/|data:image\/(png|gif|jpe?g|webp|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,])/i.test(url.trim())
    ? url.trim()
    : '';
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

/**
 * Title block. Every part is always present; settings hide parts with CSS.
 *
 *   title
 *   subtitle
 *   ─────────────────────────────────────────
 *   [favicon] address
 *   site name
 *   author                                              date
 */
export function buildHeaderHtml(job) {
  const by = job.byline ? `<div class="pf-by">${escapeHtml(job.byline)}</div>` : '';
  const site = job.siteName ? `<div class="pf-site">${escapeHtml(job.siteName)}</div>` : '';
  const date = formatDate(job.publishedTime);
  const dateHtml = date ? `<span class="pf-date">${escapeHtml(date)}</span>` : '';
  const icon = safeIconUrl(job.favicon);
  const iconHtml = icon ? `<img class="pf-favicon" src="${escapeHtml(icon)}" alt="" referrerpolicy="no-referrer">` : '';
  const url = job.url ? `<span class="pf-url">${escapeHtml(job.url)}</span>` : '';
  const source = iconHtml || url ? `<div class="pf-source"><span class="pf-origin">${iconHtml}${url}</span></div>` : '';
  const credit = by || dateHtml ? `<div class="pf-credit">${by}${dateHtml}</div>` : '';
  const subtitle = job.subtitle ? `<div class="pf-subtitle">${escapeHtml(job.subtitle)}</div>` : '';
  return (
    `<header class="pf-header"><div class="pf-top"><h1 class="pf-title">${escapeHtml(job.title || 'Untitled')}</h1>${subtitle}</div>` +
    `<div class="pf-meta">${source}${site}${credit}</div></header>`
  );
}

/** Returns { source, html } or null when the job has no content at all. */
export function buildContent(job, wanted, sanitize) {
  const source = chooseSource(job, wanted);
  if (!source) return null;
  return { source, html: buildHeaderHtml(jobForSource(job, source)) + sanitize(job[source]) };
}

/** Post-processing on the live DOM after sanitising: safe link targets, no referrer for images. */
export function hardenLinksAndImages(root) {
  for (const a of root.querySelectorAll('a[href]')) {
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
  }
  for (const img of root.querySelectorAll('img')) {
    img.setAttribute('referrerpolicy', 'no-referrer');
    img.removeAttribute('width');
    img.removeAttribute('height');
  }
}
