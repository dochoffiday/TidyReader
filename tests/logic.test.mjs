import test from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../lib/history.js';
import {
  addImported,
  findPreset,
  isBuiltin,
  listPresets,
  makePreset,
  parseImport,
  serializeExport,
  uniqueName,
} from '../lib/presets.js';
import { DEFAULT_PRESET_ID } from '../lib/settings.js';
import {
  availableSources,
  buildContent,
  buildHeaderHtml,
  chooseSource,
  escapeHtml,
  formatDate,
  hostOf,
  initialSource,
  jobForSource,
  safeIconUrl,
} from '../lib/content.js';
import { getPath, setPath } from '../viewer/sidebar.js';

// ---------------------------------------------------------------- history
test('history: undo / redo walk the stack and a new edit drops the redo branch', () => {
  const h = new History();
  h.reset('a');
  assert.ok(!h.canUndo && !h.canRedo);
  h.push('b');
  h.push('c');
  assert.equal(h.undo(), 'b');
  assert.equal(h.undo(), 'a');
  assert.equal(h.undo(), null);
  assert.equal(h.redo(), 'b');
  h.push('x'); // branches
  assert.ok(!h.canRedo);
  assert.equal(h.current, 'x');
  assert.equal(h.undo(), 'b');
});

test('history: identical consecutive snapshots are ignored, objects are compared by value', () => {
  const h = new History();
  h.reset({ html: '<p>1</p>', source: 'article' });
  assert.equal(h.push({ html: '<p>1</p>', source: 'article' }), false);
  assert.equal(h.push({ html: '<p>1</p>', source: 'page' }), true);
});

test('history: the limit drops the oldest entries', () => {
  const h = new History(3);
  h.reset(0);
  for (let i = 1; i <= 5; i++) h.push(i);
  assert.equal(h.stack.length, 3);
  assert.equal(h.undo(), 4);
  assert.equal(h.undo(), 3);
  assert.equal(h.undo(), null);
});

// ---------------------------------------------------------------- presets
test('presets: built-ins come first, user presets are sorted by name', () => {
  const user = { u1: { id: 'user:1', name: 'zebra', settings: {} }, u2: { id: 'user:2', name: 'Apple', settings: {} } };
  const list = listPresets(user);
  assert.ok(list[0].builtin && list[0].id === DEFAULT_PRESET_ID);
  assert.deepEqual(list.filter((p) => !p.builtin).map((p) => p.name), ['Apple', 'zebra']);
});

test('presets: names stay unique across built-ins and user presets, case-insensitively', () => {
  const user = { a: { id: 'user:a', name: 'Mine', settings: {} }, b: { id: 'user:b', name: 'Mine (2)', settings: {} } };
  assert.equal(uniqueName('Fresh', user), 'Fresh');
  assert.equal(uniqueName('mine', user), 'mine (3)');
  assert.equal(uniqueName('Default', user), 'Default (2)');
  assert.equal(uniqueName('Mine', user, 'user:a'), 'Mine'); // renaming to its own name is fine
  assert.equal(uniqueName('   ', user), 'Untitled preset');
});

test('presets: findPreset prefers built-ins and normalises user settings', () => {
  assert.ok(isBuiltin('builtin:default') && !isBuiltin('user:x'));
  const found = findPreset('user:x', { 'user:x': { id: 'user:x', name: 'X', settings: { columns: { count: 99 } } } });
  assert.equal(found.settings.columns.count, 8);
  assert.equal(findPreset('user:missing', {}), null);
});

test('presets: export then import round-trips and never overwrites existing names', () => {
  const mine = makePreset('Two col', { columns: { count: 2 }, elements: { h2: { fontSize: '16px' } } }, {});
  const text = serializeExport([mine]);
  const imported = parseImport(text);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].settings.elements.h2.fontSize, '16px');
  const { presets, added } = addImported({ [mine.id]: mine }, imported);
  assert.equal(Object.keys(presets).length, 2);
  assert.equal(added[0].name, 'Two col (2)');
  assert.notEqual(added[0].id, mine.id);
});

test('presets: junk imports fail with readable messages and hostile values are scrubbed', () => {
  assert.throws(() => parseImport('not json'), /not valid JSON/);
  assert.throws(() => parseImport('{"app":"other","presets":[]}'), /not a TidyReader/);
  assert.throws(() => parseImport(JSON.stringify({ app: 'tidyreader', presets: [] })), /does not contain any presets/);
  const [p] = parseImport(JSON.stringify({ app: 'tidyreader', presets: [{ name: 'x', settings: { text: { fontSize: '1px; background:url(http://evil)' } } }] }));
  assert.equal(p.settings.text.fontSize, '');
});

