// TidyReader viewer: shows the extracted page, wires up the editing tools, the settings
// sidebar and the preset panel.

import { DEFAULT_PRESET_ID, cloneSettings, normalizeSettings, settingsEqual } from '../lib/settings.js';
import { buildCss } from '../lib/css.js';
import {
  PURIFY_CONFIG,
  SOURCE_LABELS,
  availableSources,
  buildContent,
  hardenLinksAndImages,
  hostOf,
  initialSource,
  jobForSource,
} from '../lib/content.js';
import { QUICK_REMOVE, removeBySelector, serialize } from '../lib/dom-ops.js';
import { createTyping, editRun, htmlOf, replaceRun } from '../lib/edit.js';
import { History } from '../lib/history.js';
import { refreshLinkIndex } from '../lib/links.js';
import { MODES, createPicker, isTyping } from '../lib/picker.js';
import { EDITOR_CSS } from '../lib/editor-css.js';
import { addImported, findPreset, isBuiltin, listPresets, makePreset, parseImport, serializeExport, uniqueName } from '../lib/presets.js';
import * as store from '../lib/store.js';
import { describeTarget } from '../lib/export.js';
import { readingBlocks } from '../lib/reading.js';
import { exportMarkdown } from './exporter.js';
import { createMenu } from './menu.js';
import { createPrefsPanel } from './prefs-panel.js';
import { createRsvp } from './rsvp.js';
import { createSidebar } from './sidebar.js';

const $ = (selector, scope = document) => scope.querySelector(selector);

/** Everything that changes while the viewer is open. */
const S = {
  job: null,
  source: null,
  settings: null, // live, possibly mid-edit: normalised only when compared, saved or turned into CSS
  baseId: DEFAULT_PRESET_ID, // the preset the settings started from
  presets: {}, // the user's saved presets
  sites: {},
  ui: {},
  mode: 'select',
  deleteTool: 'delete', // what the Delete button does: 'delete' | 'section' | 'toend'
  host: '',
  nameAction: null, // 'saveas' | 'rename' while the name box is open
};

const history = new History(100);
let shadow;
let root;
let linksEl; // the "Links at the end" list: outside the editable article, rebuilt from it (lib/links.js)
let picker;
let typing; // the Edit tool: typing into the article (lib/edit.js)
let sidebar;
let prefsPanel;
let rsvp;
let cssEl;
let pageCssEl;

const sanitize = (html) => window.DOMPurify.sanitize(html, PURIFY_CONFIG);

main().catch((err) => {
  console.error(err);
  showEmpty('Something went wrong', String((err && err.message) || err));
});

// ================================================================== start-up

async function main() {
  const state = await store.loadState();
  S.presets = state.presets;
  S.sites = state.sites;
  S.ui = state.ui;
  applyUiState();

  const jobId = new URLSearchParams(location.hash.slice(1)).get('job');
  if (!jobId) return showEmpty();

  const job = await store.loadJob(jobId);
  if (!job) {
    return showEmpty(
      'This page has expired',
      'Extracted pages are only kept until the browser closes. Go back to the original page and click TidyReader again.',
    );
  }
  const first = initialSource(job);
  if (!first) return showEmpty('Nothing to show', 'TidyReader could not find any readable content on that page.');

  S.job = job;
  S.host = hostOf(job.url);
  chooseInitialSettings(state.working);

  buildStage();
  buildToolbar();
  sidebar = createSidebar({ root: $('#sidebar'), getSettings: () => S.settings, onChange: onSettingsChanged });
  prefsPanel = createPrefsPanel({ root: $('#sidebar'), initial: state.prefs, onChange: onPrefsChanged });
  rsvp = createRsvp({ onSpeed: (wpm) => prefsPanel.set('rsvp.wpm', wpm) });
  wireSidebarChrome();
  wirePresetPanel();
  wireTopbar();
  wireMoreMenu();
  wireHtmlDialog();

  buildSourceSelect();
  loadSource(first, { replaceHistory: true });
  sidebar.sync();
  prefsPanel.sync();
  showWhereItSaves();
  applyStyles();
  refreshPresetUi();
  setMode('select');

  document.title = job.title || 'TidyReader';
  $('#doc-title').textContent = job.title || job.url;
}

function showEmpty(title, text) {
  if (title) $('#empty-title').textContent = title;
  if (text) $('#empty-text').textContent = text;
  $('#empty').hidden = false;
}

