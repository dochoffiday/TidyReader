import test from 'node:test';
import assert from 'node:assert/strict';
import { displayUrl, labelFor } from '../lib/links.js';
import { DEFAULT_SETTINGS, normalizeSettings, settingsEqual } from '../lib/settings.js';
import { buildCss } from '../lib/css.js';

const css = (overrides) => buildCss(overrides).contentCss;

// ------------------------------------------------------------------ the printed address

test('displayUrl: tracking parameters are dropped, everything else is left exactly as it was', () => {
  assert.equal(displayUrl('https://example.com/a/b?utm_source=x&utm_medium=y&id=7&fbclid=abc#top'), 'https://example.com/a/b?id=7#top');
  assert.equal(displayUrl('https://example.com/a?gclid=1&q=a%20b+c'), 'https://example.com/a?q=a%20b+c', 'the other parameters are not re-encoded');
  assert.equal(displayUrl('https://example.com/a?utm_source=x'), 'https://example.com/a', 'no empty "?" left behind');
  assert.equal(displayUrl('https://example.com/a?UTM_Campaign=x&mc_cid=1&mc_eid=2&_hsenc=3&igshid=4'), 'https://example.com/a');
});

test('displayUrl: a lone trailing slash on a bare site goes, a path keeps its own', () => {
  assert.equal(displayUrl('https://example.com/'), 'https://example.com');
  assert.equal(displayUrl('https://example.com/docs/'), 'https://example.com/docs/');
  assert.equal(displayUrl('https://example.com/?utm_source=x'), 'https://example.com');
  assert.equal(displayUrl('https://example.com/?page=2'), 'https://example.com/?page=2');
  assert.equal(displayUrl('http://example.com:8080/x'), 'http://example.com:8080/x');
});

test('displayUrl: things that are not http(s) addresses come back untouched', () => {
  assert.equal(displayUrl('mailto:a@b.test?utm_source=1'), 'mailto:a@b.test?utm_source=1');
  assert.equal(displayUrl('not a url'), 'not a url');
});

test('displayUrl: a parameter that only starts like a tracker is kept', () => {
  assert.equal(displayUrl('https://example.com/a?utmost=1&refs=2&gclid2=3'), 'https://example.com/a?utmost=1&refs=2&gclid2=3');
});

// ------------------------------------------------------------------ what each address is called

test('labelFor: the first text that says something wins over "here" and "read more"', () => {
  assert.equal(labelFor(['here', 'The 2024 report'], 'https://x.test/r'), 'The 2024 report');
  assert.equal(labelFor(['Read more…', 'click here', 'Annual figures'], 'https://x.test/r'), 'Annual figures');
  assert.equal(labelFor(['here', 'Read more'], 'https://x.test/r'), 'here', 'all vague: the first one');
});

test('labelFor: whitespace is squashed and a long text is shortened', () => {
  assert.equal(labelFor(['  A   spaced\n text '], 'https://x.test/r'), 'A spaced text');
  const long = labelFor(['word '.repeat(60)], 'https://x.test/r');
  assert.ok(long.length <= 100 && long.endsWith('…'), long);
});

test('labelFor: a link whose text is the address needs no label (the address says it)', () => {
  assert.equal(labelFor(['https://example.com/page'], 'https://example.com/page'), '');
  assert.equal(labelFor(['www.example.com/page/'], 'https://example.com/page'), '');
  assert.equal(labelFor(['example.com'], 'https://example.com'), '');
  assert.equal(labelFor(['example.com/long/pa…'], 'https://example.com/long/path/here'), '', 'the site shortened its own address');
  assert.equal(labelFor(['example.com/other…'], 'https://example.com/long/path/here'), 'example.com/other…');
});

// ------------------------------------------------------------------ the setting

test('links: off by default, numbers on, and anything odd falls back to those', () => {
  assert.deepEqual(DEFAULT_SETTINGS.links, { index: false, numbers: true });
  assert.deepEqual(normalizeSettings({ links: { index: 'yes', numbers: 0 } }).links, { index: false, numbers: true });
  assert.deepEqual(normalizeSettings({ links: { index: true, numbers: false } }).links, { index: true, numbers: false });
  assert.deepEqual(normalizeSettings({ links: null }).links, { index: false, numbers: true });
  assert.ok(settingsEqual({}, { links: { index: false } }), 'a preset saved before this existed still equals the default');
  assert.ok(!settingsEqual({}, { links: { index: true } }));
});

// ------------------------------------------------------------------ the styles

test('css: nothing about the link list is emitted while it is off', () => {
  const out = css({});
  assert.ok(!/pf-links|data-pf-ref/.test(out));
});

test('css: on, the links get a bracketed number (not a superscript) and the list is styled outside #pf-content', () => {
  const out = css({ links: { index: true } });
  assert.match(out, /a\[data-pf-ref\]\)::after\{content:"\[" attr\(data-pf-ref\) "\]"/);
  assert.ok(!/a\[data-pf-ref\]\)::after\{[^}]*vertical-align:super/.test(out));
  assert.match(out, /:where\(#pf-links\)\{[^}]*border-top/);
  assert.match(out, /:where\(#pf-links\) :where\(\.pf-ref-url\)\{/);
  assert.ok(!/#pf-content[^{]*pf-links/.test(out), 'the list is not scoped under the article');
  assert.ok(!/\.pf-ref-n\)\{display:none/.test(out), 'numbers are shown in the list');
});

test('css: "list only, no numbers in the text" drops the marker and the numbers in the list', () => {
  const out = css({ links: { index: true, numbers: false } });
  assert.ok(!/data-pf-ref\) "\]"/.test(out), 'no marker in the text');
  assert.match(out, /\.pf-ref-n\)\{display:none\}/);
  assert.match(out, /:where\(#pf-links\) :where\(li\)\{[^}]*padding-left:0/);
});

test('css: a listed link does not also print its address in the text', () => {
  assert.match(css({ text: { showUrls: true } }), /a\[href\^="http"\]\)::after\{content:" \("/);
  const both = css({ text: { showUrls: true }, links: { index: true } });
  assert.match(both, /a\[href\^="http"\]:not\(\[data-pf-ref\]\)\)::after\{content:" \("/);
});

test('css: the user\'s own CSS still comes after the list rules', () => {
  const out = css({ links: { index: true }, customCss: '#pf-links { font-size: 10px }' });
  assert.ok(out.indexOf('#pf-links { font-size: 10px }') > out.indexOf(':where(#pf-links){'));
});
