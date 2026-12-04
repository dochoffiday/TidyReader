// The settings form. Controls declare which setting they edit with data-bind="columns.count";
// this module keeps the controls and the settings object in sync in both directions.

import { ELEMENT_ROWS, FONT_SUGGESTIONS, PAPERS } from '../lib/settings.js';

export function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

export function setPath(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  let o = obj;
  for (const k of keys) {
    if (typeof o[k] !== 'object' || o[k] === null) o[k] = {};
    o = o[k];
  }
  o[last] = value;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const WEIGHTS = ['300', '400', '500', '600', '700', '800', '900', 'normal', 'bold'];
const option = (value, label = value || '(default)') => `<option value="${esc(value)}">${esc(label)}</option>`;

function elementRowHtml(row) {
  const k = `elements.${row.key}`;
  const ph = row.placeholders || {};
  return `
  <details class="el" data-el="${row.key}" title="${esc(row.selector)}">
    <summary><span class="el-name">${esc(row.label)}</span><span class="el-sum"></span></summary>
    <div class="el-grid">
      <label class="field wide"><span class="label">Font</span>
        <input type="text" list="fonts" data-bind="${k}.fontFamily" data-css="font-family" placeholder="(default)" spellcheck="false"></label>
      <label class="field"><span class="label">Size</span>
        <input type="text" data-bind="${k}.fontSize" data-css="font-size" placeholder="${esc(ph.fontSize || '(default)')}" spellcheck="false"></label>
      <label class="field"><span class="label">Weight</span>
        <select data-bind="${k}.fontWeight">${option('')}${WEIGHTS.map((w) => option(w)).join('')}</select></label>
      <label class="field"><span class="label">Style</span>
        <select data-bind="${k}.fontStyle">${option('')}${option('normal')}${option('italic')}</select></label>
      <label class="field"><span class="label">Line height</span>
        <input type="text" data-bind="${k}.lineHeight" data-css="line-height" placeholder="(default)" spellcheck="false"></label>
      <label class="field wide"><span class="label">Colour</span>
        <input type="text" data-bind="${k}.color" data-css="color" data-color placeholder="(default)" spellcheck="false"></label>
      <label class="field wide"><span class="label">Extra CSS</span>
        <input type="text" data-bind="${k}.extra" placeholder="text-transform: uppercase; margin-top: 0" spellcheck="false"></label>
      ${row.hint ? `<p class="muted wide" style="margin:0">${esc(row.hint)}</p>` : ''}
      <button type="button" class="reset" data-reset="${row.key}">Clear ${esc(row.label)} overrides</button>
    </div>
  </details>`;
}

let colorContext;
function toHex(value) {
  colorContext ||= document.createElement('canvas').getContext('2d');
  colorContext.fillStyle = '#000000';
  colorContext.fillStyle = value;
  const out = colorContext.fillStyle;
  return /^#[0-9a-f]{6}$/i.test(out) ? out : '#000000';
}

export function readControl(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.type === 'number') return el.value === '' ? '' : Number(el.value);
  return el.value;
}

export function writeControl(el, value) {
  if (el.type === 'checkbox') el.checked = Boolean(value);
  else el.value = value === undefined || value === null ? '' : String(value);
}

/**
 * @param {object} opts
 * @param {Element} opts.root         the sidebar element
 * @param {() => object} opts.getSettings  returns the live settings object (mutated in place)
 * @param {(path: string) => void} opts.onChange  called after any edit
 */
export function createSidebar({ root, getSettings, onChange }) {
  // ---- static option lists
  document.getElementById('fonts').replaceChildren(...FONT_SUGGESTIONS.map((f) => new Option('', f)));
  root.querySelector('#paper').replaceChildren(...Object.entries(PAPERS).map(([id, p]) => new Option(p.label, id)));
  // Static template built from constants only; every interpolated value goes through esc().
  root.querySelector('#element-rows').innerHTML = ELEMENT_ROWS.map(elementRowHtml).join('');

  // ---- colour text boxes get a native colour picker next to them
  for (const text of root.querySelectorAll('input[data-color]')) {
    const wrap = document.createElement('div');
    wrap.className = 'color-pair';
    text.replaceWith(wrap);
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.setAttribute('aria-label', 'Pick a colour');
    wrap.append(text, picker);
    picker.addEventListener('input', () => {
      text.value = picker.value;
      text.dispatchEvent(new Event('input', { bubbles: true }));
    });
    text._picker = picker;
  }

  const controls = [...root.querySelectorAll('[data-bind]')];

  function validate(el) {
    if (el._picker) el._picker.classList.toggle('blank', !el.value.trim()); // empty = inherit: dim the swatch
    const prop = el.dataset.css;
    if (!prop) return;
    const v = el.value.trim();
    el.classList.toggle('invalid', Boolean(v) && !CSS.supports(prop, v));
  }

  function syncSeg() {
    for (const seg of root.querySelectorAll('[data-seg]')) {
      const input = seg.querySelector('input');
      for (const b of seg.querySelectorAll('button')) b.classList.toggle('on', b.dataset.value === String(input.value));
    }
  }

  function updateSummaries() {
    const settings = getSettings();
    for (const row of ELEMENT_ROWS) {
      const d = root.querySelector(`details.el[data-el="${row.key}"]`);
      const e = (settings.elements && settings.elements[row.key]) || {};
      const parts = [];
      if (e.fontFamily) parts.push(e.fontFamily.split(',')[0].replace(/["']/g, '').trim());
      if (e.fontSize) parts.push(e.fontSize);
      if (e.fontWeight) parts.push(e.fontWeight);
      if (e.fontStyle) parts.push(e.fontStyle);
      if (e.lineHeight) parts.push('lh ' + e.lineHeight);
      if (e.color) parts.push(e.color);
      if (e.extra) parts.push('+css');
      d.classList.toggle('has-values', parts.length > 0);
      d.querySelector('.el-sum').textContent = parts.join(' · ') || 'defaults';
    }
  }

  /** Push the current settings into every control. */
  function sync() {
    const settings = getSettings();
    for (const el of controls) {
      writeControl(el, getPath(settings, el.dataset.bind));
      validate(el);
      if (el._picker) el._picker.value = toHex(el.value);
    }
    syncSeg();
    updateSummaries();
  }

  for (const el of controls) {
    el.addEventListener('input', () => {
      setPath(getSettings(), el.dataset.bind, readControl(el));
      validate(el);
      if (el._picker) el._picker.value = toHex(el.value);
      syncSeg();
      updateSummaries();
      onChange(el.dataset.bind);
    });
  }

  for (const seg of root.querySelectorAll('[data-seg]')) {
    const input = seg.querySelector('input');
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-value]');
      if (!b) return;
      input.value = b.dataset.value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  root.querySelector('#element-rows').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-reset]');
    if (!b) return;
    const settings = getSettings();
    if (settings.elements) delete settings.elements[b.dataset.reset];
    sync();
    onChange('elements.' + b.dataset.reset);
  });

  return { sync, updateSummaries };
}