// ---------------------------------------------------------------- content
test('content: source choice falls back to what exists', () => {
  const job = { article: '<p>a</p>', page: '<p>p</p>', selection: null };
  assert.deepEqual(availableSources(job), ['article', 'page']);
  assert.equal(chooseSource(job, 'selection'), 'article');
  assert.equal(chooseSource({ page: '<p>p</p>' }, 'article'), 'page');
  assert.equal(chooseSource({}, 'article'), null);
  assert.equal(initialSource({ ...job, selection: '<p>s</p>', preferred: 'selection' }), 'selection');
  assert.equal(initialSource({ ...job, selection: '<p>s</p>', preferred: 'auto' }), 'article');
});

test('content: a page with a recipe opens on the recipe card, and the other views stay available', () => {
  const job = { recipe: '<h2>Ingredients</h2>', recipeName: 'Chia Berry Jam', article: '<p>a</p>', page: '<p>p</p>', title: 'Chia Berry Jam - PlantYou', subtitle: 'Available Now' };
  assert.deepEqual(availableSources(job), ['recipe', 'article', 'page'], 'the card is listed first');
  assert.equal(initialSource({ ...job, preferred: 'auto' }), 'recipe');
  assert.equal(initialSource({ ...job, selection: '<p>s</p>', preferred: 'selection' }), 'selection', 'a selection still wins');
  assert.equal(initialSource({ ...job, recipe: null, preferred: 'auto' }), 'article', 'no recipe: the article, as before');
  assert.equal(chooseSource({ ...job, recipe: '' }, 'recipe'), 'article', 'an empty card does not count');
  assert.equal(chooseSource(job, 'article'), 'article', 'asking for the article gets the article');
  assert.equal(jobForSource(job, 'article'), job, 'other views see the job untouched');
  const forRecipe = jobForSource(job, 'recipe');
  assert.equal(forRecipe.title, 'Chia Berry Jam', "the recipe's own title");
  assert.equal(forRecipe.subtitle, '', "the page's subtitle is not shown above a recipe");
  assert.equal(jobForSource({ title: 'T' }, 'recipe').title, 'T', 'no recipe name: the page title');
  assert.equal(job.subtitle, 'Available Now', 'the job itself is not changed');
  const seen = [];
  const built = buildContent(job, 'recipe', (h) => (seen.push(h), h));
  assert.deepEqual(seen, ['<h2>Ingredients</h2>']);
  assert.match(built.html, /class="pf-title">Chia Berry Jam<\/h1>/);
  assert.ok(!built.html.includes('Available Now') && !built.html.includes('PlantYou'), 'title block uses the recipe name and no page subtitle');
});

test('content: header escapes everything and always contains every part that has data', () => {
  const html = buildHeaderHtml({ title: '<b>Hi</b> & "you"', byline: 'A <script>', siteName: "O'Neil", url: 'https://x.test/?a=1&b=2', publishedTime: '2026-03-14T09:30:00Z' });
  assert.ok(!html.includes('<script>') && !html.includes('<b>'));
  assert.match(html, /class="pf-title">&lt;b&gt;Hi&lt;\/b&gt; &amp; &quot;you&quot;/);
  for (const part of ['pf-by', 'pf-site', 'pf-date', 'pf-url']) assert.ok(html.includes(part), part);
  assert.ok(!buildHeaderHtml({ title: 'x' }).includes('pf-by'));
});

test('content: buildContent runs the chosen source through the sanitiser, not the header', () => {
  const seen = [];
  const built = buildContent({ title: 'T', article: '<p>a</p>', page: '<p>p</p>' }, 'page', (h) => (seen.push(h), '[' + h + ']'));
  assert.deepEqual(seen, ['<p>p</p>']);
  assert.equal(built.source, 'page');
  assert.ok(built.html.endsWith('[<p>p</p>]'));
  assert.equal(buildContent({ title: 'T' }, 'article', (h) => h), null);
});

