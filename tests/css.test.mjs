import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_PRESETS,
  DEFAULT_SETTINGS,
  builtinPreset,
  cleanDeclarations,
  cleanValue,
  normalizeSettings,
  settingsEqual,
} from '../lib/settings.js';
import { HEADER_SPACING, buildCss, sheetWidth, splitPageRules } from '../lib/css.js';

const css = (overrides) => buildCss(overrides).contentCss;

test('defaults produce a single-column page with no multicol properties', () => {
  const out = buildCss({});
  assert.ok(!/column-count/.test(out.contentCss));
  assert.equal(out.pageCss, '@page{margin:0.5in 0.75in 0.5in 0.75in}');
  assert.match(out.contentCss, /padding:0\.5in 0.75in 0\.5in 0\.75in/);
  assert.match(out.contentCss, /:where\(#pf-page\)\{--pf-font:/);
});

test('columns: count, gap, rule and header span are emitted together', () => {
  const out = css({ columns: { count: 3, gap: '1em', ruleWidth: '2px', ruleStyle: 'dashed', ruleColor: '#123456' } });
  assert.match(out, /column-count:3/);
  assert.match(out, /column-gap:1em/);
  assert.match(out, /column-rule:2px dashed #123456/);
  assert.match(out, /\.pf-header\)\{[^}]*column-span:all/);
});

test('columns: header span can be turned off, and is never emitted for one column', () => {
  assert.ok(!/column-span:all\}/.test(css({ columns: { count: 2, headerSpan: false } }).split('[data-pf-span]')[0]));
  assert.ok(!/\.pf-header\)\{[^}]*column-span/.test(css({ columns: { count: 1 } })));
});

test('columns: count is clamped to 1..8', () => {
  assert.equal(normalizeSettings({ columns: { count: 99 } }).columns.count, 8);
  assert.equal(normalizeSettings({ columns: { count: -4 } }).columns.count, 1);
  assert.equal(normalizeSettings({ columns: { count: 'x' } }).columns.count, 1);
});

