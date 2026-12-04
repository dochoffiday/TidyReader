// Preferences and pure helpers for "Save as Markdown": file names, folders and the YAML properties
// block. Nothing here touches the DOM or the browser, so it is all unit-tested.
//
// What a Firefox extension may do with files (this decides what "where to save" can mean):
//   downloads  save in the browser's Downloads folder
//   folder     save in a sub-folder of the Downloads folder, named in the settings
//   ask        show Firefox's own Save dialog, where the user can pick any folder
// An extension cannot write to an arbitrary absolute path (another drive, say).

export const TARGETS = ['downloads', 'folder', 'ask'];

/** Allowed ranges for the numeric RSVP settings (also used by the on-screen speed buttons). */
export const LIMITS = Object.freeze({ wpm: [60, 1500], fontSize: [24, 160] });

export const DEFAULT_PREFS = Object.freeze({
  markdown: Object.freeze({
    target: 'folder',
    folder: 'TidyReader', // inside the Downloads folder (used when target is 'folder')
    fileName: '{title}',
    properties: true, // YAML properties block at the top
    titleHeading: true, // "# Title" before the text
    images: true,
    tags: 'clippings',
  }),
  rsvp: Object.freeze({
    wpm: 300,
    fontSize: 64,
    pauseOnPunctuation: true,
    color: '#d9382c', // the highlighted letter
  }),
});

const text = (v, fallback, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : fallback);
const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);
const num = (v, fallback, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' && v !== null ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

/** Anything stored or typed -> a complete, valid preferences object. */
export function normalizePrefs(raw) {
  const m = (raw && raw.markdown) || {};
  const r = (raw && raw.rsvp) || {};
  const D = DEFAULT_PREFS;
  return {
    markdown: {
      target: TARGETS.includes(m.target) ? m.target : D.markdown.target,
      folder: text(m.folder, D.markdown.folder),
      fileName: text(m.fileName, D.markdown.fileName) || D.markdown.fileName,
      properties: bool(m.properties, D.markdown.properties),
      titleHeading: bool(m.titleHeading, D.markdown.titleHeading),
      images: bool(m.images, D.markdown.images),
      tags: text(m.tags, D.markdown.tags),
    },
    rsvp: {
      wpm: num(r.wpm, D.rsvp.wpm, ...LIMITS.wpm),
      fontSize: num(r.fontSize, D.rsvp.fontSize, ...LIMITS.fontSize),
      pauseOnPunctuation: bool(r.pauseOnPunctuation, D.rsvp.pauseOnPunctuation),
      color: typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color.trim()) ? r.color.trim().toLowerCase() : D.rsvp.color,
    },
  };
}

// ------------------------------------------------------------------ names

/** A single file or folder name that is safe on Windows, macOS and Linux, and in note apps that link by name. */
export function safeFileName(name, fallback = 'Untitled') {
  let s = String(name ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ') // forbidden on Windows, or breaks wiki-links in note apps (# ^ [ ])
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '') // no hidden files, no "." or ".."
    .replace(/[. ]+$/, ''); // Windows drops trailing dots and spaces
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s = '_' + s;
  s = [...s].slice(0, 120).join('').trim();
  return s || fallback;
}

/** "a/b\c" -> "a/b/c": every part made safe, empty parts and ".." dropped. Never absolute, never climbs out. */
export function safeFolder(path) {
  return String(path ?? '')
    .split(/[\\/]+/)
    .map((part) => safeFileName(part, ''))
    .filter(Boolean)
    .join('/');
}

/** "2026-10-13" in local time, or '' if the value is not a date. A bare date is a calendar date, not UTC. */
export function isoDay(value) {
  if (!value) return '';
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  const d = value instanceof Date ? value : bare ? new Date(+bare[1], +bare[2] - 1, +bare[3]) : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The file name (with .md) from the template: {title} {site} {author} {date} (published, else today). */
export function renderFileName(template, job, now = new Date()) {
  const values = {
    title: job.title || 'Untitled',
    site: job.siteName || '',
    author: job.byline || '',
    date: isoDay(job.publishedTime) || isoDay(now),
  };
  const filled = String(template || '{title}').replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '');
  return safeFileName(filled, safeFileName(values.title)) + '.md';
}

/** Path for downloads.download(): relative to the Downloads folder. "Ask" and "Downloads folder" use just the name. */
export function downloadFilename(prefs, job, now = new Date()) {
  const m = prefs.markdown;
  const name = renderFileName(m.fileName, job, now);
  return m.target === 'folder' ? [safeFolder(m.folder), name].filter(Boolean).join('/') : name;
}

/** One line telling the user where the note will end up, for the settings panel. */
export function describeTarget(prefs, job, now = new Date()) {
  const m = prefs.markdown;
  if (m.target === 'ask') return `Firefox will ask where to save “${renderFileName(m.fileName, job, now)}”.`;
  return `Saved to: Downloads / ${downloadFilename(prefs, job, now).split('/').join(' / ')}`;
}

// ------------------------------------------------------------------ properties block

const yamlString = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s*[\r\n]+\s*/g, ' ').trim() + '"';

/** "Clippings, web/reading #todo" -> ['Clippings', 'web/reading', 'todo']. Tags have no spaces. */
export function parseTags(value) {
  return String(value || '')
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#+/, '').replace(/[^\p{L}\p{N}_\-/]+/gu, '-').replace(/^-+|-+$/g, ''))
    .filter(Boolean);
}

/** The YAML properties block (Obsidian and other note apps show it as the note's properties). */
export function frontMatter(job, markdownPrefs, now = new Date()) {
  const lines = ['---', `title: ${yamlString(job.title || 'Untitled')}`];
  if (job.url) lines.push(`source: ${yamlString(job.url)}`);
  if (job.byline) lines.push(`author: ${yamlString(job.byline)}`);
  if (job.siteName) lines.push(`site: ${yamlString(job.siteName)}`);
  if (job.subtitle) lines.push(`description: ${yamlString(job.subtitle)}`);
  const published = isoDay(job.publishedTime);
  if (published) lines.push(`published: ${published}`);
  lines.push(`created: ${isoDay(now)}`);
  const tags = parseTags(markdownPrefs.tags);
  if (tags.length) lines.push('tags:', ...tags.map((t) => `  - ${t}`));
  lines.push('---');
  return lines.join('\n');
}