function chooseInitialSettings(working) {
  const siteId = S.sites[S.host];
  const sitePreset = siteId && findPreset(siteId, S.presets);
  if (sitePreset) {
    S.baseId = sitePreset.id;
    S.settings = cloneSettings(sitePreset.settings);
  } else if (working && working.settings) {
    S.baseId = findPreset(working.baseId, S.presets) ? working.baseId : DEFAULT_PRESET_ID;
    S.settings = normalizeSettings(working.settings);
  } else {
    S.baseId = DEFAULT_PRESET_ID;
    S.settings = cloneSettings(findPreset(DEFAULT_PRESET_ID, S.presets).settings);
  }
}

// ================================================================== the article stage

function buildStage() {
  shadow = $('#host').attachShadow({ mode: 'open' });
  shadow.innerHTML =
    '<style id="pf-css"></style><style id="pf-editor"></style>' +
    '<div id="pf-page"><article id="pf-content"></article><section id="pf-links" aria-label="Links" hidden></section></div>';
  cssEl = shadow.querySelector('#pf-css');
  shadow.querySelector('#pf-editor').textContent = EDITOR_CSS;
  root = shadow.querySelector('#pf-content');
  linksEl = shadow.querySelector('#pf-links');

  const page = shadow.querySelector('#pf-page');
  page.lang = S.job.lang || 'en'; // hyphenation needs a language
  if (S.job.dir) page.dir = S.job.dir;

  // @page is ignored inside shadow trees, so those rules live in the main document.
  pageCssEl = document.createElement('style');
  document.head.append(pageCssEl);

  picker = createPicker({
    shadow,
    root,
    getMode: () => S.mode,
    onChange: commit,
    onSelection: updateSelectionBar,
    onInfo: showHoverInfo,
  });
  typing = createTyping({ root, onCommit: commit, onExit: () => setMode('select') });
}

function applyStyles() {
  const { pageCss, contentCss } = buildCss(S.settings);
  cssEl.textContent = contentCss;
  pageCssEl.textContent = pageCss;
}

/** Numbers the links in the article and rebuilds the list below it: after anything that changes the article or the setting. */
function refreshLinks() {
  const on = Boolean(S.settings && S.settings.links && S.settings.links.index);
  refreshLinkIndex(root, linksEl, { on, pageUrl: S.job.url });
}

function loadSource(source, { replaceHistory = false } = {}) {
  const built = buildContent(S.job, source, sanitize);
  if (!built) return;
  typing.flush(); // what was just typed gets its own undo step before the article is replaced
  S.source = built.source;
  // built.html is the escaped header plus the DOMPurify-sanitised page content (see lib/content.js).
  root.innerHTML = built.html;
  hardenLinksAndImages(root);
  const snapshot = { html: serialize(root), source: S.source };
  if (replaceHistory) history.reset(snapshot);
  else history.push(snapshot);
  $('#source').value = S.source;
  picker.reset();
  refreshLinks();
  updateHistoryButtons();
}

function commit() {
  history.push({ html: serialize(root), source: S.source });
  refreshLinks();
  updateHistoryButtons();
}

function restoreSnapshot(snapshot) {
  if (!snapshot) return;
  // snapshot.html came out of serialize(root) earlier in this session: already-sanitised content.
  root.innerHTML = snapshot.html;
  S.source = snapshot.source;
  $('#source').value = S.source;
  picker.reset();
  refreshLinks();
  updateHistoryButtons();
}

/** Undo and redo of whole steps. Anything typed but not yet recorded is recorded first, so it is not lost. */
function undo() {
  typing.flush();
  restoreSnapshot(history.undo());
}

function redo() {
  typing.flush();
  restoreSnapshot(history.redo());
}

function updateHistoryButtons() {
  $('#undo').disabled = !history.canUndo;
  $('#redo').disabled = !history.canRedo;
}

// ================================================================== top bar & tools

function buildSourceSelect() {
  const select = $('#source');
  const have = availableSources(S.job);
  select.replaceChildren(...have.map((s) => new Option(SOURCE_LABELS[s], s)));
  select.disabled = have.length < 2;
  select.addEventListener('change', () => loadSource(select.value));
}

