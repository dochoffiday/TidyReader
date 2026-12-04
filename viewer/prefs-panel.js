// The "Export & reading" settings: global preferences (not part of a preset). Controls declare what they
// edit with data-pref="markdown.target"; rows that only matter for some choices carry
// data-when="markdown.target=downloads" (several values: "a,b").

import { normalizePrefs } from '../lib/export.js';
import { getPath, readControl, setPath, writeControl } from './sidebar.js';

/**
 * @param {object} opts
 * @param {Element} opts.root                     the element holding the controls
 * @param {object|null} opts.initial              stored preferences (anything: they are normalised)
 * @param {(path: string) => void} opts.onChange  called after every edit
 */
export function createPrefsPanel({ root, initial, onChange }) {
  const draft = normalizePrefs(initial); // raw while typing: normalised only when read
  const controls = [...root.querySelectorAll('[data-pref]')];
  const conditional = [...root.querySelectorAll('[data-when]')];
  const current = () => normalizePrefs(draft);

  function showRelevant() {
    const prefs = current();
    for (const el of conditional) {
      const [path, wanted] = el.dataset.when.split('=');
      el.hidden = !wanted.split(',').includes(String(getPath(prefs, path)));
    }
  }

  /** Push the preferences into every control. */
  function sync() {
    const prefs = current();
    for (const el of controls) writeControl(el, getPath(prefs, el.dataset.pref));
    showRelevant();
  }

  for (const el of controls) {
    el.addEventListener('input', () => {
      setPath(draft, el.dataset.pref, readControl(el));
      showRelevant();
      onChange(el.dataset.pref);
    });
    // When the user leaves a box, show what will really be used (a blank number becomes the default, ...).
    el.addEventListener('change', () => writeControl(el, getPath(current(), el.dataset.pref)));
  }

  return {
    get prefs() {
      return current();
    },
    sync,
    /** Change one preference from code (for example the RSVP speed buttons). */
    set(path, value) {
      setPath(draft, path, value);
      sync();
      onChange(path);
    },
  };
}
