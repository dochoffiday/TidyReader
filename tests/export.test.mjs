import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PREFS,
  describeTarget,
  downloadFilename,
  frontMatter,
  isoDay,
  normalizePrefs,
  parseTags,
  renderFileName,
  safeFileName,
  safeFolder,
} from '../lib/export.js';

const NOW = new Date(2026, 11, 4, 10, 0, 0); // 4 Dec 2026, local time
const JOB = {
  title: 'A Guide: How to Read (Again)?',
  siteName: 'School of the Unconformed',
  byline: 'Pat Example',
  publishedTime: '2026-10-13',
  url: 'https://example.test/p/guide',
  subtitle: 'how to raise a "reader"',
};
const prefs = (m = {}) => normalizePrefs({ markdown: m });

test('normalizePrefs: defaults, bad types, clamping', () => {
  assert.deepEqual(normalizePrefs(undefined), JSON.parse(JSON.stringify(DEFAULT_PREFS)));
  assert.deepEqual(normalizePrefs({ markdown: 'x', rsvp: 5 }), JSON.parse(JSON.stringify(DEFAULT_PREFS)));
  const p = normalizePrefs({ markdown: { target: 'floppy', fileName: '   ', properties: 'yes', folder: '  Notes  ' }, rsvp: { wpm: 99999, fontSize: 1, color: 'red', pauseOnPunctuation: false } });
  assert.equal(p.markdown.target, 'folder', 'an unknown target falls back to the default');
  assert.equal(p.markdown.fileName, '{title}', 'blank template falls back');
  assert.equal(p.markdown.properties, true);
  assert.equal(p.markdown.folder, 'Notes');
  assert.deepEqual(p.rsvp, { wpm: 1500, fontSize: 24, pauseOnPunctuation: false, color: DEFAULT_PREFS.rsvp.color });
  assert.equal(normalizePrefs({ markdown: { target: 'obsidian' } }).markdown.target, 'folder', 'a target from an older version is replaced');
  assert.deepEqual(Object.keys(normalizePrefs({}).markdown).sort(), ['fileName', 'folder', 'images', 'properties', 'tags', 'target', 'titleHeading']);
  assert.equal(normalizePrefs({ rsvp: { wpm: '' } }).rsvp.wpm, 300, 'an empty box keeps the default');
  assert.equal(normalizePrefs({ rsvp: { wpm: '450' } }).rsvp.wpm, 450);
  assert.equal(normalizePrefs({ rsvp: { color: '#ABCDEF' } }).rsvp.color, '#abcdef');
});

test('safeFileName: forbidden characters, reserved names, dots, length, fallback', () => {
  assert.equal(safeFileName('A Guide: How to Read (Again)?'), 'A Guide How to Read (Again)');
  assert.equal(safeFileName('a/b\\c|d*e"f<g>h'), 'a b c d e f g h');
  assert.equal(safeFileName('Note #1 [draft] ^x'), 'Note 1 draft x', 'Obsidian link characters go too');
  assert.equal(safeFileName('  ..hidden. . '), 'hidden');
  assert.equal(safeFileName('..'), 'Untitled');
  assert.equal(safeFileName('CON'), '_CON');
  assert.equal(safeFileName('nul'), '_nul');
  assert.equal(safeFileName(''), 'Untitled');
  assert.equal(safeFileName(null, 'x'), 'x');
  assert.equal(safeFileName('a\u0000b\nc'), 'a b c');
  assert.equal([...safeFileName('x'.repeat(500))].length, 120);
  assert.equal([...safeFileName('😀'.repeat(300))].length, 120, 'counted in characters, not UTF-16 halves');
});

test('safeFolder: relative only, no climbing, mixed separators', () => {
  assert.equal(safeFolder('TidyReader'), 'TidyReader');
  assert.equal(safeFolder('Notes/Web\\Clippings'), 'Notes/Web/Clippings');
  assert.equal(safeFolder('../../etc/passwd'), 'etc/passwd');
  assert.equal(safeFolder('/abs/olute/'), 'abs/olute');
  assert.equal(safeFolder('C:\\Users\\me'), 'C/Users/me', 'a drive letter cannot make it absolute');
  assert.equal(safeFolder('  '), '');
  assert.equal(safeFolder('./.hidden/x'), 'hidden/x');
  assert.equal(safeFolder(undefined), '');
});