const DELETE_TOOLS = ['delete', 'section', 'toend'];
const DELETE_BUTTON_LABEL = { delete: 'Delete', section: 'Delete section', toend: 'Delete to end' };
const DELETE_CHOICES = [
  { id: 'delete', label: 'Element', hint: 'Delete the element you click' },
  { id: 'section', label: 'Section', hint: 'Delete a heading and everything under it' },
  { id: 'toend', label: 'To end', hint: 'Delete the element you click and everything after it' },
];
const SELECTION_ACTIONS = [
  { id: 'delete', label: 'Delete', shortcut: 'Del' },
  { id: 'quote', label: 'Wrap in quote', hint: 'Put the selected blocks inside one block quote (blocks that are apart get one each)' },
  { id: 'unquote', label: 'Remove quote', hint: 'Take the selected blocks out of the quote around them' },
  { id: 'html', label: 'Edit HTML…', hint: 'Change the HTML of one block, or of blocks that are next to each other' },
];

let deleteMenu;
let actionsMenu;

function buildToolbar() {
  for (const b of $('#modes').querySelectorAll('button[data-mode]')) b.addEventListener('click', () => setMode(b.dataset.mode));

  // Delete is a split button: the main part uses the chosen delete tool, the drop-down changes it.
  deleteMenu = createMenu({
    anchor: $('#delete-more'),
    label: 'What Delete removes',
    onPick: (id) => setMode(id),
  });

  actionsMenu = createMenu({
    anchor: $('#sel-actions'),
    label: 'Actions for the selection',
    onPick: runSelectionAction,
  });
  actionsMenu.setItems(SELECTION_ACTIONS);
  $('#sel-clear').addEventListener('click', () => picker.clearSelection());

  const quick = $('#quick-remove');
  quick.replaceChildren(new Option('Remove all…', ''), ...QUICK_REMOVE.map((q) => new Option(q.label, q.id)));
  quick.addEventListener('change', () => {
    const item = QUICK_REMOVE.find((q) => q.id === quick.value);
    quick.value = '';
    if (!item) return;
    typing.flush();
    picker.clearHover();
    const n = item.run(root);
    if (n > 0) {
      picker.reset();
      commit();
      toast(`${item.label}: ${n} ${n === 1 ? 'change' : 'changes'}`);
    } else {
      toast(`No ${item.label.toLowerCase()} found`);
    }
  });

  $('#selector-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const selector = $('#selector').value.trim();
    if (!selector) return;
    typing.flush();
    const n = removeBySelector(root, selector);
    if (n < 0) return toast('That is not a valid CSS selector');
    if (n === 0) return toast('Nothing matched');
    picker.reset();
    commit();
    toast(`Removed ${n} ${n === 1 ? 'element' : 'elements'}`);
  });
}

function setMode(id) {
  if (id === 'edit') typing.start();
  else typing.stop();
  S.mode = id;
  if (DELETE_TOOLS.includes(id)) S.deleteTool = id;

  const main = $('#delete-main');
  main.dataset.mode = S.deleteTool;
  main.textContent = DELETE_BUTTON_LABEL[S.deleteTool];
  main.title = MODES[S.deleteTool].hint;
  $('#delete-split').classList.toggle('on', DELETE_TOOLS.includes(id));
  deleteMenu.setItems(DELETE_CHOICES.map((c) => ({ ...c, checked: c.id === S.deleteTool })));

  for (const b of $('#modes').querySelectorAll('button[data-mode]')) {
    b.setAttribute('aria-checked', String(b.dataset.mode === id));
    if (b !== main) b.title = MODES[b.dataset.mode].hint;
  }
  const extra = id === 'browse' || id === 'edit' ? '' : '  (Shift: select · Alt: delete section · Ctrl: delete to end · ↑/↓: widen or narrow)';
  const hint = $('#hint');
  hint.textContent = hint.title = MODES[id].hint + extra;
  picker.reset();
}

function showHoverInfo(info) {
  $('#hover-info').textContent = info ? info.text + (info.count > 1 ? `  ·  ${info.count} elements` : '') : '';
}

function updateSelectionBar(n) {
  $('#selbar').classList.toggle('has-selection', n > 0);
  $('#selcount').textContent = n ? `${n} selected` : 'Nothing selected';
  $('#sel-actions').disabled = n === 0;
  $('#sel-clear').disabled = n === 0;
  if (n === 0 && actionsMenu) actionsMenu.close();
}

function runSelectionAction(id) {
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  if (id === 'delete') {
    picker.deleteSelected();
  } else if (id === 'quote') {
    const { quotes, blocks } = picker.wrapSelectedInQuote();
    toast(
      quotes
        ? `Wrapped ${plural(blocks, 'block')} in ${quotes === 1 ? 'a quote' : plural(quotes, 'quote')}`
        : 'Nothing in the selection can be put in a quote',
    );
  } else if (id === 'unquote') {
    const n = picker.unquoteSelected();
    toast(n ? `Removed ${plural(n, 'quote')}` : 'The selection is not inside a quote');
  } else if (id === 'html') {
    openHtmlEditor();
  }
}

