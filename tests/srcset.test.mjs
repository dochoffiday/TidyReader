import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// content/extract.js is a plain script that runs inside web pages. Run it in an empty context just to get at
// its pure srcset helpers (nothing in it touches the page until __tidyreaderExtract() is called).
const context = {};
context.globalThis = context;
vm.runInNewContext(fs.readFileSync(new URL('../content/extract.js', import.meta.url), 'utf8'), context);
const { pickFromSrcset } = context.__tidyreaderSrcset;
// Objects made inside the vm context have another Object.prototype, which strict deepEqual rejects: copy them out.
const parseSrcset = (value) => JSON.parse(JSON.stringify(context.__tidyreaderSrcset.parseSrcset(value)));

const SFGATE =
  'https://s.hdnux.com/p/ratio3x2_80.jpg 80w, https://s.hdnux.com/p/ratio3x2_480.jpg 480w, https://s.hdnux.com/p/ratio3x2_960.jpg 960w, ' +
  'https://s.hdnux.com/p/ratio3x2_1080.jpg 1080w, https://s.hdnux.com/p/ratio3x2_1440.jpg 1440w, https://s.hdnux.com/p/ratio3x2_1920.jpg 1920w';

test('parseSrcset: widths, densities, bare URLs', () => {
  assert.deepEqual(parseSrcset('a.jpg 480w, b.jpg 960w'), [
    { url: 'a.jpg', width: 480, density: 0 },
    { url: 'b.jpg', width: 960, density: 0 },
  ]);
  assert.deepEqual(parseSrcset('a.jpg, b.jpg 2x,c.jpg 1.5x'), [
    { url: 'a.jpg', width: 0, density: 1 },
    { url: 'b.jpg', width: 0, density: 2 },
    { url: 'c.jpg', width: 0, density: 1.5 },
  ]);
  assert.deepEqual(parseSrcset('only.jpg'), [{ url: 'only.jpg', width: 0, density: 1 }]);
  assert.deepEqual(parseSrcset('  \n a.jpg\n 100w ,\n b.jpg 200w  '), [
    { url: 'a.jpg', width: 100, density: 0 },
    { url: 'b.jpg', width: 200, density: 0 },
  ]);
  assert.deepEqual(parseSrcset(''), []);
  assert.deepEqual(parseSrcset(null), []);
  assert.deepEqual(parseSrcset(' , , '), []);
});

test('parseSrcset: commas inside a URL do not split it (Cloudinary, Akamai)', () => {
  const urls = parseSrcset('https://c.test/upload/w_840,h_560,c_fill,f_auto/a.jpg 840w, https://c.test/upload/w_200,h_60,c_fit/a.jpg 200w').map((c) => c.url);
  assert.deepEqual(urls, ['https://c.test/upload/w_840,h_560,c_fill,f_auto/a.jpg', 'https://c.test/upload/w_200,h_60,c_fit/a.jpg']);
});

test('pickFromSrcset: the smallest candidate wide enough to print, else the largest', () => {
  assert.equal(pickFromSrcset(SFGATE), 'https://s.hdnux.com/p/ratio3x2_1440.jpg');
  assert.equal(pickFromSrcset('a.jpg 160w, b.jpg 80w'), 'a.jpg', 'order in the attribute does not matter');
  assert.equal(pickFromSrcset('a.jpg 800w, b.jpg 1200w, c.jpg 1600w'), 'b.jpg');
  assert.equal(pickFromSrcset('a.jpg, b.jpg 2x, c.jpg 3x'), 'b.jpg', 'densities: the largest up to 2x');
  assert.equal(pickFromSrcset('a.jpg 3x, b.jpg 4x'), 'a.jpg', 'all too dense: the smallest');
  assert.equal(pickFromSrcset('only.jpg'), 'only.jpg');
  assert.equal(pickFromSrcset(''), '');
  assert.equal(pickFromSrcset(undefined), '');
});