test('isoDay: local calendar dates, bare dates are not shifted by the time zone', () => {
  assert.equal(isoDay('2026-10-13'), '2026-10-13');
  assert.equal(isoDay(new Date(2026, 0, 5)), '2026-01-05');
  assert.equal(isoDay('nonsense'), '');
  assert.equal(isoDay(''), '');
  assert.equal(isoDay(undefined), '');
});

test('renderFileName: placeholders, unknown ones, empty results', () => {
  assert.equal(renderFileName('{title}', JOB, NOW), 'A Guide How to Read (Again).md');
  assert.equal(renderFileName('{date} {site} - {title}', JOB, NOW), '2026-10-13 School of the Unconformed - A Guide How to Read (Again).md');
  assert.equal(renderFileName('{author}', { ...JOB, byline: '' }, NOW), 'A Guide How to Read (Again).md', 'an empty result falls back to the title');
  assert.equal(renderFileName('{nope}-{title}', JOB, NOW), '-A Guide How to Read (Again).md', 'an unknown placeholder is just removed');
  assert.equal(renderFileName('{date}', { title: 'T' }, NOW), '2026-12-04.md', 'no published date: today');
  assert.equal(renderFileName('', JOB, NOW), 'A Guide How to Read (Again).md');
  assert.equal(renderFileName('{title}', {}, NOW), 'Untitled.md');
});

test('downloadFilename: Downloads itself, a sub-folder of it, or just the name when Firefox will ask', () => {
  assert.equal(downloadFilename(prefs(), JOB, NOW), 'TidyReader/A Guide How to Read (Again).md', 'the default is a sub-folder');
  assert.equal(downloadFilename(prefs({ target: 'downloads' }), JOB, NOW), 'A Guide How to Read (Again).md', 'the folder box is ignored for Downloads itself');
  assert.equal(downloadFilename(prefs({ target: 'folder', folder: '' }), JOB, NOW), 'A Guide How to Read (Again).md');
  assert.equal(downloadFilename(prefs({ target: 'folder', folder: 'Notes\\Web' }), JOB, NOW), 'Notes/Web/A Guide How to Read (Again).md');
  assert.equal(downloadFilename(prefs({ target: 'folder', folder: '../..' }), JOB, NOW), 'A Guide How to Read (Again).md', 'cannot climb out of Downloads');
  assert.equal(downloadFilename(prefs({ target: 'ask' }), JOB, NOW), 'A Guide How to Read (Again).md');
});

test('parseTags: separators, #, characters Obsidian does not allow', () => {
  assert.deepEqual(parseTags('clippings'), ['clippings']);
  assert.deepEqual(parseTags('Clippings, web/reading #todo  a b'), ['Clippings', 'web/reading', 'todo', 'a', 'b']);
  assert.deepEqual(parseTags('x!y, ##z, , -'), ['x-y', 'z']);
  assert.deepEqual(parseTags(''), []);
  assert.deepEqual(parseTags('日本語, café'), ['日本語', 'café']);
});

test('frontMatter: properties in a fixed order, strings quoted and escaped, tags as a list', () => {
  const fm = frontMatter(JOB, prefs().markdown, NOW);
  assert.equal(
    fm,
    [
      '---',
      'title: "A Guide: How to Read (Again)?"',
      'source: "https://example.test/p/guide"',
      'author: "Pat Example"',
      'site: "School of the Unconformed"',
      'description: "how to raise a \\"reader\\""',
      'published: 2026-10-13',
      'created: 2026-12-04',
      'tags:',
      '  - clippings',
      '---',
    ].join('\n'),
  );
  const bare = frontMatter({ title: 'T\nU' }, prefs({ tags: '' }).markdown, NOW);
  assert.equal(bare, ['---', 'title: "T U"', 'created: 2026-12-04', '---'].join('\n'));
});

test('describeTarget: says in words where the note will go', () => {
  assert.equal(describeTarget(prefs(), JOB, NOW), 'Saved to: Downloads / TidyReader / A Guide How to Read (Again).md');
  assert.equal(describeTarget(prefs({ target: 'downloads' }), JOB, NOW), 'Saved to: Downloads / A Guide How to Read (Again).md');
  assert.equal(describeTarget(prefs({ target: 'folder', folder: 'Notes/Archive' }), JOB, NOW), 'Saved to: Downloads / Notes / Archive / A Guide How to Read (Again).md');
  assert.match(describeTarget(prefs({ target: 'ask' }), JOB, NOW), /^Firefox will ask where to save “A Guide/);
});