// ================================================================== Edit HTML

let htmlTarget = null; // { run, shown } while the dialog is open

function openHtmlEditor() {
  const run = editRun(root, picker.selected);
  if (!run) return toast('To edit HTML, select one block, or blocks that are next to each other', 5000);
  picker.clearHover();
  const box = $('#html-text');
  box.value = htmlOf(run);
  htmlTarget = { run, shown: box.value };
  $('#html-dialog').showModal();
  box.focus();
  box.setSelectionRange(0, 0);
  box.scrollTop = 0;
}

function applyHtml() {
  const target = htmlTarget;
  const html = $('#html-text').value;
  $('#html-dialog').close();
  if (!target || html === target.shown || !target.run.every((el) => root.contains(el))) return;
  const { removed } = replaceRun(root, target.run, html, window.DOMPurify);
  picker.reset();
  commit();
  if (removed.length) toast(`Applied, but these were removed for safety: ${removed.join(', ')}`, 6000);
}

function wireHtmlDialog() {
  const dialog = $('#html-dialog');
  $('#html-apply').addEventListener('click', applyHtml);
  $('#html-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => (htmlTarget = null));
  $('#html-text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      applyHtml();
    }
  });
}

let toastTimer;
function toast(message, ms = 2600) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

function wireTopbar() {
  $('#undo').addEventListener('click', undo);
  $('#redo').addEventListener('click', redo);
  $('#restore').addEventListener('click', () => {
    loadSource(S.source); // pushes a history entry, so even this can be undone
    toast('Restored. Undo brings your edits back.');
  });
  $('#print').addEventListener('click', printNow);
  window.addEventListener('beforeprint', () => {
    picker.clearHover();
    nameThePrint(); // Ctrl+P and the browser's menu come this way
  });

  document.addEventListener('keydown', (e) => {
    if (isTyping(e)) return; // in a text field, or typing in the article: Ctrl+Z is the browser's own
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (key === 'y') {
      e.preventDefault();
      redo();
    }
  });
}

// ================================================================== More: Markdown and RSVP

const MORE_ITEMS = [
  { id: 'markdown', label: 'Save as Markdown', hint: 'Save the cleaned article as a Markdown (.md) file. Where it goes is set under Export settings.' },
  { id: 'rsvp', label: 'RSVP reader', hint: 'Read the article one word at a time' },
  { id: 'settings', label: 'Export settings…', hint: 'Choose where Markdown is saved, and how the RSVP reader looks', separator: true },
];

function wireMoreMenu() {
  const menu = createMenu({ anchor: $('#more'), label: 'More ways to save or read', align: 'right', onPick: runMore });
  menu.setItems(MORE_ITEMS);
}

function runMore(id) {
  if (id === 'markdown') saveMarkdown();
  else if (id === 'rsvp') openRsvp();
  else if (id === 'settings') showExportSettings();
}

/** The title in the title block, if it has been typed over; otherwise ''. */
function editedTitle() {
  const tidy = (text) => String(text || '').replace(/\s+/g, ' ').trim();
  const shown = tidy(root.querySelector('.pf-title')?.textContent);
  return shown && shown !== tidy(jobForSource(S.job, S.source).title || 'Untitled') ? shown : '';
}

/** The job as exports and the RSVP reader should see it: the recipe's title, or the one typed over it. */
function currentJob() {
  const job = jobForSource(S.job, S.source);
  return { ...job, title: editedTitle() || job.title };
}

async function saveMarkdown() {
  typing.flush();
  try {
    const { message } = await exportMarkdown({ job: currentJob(), root, prefs: prefsPanel.prefs });
    toast(message, 7000);
  } catch (err) {
    toast((err && err.message) || 'Could not save the file', 7000);
  }
}

function openRsvp() {
  picker.clearHover();
  // The title is read first if the title block is switched on, like on the printed page.
  const job = currentJob(); // the recipe card is titled by the recipe
  const title = normalizeSettings(S.settings).header.title ? job.title || '' : '';
  const blocks = readingBlocks(root, { title });
  if (!rsvp.open({ blocks, prefs: prefsPanel.prefs.rsvp, title: job.title || S.host })) toast('There is no text to read');
}