test('content: small helpers', () => {
  assert.equal(escapeHtml(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
  assert.equal(hostOf('https://www.example.com/a?b'), 'example.com');
  assert.equal(hostOf('not a url'), '');
});

// ---------------------------------------------------------------- sidebar helpers
test('sidebar: getPath / setPath create missing levels', () => {
  const o = {};
  setPath(o, 'elements.h2.fontSize', '16px');
  assert.deepEqual(o, { elements: { h2: { fontSize: '16px' } } });
  assert.equal(getPath(o, 'elements.h2.fontSize'), '16px');
  assert.equal(getPath(o, 'elements.h9.fontSize'), undefined);
  setPath(o, 'columns.count', 3);
  assert.equal(o.columns.count, 3);
});

test('content: header reads title, then [icon + address], then site name, then [author ... date]', () => {
  const html = buildHeaderHtml({
    title: 'T', subtitle: 'A subtitle', byline: 'Pat', siteName: 'The Site', url: 'https://x.test/p', publishedTime: '2026-10-13T04:34:57Z',
    favicon: 'https://x.test/favicon.ico',
  });
  const order = ['pf-title', 'pf-subtitle', 'pf-source', 'pf-favicon', 'pf-url', 'pf-site', 'pf-credit', 'pf-by', 'pf-date'].map((c) => html.indexOf('class="' + c + '"'));
  assert.ok(order.every((i) => i >= 0), 'every part present: ' + order);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in reading order');
  assert.match(html, /<img class="pf-favicon" src="https:\/\/x\.test\/favicon\.ico" alt="" referrerpolicy="no-referrer">/);
});

test('content: the site name is always shown, even when it repeats the author', () => {
  assert.ok(buildHeaderHtml({ title: 'T', byline: 'Aron Wall', siteName: 'Aron Wall' }).includes('class="pf-site">Aron Wall<'));
  assert.ok(buildHeaderHtml({ title: 'T', byline: 'Aron Wall', siteName: 'Meridian Review' }).includes('pf-site'));
  assert.ok(buildHeaderHtml({ title: 'T', siteName: 'Meridian Review' }).includes('pf-site'));
  assert.ok(!buildHeaderHtml({ title: 'T' }).includes('pf-site'));
});

test('content: only icons an <img> can safely show are used, and the address row is skipped when empty', () => {
  assert.equal(safeIconUrl('https://a.test/i.ico'), 'https://a.test/i.ico');
  assert.equal(safeIconUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  for (const bad of ['javascript:alert(1)', 'data:text/html,<script>', 'data:image/svg+xml', 'file:///c:/x.ico', '', null, undefined, 42]) {
    assert.equal(safeIconUrl(bad), '', String(bad));
  }
  const html = buildHeaderHtml({ title: 'T', favicon: 'javascript:alert(1)' });
  assert.ok(!html.includes('<img') && !html.includes('javascript:') && !html.includes('pf-source'));
});

test('content: the date shares the author\'s row, and a row exists only when it has something in it', () => {
  const full = buildHeaderHtml({ title: 'T', byline: 'Pat', siteName: 'The Site', url: 'https://x.test/p', publishedTime: '2026-10-13T04:34:57Z' });
  const credit = /<div class="pf-credit">.*?<\/span><\/div>/.exec(full)[0];
  assert.ok(credit.indexOf('pf-by') < credit.indexOf('pf-date'), credit);
  assert.ok(!full.split('class="pf-credit"')[0].includes('pf-date'), 'the date is not on the address row');
  const dateOnly = buildHeaderHtml({ title: 'T', publishedTime: '2026-10-13T04:34:57Z' });
  assert.ok(dateOnly.includes('pf-credit') && !dateOnly.includes('pf-by'), 'a date alone still gets its row');
  const none = buildHeaderHtml({ title: 'T', siteName: 'The Site' });
  assert.ok(!none.includes('pf-credit') && !none.includes('pf-source'), 'no empty rows');
});

test('content: dates format as calendar dates; a bare date is not shifted by the time zone', () => {
  const expected = new Date(2026, 9, 13).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  assert.equal(formatDate('2026-10-13'), expected);
  assert.equal(formatDate(' 2026-10-13 '), expected);
  assert.match(formatDate('2026-10-13T04:34:57.450Z'), /2026/);
  assert.equal(formatDate(''), '');
  assert.equal(formatDate('not a date'), '');
  assert.equal(formatDate(undefined), '');
});

test('content: the subtitle sits under the title, inside the part that carries the rule, and is escaped', () => {
  const html = buildHeaderHtml({ title: 'T', subtitle: 'a <b>sub</b> & more', url: 'https://x.test/' });
  assert.match(html, /<div class="pf-top"><h1 class="pf-title">T<\/h1><div class="pf-subtitle">a &lt;b&gt;sub&lt;\/b&gt; &amp; more<\/div><\/div><div class="pf-meta">/);
  assert.ok(!buildHeaderHtml({ title: 'T' }).includes('pf-subtitle'));
});
