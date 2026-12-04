// A fake `browser` API for running the viewer in a normal tab during development and tests.
// storage.local and storage.session both live in localStorage (shared between tabs, so a harness
// page can create a job and the viewer tab can read it).
(() => {
  const area = (prefix) => ({
    async get(keys) {
      const all = Object.keys(localStorage).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
      const wanted = keys == null ? all : typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      const out = {};
      for (const k of wanted) {
        const raw = localStorage.getItem(prefix + k);
        if (raw !== null) out[k] = JSON.parse(raw);
        else if (keys && typeof keys === 'object' && !Array.isArray(keys)) out[k] = keys[k];
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) localStorage.setItem(prefix + k, JSON.stringify(v));
    },
    async remove(keys) {
      for (const k of [].concat(keys)) localStorage.removeItem(prefix + k);
    },
    async clear() {
      for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k);
    },
  });
  // downloads: nothing is written; the request is recorded in window.__downloads and reported as finished.
  const listeners = new Set();
  const downloads = [];
  window.__downloads = downloads;
  window.browser = {
    downloads: {
      async download(options) {
        const id = downloads.length + 1;
        const text = options.url.startsWith('blob:') ? await fetch(options.url).then((r) => r.text()) : '';
        downloads.push({ id, state: 'complete', filename: '/shim/' + options.filename, saveAs: Boolean(options.saveAs), text });
        setTimeout(() => listeners.forEach((fn) => fn({ id, state: { current: 'complete' } })), 0);
        return id;
      },
      async search({ id }) {
        return downloads.filter((d) => d.id === id);
      },
      onChanged: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) },
    },
    storage: { local: area('shim.local.'), session: area('shim.session.') },
    runtime: { getURL: (p) => '/' + p.replace(/^\//, '') },
  };
})();
