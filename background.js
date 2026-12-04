// TidyReader background (event page). Classic script, no imports.
//
// Flow: toolbar button / shortcut / context menu
//   -> inject Readability + extractor into the active tab (needs only `activeTab`)
//   -> run the extractor, get back plain strings
//   -> park them in storage.session under a job id
//   -> open viewer/viewer.html#job=<id> next to the source tab
'use strict';

const api = globalThis.browser ?? globalThis.chrome;

const MENU_PAGE = 'tidyreader-page';
const MENU_SELECTION = 'tidyreader-selection';
const MAX_JOBS = 8;

api.runtime.onInstalled.addListener(async () => {
  await api.contextMenus.removeAll();
  api.contextMenus.create({ id: MENU_PAGE, title: 'Open in TidyReader', contexts: ['page'] });
  api.contextMenus.create({ id: MENU_SELECTION, title: 'Open selection in TidyReader', contexts: ['selection'] });
});

api.action.onClicked.addListener((tab) => run(tab, 'auto'));

api.contextMenus.onClicked.addListener((info, tab) => {
  if (tab) run(tab, info.menuItemId === MENU_SELECTION ? 'selection' : 'auto');
});

async function run(tab, preferred) {
  try {
    await api.action.setBadgeText({ text: '', tabId: tab.id });
    await api.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['vendor/Readability.js', 'content/recipe.js', 'content/extract.js'],
    });
    // Second call runs in the same isolated world, so the global defined by extract.js is visible.
    const [injection] = await api.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => globalThis.__tidyreaderExtract(),
    });
    const data = injection && injection.result;
    if (!data) throw new Error('The extractor returned nothing.');

    const id = crypto.randomUUID();
    await saveJob(id, { ...data, preferred, createdAt: Date.now() });
    await api.tabs.create({
      url: api.runtime.getURL('viewer/viewer.html') + '#job=' + id,
      index: tab.index + 1,
      openerTabId: tab.id,
    });
  } catch (err) {
    console.warn('TidyReader could not run on this tab:', err);
    // Restricted pages (about:*, addons.mozilla.org, the PDF viewer ...) cannot be scripted.
    api.action.setBadgeText({ text: '!', tabId: tab.id });
    api.action.setBadgeBackgroundColor({ color: '#c0392b', tabId: tab.id });
    // The tooltip carries the reason, so a failure is never a silent mystery.
    api.action.setTitle({ title: 'TidyReader could not run on this page: ' + ((err && err.message) || err), tabId: tab.id });
  }
}

async function saveJob(id, job) {
  const { 'tr.jobs': known = [] } = await api.storage.session.get('tr.jobs');
  const jobs = [...known, id];
  const evicted = jobs.splice(0, Math.max(0, jobs.length - MAX_JOBS));
  try {
    await api.storage.session.set({ ['job:' + id]: job, 'tr.jobs': jobs });
  } catch (err) {
    // Most likely the session quota: the whole-page variant is the biggest part, so drop it and retry.
    console.warn('Job too large, dropping the whole-page variant', err);
    delete job.page;
    await api.storage.session.set({ ['job:' + id]: job, 'tr.jobs': jobs });
  }
  if (evicted.length) await api.storage.session.remove(evicted.map((j) => 'job:' + j));
}