function showExportSettings() {
  document.body.classList.remove('sidebar-closed');
  $('#toggle-sidebar').setAttribute('aria-pressed', 'true');
  S.ui.sidebar = true;
  const section = $('#export-sec');
  section.open = true; // its toggle handler remembers this
  store.saveUi(S.ui);
  section.scrollIntoView({ block: 'start' });
  $('#pref-target').focus();
}

/** The "Saved to: ..." line under the Markdown settings. */
function showWhereItSaves() {
  $('#export-where').textContent = describeTarget(prefsPanel.prefs, S.job);
}

let prefsTimer;
function onPrefsChanged() {
  showWhereItSaves();
  clearTimeout(prefsTimer);
  prefsTimer = setTimeout(() => store.savePrefs(prefsPanel.prefs), 300);
}

function printNow() {
  picker.clearHover();
  picker.clearSelection();
  typing.flush();
  nameThePrint();
  window.print();
}

/** The document title becomes the suggested PDF file name. */
function nameThePrint() {
  document.title = editedTitle() || S.job.title || 'TidyReader';
}

// ================================================================== sidebar chrome

function applyUiState() {
  document.body.classList.toggle('sidebar-closed', S.ui.sidebar === false);
  for (const d of document.querySelectorAll('details.sec')) {
    const saved = S.ui.open && S.ui.open[d.dataset.sec];
    if (typeof saved === 'boolean') d.open = saved;
  }
}

function wireSidebarChrome() {
  const toggle = $('#toggle-sidebar');
  toggle.setAttribute('aria-pressed', String(S.ui.sidebar !== false));
  toggle.addEventListener('click', () => {
    const closed = document.body.classList.toggle('sidebar-closed');
    toggle.setAttribute('aria-pressed', String(!closed));
    S.ui.sidebar = !closed;
    store.saveUi(S.ui);
  });
  for (const d of document.querySelectorAll('details.sec')) {
    d.addEventListener('toggle', () => {
      S.ui.open = { ...S.ui.open, [d.dataset.sec]: d.open };
      store.saveUi(S.ui);
    });
  }
}

// ================================================================== settings -> styles, working copy

let saveTimer;
function onSettingsChanged() {
  applyStyles();
  refreshLinks(); // the "Links at the end" switch, or a different preset
  refreshPresetUi();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.saveWorking({ baseId: S.baseId, settings: normalizeSettings(S.settings) }), 300);
}

// ================================================================== presets

const baseSettings = () => {
  const preset = findPreset(S.baseId, S.presets);
  return preset ? preset.settings : null;
};
const isModified = () => {
  const base = baseSettings();
  return !base || !settingsEqual(S.settings, base);
};

function refreshPresetUi() {
  const select = $('#preset-select');
  select.textContent = '';
  const modified = isModified();
  const groups = { builtin: document.createElement('optgroup'), mine: document.createElement('optgroup') };
  groups.builtin.label = 'Built-in';
  groups.mine.label = 'My presets';
  for (const p of listPresets(S.presets)) {
    const label = p.name + (p.id === S.baseId && modified ? '  (modified)' : '');
    (p.builtin ? groups.builtin : groups.mine).append(new Option(label, p.id));
  }
  select.append(groups.builtin);
  if (groups.mine.children.length) select.append(groups.mine);
  select.value = S.baseId;

  const builtin = isBuiltin(S.baseId);
  $('#preset-save').disabled = !modified;
  $('#preset-save').title = builtin ? 'Built-in presets cannot be changed: this saves a copy' : 'Overwrite this preset';
  $('#preset-revert').disabled = !modified;
  $('#preset-rename').disabled = builtin;
  $('#preset-delete').disabled = builtin;
  $('#preset-state').textContent = modified
    ? builtin
      ? 'Unsaved changes. Built-in presets stay as they are: use Save to keep a copy.'
      : 'Unsaved changes.'
    : 'No unsaved changes.';

  const rule = $('#site-rule');
  $('#site-host').textContent = S.host || 'this site';
  rule.disabled = !S.host;
  rule.checked = Boolean(S.host) && S.sites[S.host] === S.baseId;
}

function presetMessage(text, isError = false) {
  const el = $('#preset-message');
  el.textContent = text;
  el.classList.toggle('error', isError);
}

function loadPreset(id) {
  const preset = findPreset(id, S.presets);
  if (!preset) return;
  S.baseId = preset.id;
  S.settings = cloneSettings(preset.settings);
  sidebar.sync();
  onSettingsChanged();
}

function openNameRow(action, initial) {
  S.nameAction = action;
  $('#preset-name-row').hidden = false;
  const input = $('#preset-name');
  input.value = initial;
  input.focus();
  input.select();
}

