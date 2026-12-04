// Thin wrapper over browser.storage. Everything the viewer persists goes through here.
//
//   storage.local    tr.presets   { [id]: { id, name, settings, updated } }   the user's presets
//                    tr.working   { baseId, settings }                         what was on screen last time
//                    tr.sites     { [hostname]: presetId }                     "use this preset on this site"
//                    tr.ui        { sidebar, open: { [section]: bool } }
//                    tr.prefs     { markdown: {...}, rsvp: {...} }          export and reading preferences (see lib/export.js)
//   storage.session  job:<id>     the extraction result handed over by background.js

const api = globalThis.browser ?? globalThis.chrome;

const K = {
  presets: 'tr.presets',
  working: 'tr.working',
  sites: 'tr.sites',
  ui: 'tr.ui',
  prefs: 'tr.prefs',
};

export async function loadState() {
  const got = await api.storage.local.get(Object.values(K));
  return {
    presets: got[K.presets] || {},
    working: got[K.working] || null,
    sites: got[K.sites] || {},
    ui: got[K.ui] || {},
    prefs: got[K.prefs] || null,
  };
}

export const savePresets = (presets) => api.storage.local.set({ [K.presets]: presets });
export const saveWorking = (working) => api.storage.local.set({ [K.working]: working });
export const saveSites = (sites) => api.storage.local.set({ [K.sites]: sites });
export const saveUi = (ui) => api.storage.local.set({ [K.ui]: ui });
export const savePrefs = (prefs) => api.storage.local.set({ [K.prefs]: prefs });

export async function loadJob(id) {
  const key = 'job:' + id;
  const got = await api.storage.session.get(key);
  return got[key] || null;
}