test('per-element rules: only the properties that are set are emitted (the rest fall back)', () => {
  const out = css({ elements: { h2: { fontFamily: 'Arial', fontSize: '16px' } } });
  assert.match(out, /:where\(#pf-content h2\)\{font-family:Arial;font-size:16px\}/);
  assert.ok(!/h2\)\{[^}]*font-weight/.test(out));
});

test('per-element rules: rows with nothing set emit nothing', () => {
  const out = css({ elements: { h3: {}, p: { fontSize: '' } } });
  assert.ok(!/#pf-content h3\)\{font-family/.test(out));
  assert.ok(!/#pf-content p\)\{font-size/.test(out));
});

test('per-element rules: extra declarations are validated one by one', () => {
  const out = css({ elements: { h2: { extra: 'text-transform: uppercase; background: url(http://evil/x.png); margin: 0 } body{display:none' } } });
  assert.match(out, /text-transform: uppercase/);
  assert.ok(!/evil/.test(out));
  assert.ok(!/body\{display:none/.test(out));
});

test('element rules never carry specificity, so plain custom selectors win', () => {
  const out = css({ elements: { h2: { fontSize: '16px' } }, customCss: 'h2 { font-size: 40px }' });
  assert.ok(out.indexOf('font-size:16px') < out.indexOf('h2 { font-size: 40px }'));
  // every generated selector is wrapped in :where()
  const generated = out.split('/* custom CSS */')[0];
  for (const line of generated.split('\n')) {
    const selector = line.split('{')[0];
    if (!selector || selector.startsWith('@media')) continue;
    assert.match(selector, /^:where\(/, `not :where-wrapped: ${selector}`);
  }
});

test('title and meta rows come after tag rows so they beat h1', () => {
  const out = css({ elements: { h1: { fontSize: '20px' }, title: { fontSize: '30px' } } });
  assert.ok(out.indexOf('#pf-content h1)') < out.indexOf('#pf-content .pf-title){font-size:30px'));
});

test('pre code follows pre, not inline code', () => {
  const out = css({ elements: { code: { fontSize: '11px' }, pre: { fontSize: '14px' } } });
  assert.ok(out.indexOf('#pf-content code){font-size:11px') < out.indexOf('#pf-content pre code){font:inherit'));
});

test('header parts are hidden through CSS', () => {
  const out = css({ header: { byline: false, url: false } });
  const rule = out.split('\n').find((l) => l.endsWith('{display:none}') && l.includes('.pf-by'));
  assert.ok(rule, 'hide rule exists');
  assert.ok(rule.includes('.pf-by') && rule.includes('.pf-url'));
  assert.ok(!rule.includes('.pf-site') && !rule.includes('.pf-title'));
});

test('header: a row is hidden when none of its parts is shown (icon + address; author + date)', () => {
  const rule = (header, row) => css({ header }).split('\n').find((l) => l.endsWith('{display:none}') && l.includes(row));
  assert.ok(rule({ favicon: false, url: false }, '.pf-source'), 'icon and address off');
  assert.ok(!rule({ favicon: false }, '.pf-source'), 'the address is still shown');
  assert.ok(!rule({ url: false }, '.pf-source'), 'the icon is still shown');
  assert.ok(rule({ byline: false, date: false }, '.pf-credit'), 'author and date off');
  assert.ok(!rule({ byline: false }, '.pf-credit'), 'the date is still shown');
  assert.ok(!rule({ date: false }, '.pf-credit'), 'the author is still shown');
  assert.ok(!rule({}, '.pf-source') && !rule({}, '.pf-credit'), 'nothing hidden by default');
});

test('page: paper size, orientation and margin go into @page', () => {
  const out = buildCss({ page: { paper: 'a4', orientation: 'landscape', margin: '12mm' } });
  assert.equal(out.pageCss, '@page{size:a4 landscape;margin:12mm}');
  assert.equal(sheetWidth({ paper: 'a4', orientation: 'landscape' }), '297mm');
  assert.equal(sheetWidth({ paper: 'auto', orientation: 'portrait' }), '8.5in');
});

test('@page rules in custom CSS are hoisted out of the shadow stylesheet', () => {
  const out = buildCss({ customCss: 'p{color:red}\n@page :first { margin-top: 2in }\n/* @page { nope } */\nh1{color:blue}' });
  assert.match(out.pageCss, /@page :first \{ margin-top: 2in \}/);
  assert.ok(!/@page :first/.test(out.contentCss));
  assert.match(out.contentCss, /p\{color:red\}/);
  assert.match(out.contentCss, /h1\{color:blue\}/);
  assert.match(out.contentCss, /\/\* @page \{ nope \} \*\//);
});

test('splitPageRules ignores @page inside strings and at-rule blocks', () => {
  const { pages, rest } = splitPageRules('a::before{content:"@page {x}"} @media print { @page { margin: 0 } }');
  assert.deepEqual(pages, []);
  assert.match(rest, /@media print/);
});

test('images, links and text options', () => {
  assert.match(css({ images: { show: false } }), /picture\)\{display:none/);
  assert.match(css({ images: { grayscale: true } }), /filter:grayscale\(1\)/);
  assert.match(css({ images: { maxHeight: '3in' } }), /max-height:3in/);
  assert.match(css({ text: { showUrls: true } }), /attr\(href\)/);
  assert.match(css({ text: { linkStyle: 'plain' } }), /a\)\{color:inherit;text-decoration:none/);
  assert.match(css({ text: { align: 'justify', hyphens: true } }), /text-align:justify;hyphens:auto/);
});

test('blank font values fall back to the defaults', () => {
  const out = css({ text: { fontSize: '', fontFamily: '', lineHeight: '' } });
  assert.match(out, /--pf-size:16px/);
  assert.match(out, /--pf-line:1\.55/);
});

test('cleanValue rejects anything that could escape a declaration', () => {
  for (const bad of ['red; background:blue', 'a}b', 'url(http://x)', '@import "x"', '<script>', 'x\\y', 'expression(1)']) {
    assert.equal(cleanValue(bad), '', bad);
  }
  assert.equal(cleanValue('"Segoe UI", Arial'), '"Segoe UI", Arial');
  assert.equal(cleanValue('1.5em !important'), '1.5em !important');
});

test('cleanDeclarations keeps good declarations and drops the rest', () => {
  assert.equal(cleanDeclarations('margin: 0; ; nonsense; color: red'), 'margin: 0; color: red');
  assert.equal(cleanDeclarations('--my-var: 3px'), '--my-var: 3px');
});

test('normalizeSettings repairs junk and unknown keys', () => {
  const s = normalizeSettings({ columns: { count: '2', fill: 'weird' }, elements: { bogus: { color: 'red' }, h2: { color: 'red', nope: 1 } }, page: { paper: 'tabloid' } });
  assert.equal(s.columns.count, 2);
  assert.equal(s.columns.fill, 'balance');
  assert.equal(s.page.paper, 'auto');
  assert.deepEqual(Object.keys(s.elements), ['h2']);
  assert.deepEqual(s.elements.h2, { color: 'red' });
  assert.deepEqual(normalizeSettings(null), normalizeSettings({}));
  assert.deepEqual(normalizeSettings({}), JSON.parse(JSON.stringify({ ...DEFAULT_SETTINGS })));
});

test('settingsEqual ignores key order and fills defaults', () => {
  assert.ok(settingsEqual({ columns: { count: 2, gap: '2em' } }, { columns: { gap: '2em', count: 2 } }));
  assert.ok(!settingsEqual({ columns: { count: 2 } }, { columns: { count: 3 } }));
});

test('every built-in preset normalises and builds CSS', () => {
  assert.ok(BUILTIN_PRESETS.length >= 4);
  for (const preset of BUILTIN_PRESETS) {
    const p = builtinPreset(preset.id);
    assert.ok(p.settings.v === 1);
    const out = buildCss(p.settings);
    assert.ok(out.contentCss.length > 500, preset.name);
  }
  const two = builtinPreset('builtin:two-column').settings;
  assert.equal(two.columns.count, 2);
  assert.equal(two.elements.h2.fontSize, '16px');
});

test('default page margin is 0.5in top/bottom and 0.75in left/right, and the Two columns preset uses it too', () => {
  assert.equal(DEFAULT_SETTINGS.page.margin, '0.5in 0.75in 0.5in 0.75in');
  assert.equal(builtinPreset('builtin:two-column').settings.page.margin, DEFAULT_SETTINGS.page.margin);
  // a cleared field falls back to the default rather than to no margin
  assert.match(css({ page: { margin: '' } }), /padding:0\.5in 0\.75in 0\.5in 0\.75in/);
});

test('the first block gets no top margin; it sits after the element defaults and before explicit overrides', () => {
  const out = css({ elements: { h1: { extra: 'margin-top: 30px' } } });
  const first = out.indexOf('> :first-child');
  assert.ok(first > 0, 'first-block rule exists');
  assert.match(out, /\.pf-header \+ \*\)?[^{]*\{margin-top:0\}/);
  assert.ok(first > out.indexOf('margin:1.1em 0 .4em'), 'after the heading defaults');
  assert.ok(first < out.indexOf('margin-top: 30px'), 'before the per-element rows');
  assert.ok(/:where\(/.test(out.slice(first - 40, first)), 'zero specificity');
});

test('header: every part is on by default (date included) and the favicon has its own switch', () => {
  assert.deepEqual(DEFAULT_SETTINGS.header, { title: true, subtitle: true, favicon: true, url: true, date: true, site: true, byline: true });
  const out = css({ header: { favicon: false, date: false } });
  const rule = out.split('\n').find((l) => l.endsWith('{display:none}') && l.includes('.pf-favicon'));
  assert.ok(rule && rule.includes('.pf-date') && !rule.includes('.pf-url'), rule);
  assert.ok(!/\.pf-favicon[^{]*\{[^}]*display:none/.test(css({})), 'nothing hidden by default');
});

test('header: the rule sits under the title, and the favicon size comes after the generic img rule', () => {
  const out = css({});
  assert.ok(out.includes('.pf-top){padding-bottom:' + HEADER_SPACING.aboveRule + ';border-bottom:1px solid'), 'the rule belongs to .pf-top');
  assert.ok(out.includes('.pf-title){margin:0}'));
  assert.ok(!/\.pf-header\)\{[^}]*border-bottom/.test(out), 'the header itself has no border any more');
  assert.match(out, /\.pf-credit\)\{display:flex;[^}]*justify-content:space-between/);
  assert.match(out, /\.pf-date\)\{[^}]*margin-left:auto/);
  assert.ok(out.indexOf('.pf-favicon)') > out.indexOf('max-width:100%;height:auto'), 'favicon rule wins by order');
  assert.match(css({ images: { show: false } }), /img:not\(\.pf-favicon\), #pf-content picture\)\{display:none\}/);
});

test('presets that drop the address also drop the favicon', () => {
  for (const id of ['builtin:large-print', 'builtin:compact']) {
    const h = normalizeSettings(builtinPreset(id).settings).header;
    assert.equal(h.url, false, id);
    assert.equal(h.favicon, false, id);
  }
});

test('header spacing: the editable constants are what ends up in the stylesheet', () => {
  const out = css({});
  assert.ok(out.includes('.pf-header){margin:0 0 ' + HEADER_SPACING.toArticle), 'toArticle is used');
  const meta = out.split('\n').find((l) => l.includes('.pf-meta)'));
  assert.ok(meta.includes(`gap:${HEADER_SPACING.betweenRows}`), meta);
  assert.ok(meta.includes(`margin-top:${HEADER_SPACING.ruleToAddress}`), meta);
  assert.ok(meta.includes('flex-direction:column'), meta);
  for (const [name, value] of Object.entries(HEADER_SPACING)) {
    assert.match(value, /^(0|\.?\d+(\.\d+)?(em|rem|px|pt|in|mm|cm|ch|%))$/, `${name} is a CSS length: ${value}`);
  }
});

test('header: the title block rules come after the generic heading rule, so the spacing constants really apply', () => {
  const out = css({});
  const heading = out.indexOf('margin:1.1em 0 .4em');
  for (const sel of ['.pf-title){margin:0}', '.pf-top){padding-bottom', '.pf-meta){display:flex']) {
    assert.ok(out.indexOf(sel) > heading, sel);
  }
  assert.ok(out.includes('.pf-subtitle){margin:' + HEADER_SPACING.titleToSubtitle + ' 0 0'));
});

test('header: hiding the subtitle hides it, and hiding title and subtitle together also hides the rule', () => {
  const hiddenRule = (o) => css(o).split('\n').find((l) => l.endsWith('{display:none}') && l.includes('.pf-subtitle'));
  assert.ok(hiddenRule({ header: { subtitle: false } }));
  assert.ok(!hiddenRule({ header: { subtitle: false } }).includes('.pf-top'));
  assert.ok(hiddenRule({ header: { subtitle: false, title: false } }).includes('.pf-top'));
  assert.ok(!/\.pf-subtitle[^{]*\{display:none/.test(css({})), 'shown by default');
});