function closeNameRow() {
  S.nameAction = null;
  $('#preset-name-row').hidden = true;
}

async function commitName() {
  const name = $('#preset-name').value.trim();
  if (!name) return;
  if (S.nameAction === 'saveas') {
    const preset = makePreset(name, S.settings, S.presets);
    S.presets = { ...S.presets, [preset.id]: preset };
    await store.savePresets(S.presets);
    S.baseId = preset.id;
    presetMessage(`Saved as “${preset.name}”.`);
  } else if (S.nameAction === 'rename' && S.presets[S.baseId]) {
    const current = S.presets[S.baseId];
    S.presets = { ...S.presets, [current.id]: { ...current, name: uniqueName(name, S.presets, current.id), updated: Date.now() } };
    await store.savePresets(S.presets);
    presetMessage('Renamed.');
  }
  closeNameRow();
  onSettingsChanged();
}

function wirePresetPanel() {
  $('#preset-select').addEventListener('change', (e) => {
    const id = e.target.value;
    if (isModified() && !confirm('Discard your unsaved changes?')) {
      e.target.value = S.baseId;
      return;
    }
    closeNameRow();
    presetMessage('');
    loadPreset(id);
  });

  $('#preset-save').addEventListener('click', async () => {
    if (isBuiltin(S.baseId) || !S.presets[S.baseId]) {
      return openNameRow('saveas', uniqueName('My ' + (findPreset(S.baseId, S.presets)?.name || 'preset'), S.presets));
    }
    S.presets = { ...S.presets, [S.baseId]: { ...S.presets[S.baseId], settings: normalizeSettings(S.settings), updated: Date.now() } };
    await store.savePresets(S.presets);
    presetMessage('Saved.');
    onSettingsChanged();
  });

  $('#preset-saveas').addEventListener('click', () => {
    const current = findPreset(S.baseId, S.presets);
    openNameRow('saveas', uniqueName(current ? current.name + ' copy' : 'My preset', S.presets));
  });

  $('#preset-rename').addEventListener('click', () => {
    if (S.presets[S.baseId]) openNameRow('rename', S.presets[S.baseId].name);
  });

  $('#preset-name-ok').addEventListener('click', commitName);
  $('#preset-name-cancel').addEventListener('click', closeNameRow);
  $('#preset-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commitName();
    else if (e.key === 'Escape') closeNameRow();
  });

  $('#preset-revert').addEventListener('click', () => {
    closeNameRow();
    loadPreset(S.baseId);
    presetMessage('Reverted to the saved preset.');
  });

  $('#preset-delete').addEventListener('click', async () => {
    const preset = S.presets[S.baseId];
    if (!preset || !confirm(`Delete the preset “${preset.name}”? This cannot be undone.`)) return;
    const { [preset.id]: _gone, ...rest } = S.presets;
    S.presets = rest;
    for (const host of Object.keys(S.sites)) if (S.sites[host] === preset.id) delete S.sites[host];
    await Promise.all([store.savePresets(S.presets), store.saveSites(S.sites)]);
    presetMessage(`Deleted “${preset.name}”.`);
    loadPreset(DEFAULT_PRESET_ID);
  });

  $('#site-rule').addEventListener('change', async (e) => {
    if (!S.host) return;
    if (e.target.checked) S.sites[S.host] = S.baseId;
    else delete S.sites[S.host];
    await store.saveSites(S.sites);
    presetMessage(e.target.checked ? `This preset will open automatically for ${S.host}.` : `${S.host} no longer has its own preset.`);
  });

  $('#preset-export').addEventListener('click', () => {
    const mine = Object.values(S.presets);
    if (!mine.length) return presetMessage('You have no saved presets yet. Use Save to create one.', true);
    const blob = new Blob([serializeExport(mine)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tidyreader-presets.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    presetMessage(`Exported ${mine.length} ${mine.length === 1 ? 'preset' : 'presets'}.`);
  });

  const file = $('#import-file');
  $('#preset-import').addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    file.value = '';
    if (!chosen) return;
    try {
      const { presets, added } = addImported(S.presets, parseImport(await chosen.text()));
      S.presets = presets;
      await store.savePresets(S.presets);
      refreshPresetUi();
      presetMessage(`Imported ${added.length} ${added.length === 1 ? 'preset' : 'presets'}: ${added.map((p) => p.name).join(', ')}.`);
    } catch (err) {
      presetMessage(err.message, true);
    }
  });
}
