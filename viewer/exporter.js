// Save as Markdown: builds the note from the live article and saves it with browser.downloads:
// a relative path inside Firefox's Downloads folder, or Firefox's Save dialog ("ask").
// An extension cannot write anywhere else; see lib/export.js.

import { buildMarkdownDocument } from '../lib/markdown.js';
import { downloadFilename } from '../lib/export.js';

const WAIT_FOR_FINISH_MS = 15000;

/**
 * @returns {Promise<{ message: string }>}  what to tell the user; rejects with an Error that can be shown as is
 */
export async function exportMarkdown({ job, root, prefs, now = new Date(), api = globalThis.browser ?? globalThis.chrome }) {
  const text = buildMarkdownDocument(job, root, prefs, now);
  return saveDownload({ api, text, filename: downloadFilename(prefs, job, now), saveAs: prefs.markdown.target === 'ask' });
}

async function saveDownload({ api, text, filename, saveAs }) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  try {
    let id;
    try {
      id = await api.downloads.download({ url, filename, saveAs, conflictAction: 'uniquify' });
    } catch (err) {
      if (/cancel/i.test(String((err && err.message) || err))) return { message: 'Save cancelled' };
      throw new Error(`Firefox would not save the file: ${(err && err.message) || err}`);
    }
    const item = await finished(api, id);
    if (item === 'timeout') return { message: 'Saving started. Check the Downloads panel in Firefox.' };
    return { message: item.filename ? `Saved ${item.filename}` : 'Saved' };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

/** Resolves with the finished download item (its `filename` is the full path), or 'timeout'. */
function finished(api, id) {
  return new Promise((resolve, reject) => {
    let timer;
    const stop = () => {
      clearTimeout(timer);
      api.downloads.onChanged.removeListener(onChanged);
    };
    const check = (item) => {
      if (!item) return;
      if (item.state === 'complete') (stop(), resolve(item));
      else if (item.state === 'interrupted') (stop(), reject(new Error(`The download stopped (${item.error || 'interrupted'}).`)));
    };
    const look = () => api.downloads.search({ id }).then(([item]) => check(item), () => {});
    const onChanged = (delta) => {
      if (delta.id === id && delta.state) look();
    };
    api.downloads.onChanged.addListener(onChanged);
    timer = setTimeout(() => (stop(), resolve('timeout')), WAIT_FOR_FINISH_MS);
    look(); // it may already be done
  });
}
