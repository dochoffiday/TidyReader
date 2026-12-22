import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayer, delayMs, formatDuration, orpIndex, sentenceIndex, splitWord, tokenize, totalMs } from '../lib/rsvp.js';

const words = (tokens) => tokens.map((t) => t.text);

test('tokenize: splits on whitespace, drops lone punctuation, keeps attached punctuation', () => {
  const t = tokenize(['Hello,  world — this is “fine”.\n\nNext  ... one']);
  assert.deepEqual(words(t), ['Hello,', 'world', 'this', 'is', '“fine”.', 'Next', 'one']);
  assert.deepEqual(tokenize(['', '   ', '— — —']), []);
});

test('tokenize: an em dash splits the words on either side of it, and the first one gets the clause pause', () => {
  const t = tokenize(['a lot—except when']);
  assert.deepEqual(words(t), ['a', 'lot—', 'except', 'when']);
  assert.equal(t[1].pause, 1.5);
  assert.deepEqual(words(tokenize(['one—two—three'])), ['one—', 'two—', 'three']);
  assert.deepEqual(words(tokenize(['she said—“no”—and left'])), ['she', 'said—', '“no”—', 'and', 'left']);
  assert.deepEqual(words(tokenize(['“I was going to—” he began'])), ['“I', 'was', 'going', 'to—”', 'he', 'began']);
  assert.deepEqual(words(tokenize(['lot —except this'])), ['lot', '—except', 'this']);
  assert.deepEqual(words(tokenize(['typed--like this, run with --help'])), ['typed--', 'like', 'this,', 'run', 'with', '--help']);
});

test('tokenize: en dashes and hyphens stay inside their word', () => {
  assert.deepEqual(words(tokenize(['the 1990–1995 well-known run'])), ['the', '1990–1995', 'well-known', 'run']);
});

test('tokenize: pauses after commas, sentences and the end of each block; sentence starts', () => {
  const t = tokenize(['One, two. Three? Four', 'Five (six).']);
  assert.deepEqual(
    t.map((x) => [x.text, x.pause, x.sentenceStart]),
    [
      ['One,', 1.5, true],
      ['two.', 2.2, false],
      ['Three?', 2.2, true],
      ['Four', 2.8, true], // follows a sentence end, so it starts one; last of the block, so it gets the paragraph pause
      ['Five', 1, true],
      ['(six).', 2.8, false],
    ],
  );
});

test('tokenize: a block always starts a new sentence, abbreviations and quotes after the full stop are handled', () => {
  const t = tokenize(['He said “stop.” Then left', 'A heading']);
  assert.equal(t[2].pause, 2.2, 'a closing quote after the full stop still ends the sentence');
  assert.equal(t[3].sentenceStart, true);
  assert.equal(t[5].sentenceStart, true, 'the next block starts a sentence even if the last one had no full stop');
});

test('orpIndex: the pivot letter, skipping quotes and brackets, never out of range', () => {
  assert.equal(orpIndex('a'), 0);
  assert.equal(orpIndex('an'), 1);
  assert.equal(orpIndex('reader'), 2);
  assert.equal(orpIndex('reading'), 2);
  assert.equal(orpIndex('literature'), 3);
  assert.equal(orpIndex('internationalization'), 4);
  assert.equal(orpIndex('“Hello,”'), 2, 'the leading quote is skipped: H-e-[l]');
  assert.equal(orpIndex('(a)'), 1);
  assert.equal(orpIndex('...'), 0);
  assert.equal(orpIndex(''), 0);
  assert.equal(orpIndex('日本語です'), 1, 'counted in characters, not UTF-16 units');
});

test('splitWord: the three parts rebuild the word', () => {
  for (const w of ['a', 'reading', '“Hello,”', 'internationalization', '😀smile']) {
    const { left, pivot, right } = splitWord(w);
    assert.equal(left + pivot + right, w);
    assert.equal([...pivot].length <= 1, true);
  }
  assert.deepEqual(splitWord('reading'), { left: 're', pivot: 'a', right: 'ding' });
  assert.deepEqual(splitWord(''), { left: '', pivot: '', right: '' });
});

test('delayMs: base rate, long words take longer, punctuation pauses can be switched off', () => {
  const plain = { text: 'word', pause: 1, sentenceStart: false };
  assert.equal(delayMs(plain, 300), 200);
  assert.equal(delayMs(plain, 600), 100);
  assert.ok(delayMs({ ...plain, text: 'extraordinarily' }, 300) > 200 * 1.3);
  assert.ok(delayMs({ ...plain, text: 'x'.repeat(60) }, 300) <= 200 * 1.5 + 1e-9, 'capped');
  const stop = { text: 'end.', pause: 2.2, sentenceStart: false };
  assert.ok(Math.abs(delayMs(stop, 300) - 440) < 1e-6);
  assert.equal(delayMs(stop, 300, { punctuation: false }), 200);
  assert.equal(delayMs(plain, 0), 60000, 'a zero speed does not divide by zero');
});

test('formatDuration and totalMs', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(75000), '1:15');
  assert.equal(formatDuration(3725000), '1:02:05');
  assert.equal(formatDuration(-5), '0:00');
  const t = tokenize(['one two three four']);
  assert.equal(totalMs(t, 0, 300, { punctuation: false }), 800);
  assert.equal(totalMs(t, 2, 300, { punctuation: false }), 400);
  assert.equal(totalMs(t, 4, 300), 0);
});

test('sentenceIndex: back goes to the start of this sentence, then the previous one; forward to the next', () => {
  const t = tokenize(['A b c. D e f. G h i.']);
  // indexes: A0 b1 c2. D3 e4 f5. G6 h7 i8.
  assert.equal(sentenceIndex(t, 4, -1), 3);
  assert.equal(sentenceIndex(t, 3, -1), 0);
  assert.equal(sentenceIndex(t, 0, -1), 0);
  assert.equal(sentenceIndex(t, 7, -1), 6);
  assert.equal(sentenceIndex(t, 1, 1), 3);
  assert.equal(sentenceIndex(t, 3, 1), 6);
  assert.equal(sentenceIndex(t, 7, 1), 8, 'no later sentence: the last word');
});

/** A clock we control. */
function fakeClock() {
  let now = 0;
  const pending = [];
  return {
    setTimer(fn, ms) {
      const id = { fn, at: now + ms };
      pending.push(id);
      return id;
    },
    clearTimer(id) {
      const i = pending.indexOf(id);
      if (i >= 0) pending.splice(i, 1);
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        pending.sort((a, b) => a.at - b.at);
        const next = pending[0];
        if (!next || next.at > end) break;
        pending.shift();
        now = next.at;
        next.fn();
      }
      now = end;
    },
    get pending() {
      return pending.length;
    },
  };
}

function setup(text = 'one two three four', opts = {}) {
  const clock = fakeClock();
  const shown = [];
  const states = [];
  const player = createPlayer({
    tokens: tokenize([text]),
    wpm: 300,
    punctuation: false,
    onWord: (i, t) => shown.push(`${i}:${t.text}`),
    onState: (s) => states.push(s),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    ...opts,
  });
  return { clock, shown, states, player };
}

test('player: shows the first word paused, plays one word per beat, and stops at the end', () => {
  const { clock, shown, states, player } = setup();
  assert.deepEqual(shown, ['0:one']);
  assert.equal(player.playing, false);
  player.play();
  assert.equal(player.playing, true);
  clock.advance(199);
  assert.deepEqual(shown, ['0:one']);
  clock.advance(1);
  assert.deepEqual(shown, ['0:one', '1:two']);
  clock.advance(1000);
  assert.deepEqual(shown, ['0:one', '1:two', '2:three', '3:four']);
  assert.equal(player.playing, false);
  assert.deepEqual(states.at(-1), { playing: false, done: true });
  assert.equal(clock.pending, 0, 'no timer left running');
});

test('player: pause and resume keep the position; play at the end starts over', () => {
  const { clock, shown, player } = setup();
  player.play();
  clock.advance(450);
  player.pause();
  assert.equal(player.index, 2);
  clock.advance(5000);
  assert.equal(player.index, 2, 'paused means paused');
  player.toggle();
  clock.advance(200);
  assert.equal(player.index, 3);
  clock.advance(500);
  assert.equal(player.playing, false);
  player.play();
  assert.equal(player.index, 0);
  assert.equal(shown.at(-1), '0:one');
  assert.equal(player.playing, true);
});

test('player: seek, step and sentence jumps clamp, and a seek while playing gives the new word its full time', () => {
  const { clock, shown, player } = setup('A b c. D e f. G h i.');
  player.step(-5);
  assert.equal(player.index, 0);
  player.step(100);
  assert.equal(player.index, 8);
  player.seek(4);
  player.sentence(-1);
  assert.equal(player.index, 3);
  player.sentence(1);
  assert.equal(player.index, 6);
  player.play();
  clock.advance(150);
  player.seek(1);
  clock.advance(150);
  assert.equal(player.index, 1, 'the timer was restarted by the seek');
  clock.advance(60);
  assert.equal(player.index, 2);
  assert.ok(shown.length > 5);
});

test('player: changing the speed or the punctuation pauses takes effect from the next word', () => {
  const { clock, player, states } = setup('a. b c', { punctuation: true });
  player.play(); // "a." has a sentence pause: 440 ms
  clock.advance(439);
  assert.equal(player.index, 0);
  clock.advance(1);
  assert.equal(player.index, 1); // "b" is on screen with its 200 ms already decided
  player.setWpm(600);
  player.setPunctuation(false);
  clock.advance(199);
  assert.equal(player.index, 1, 'the word already on screen keeps the time it was given');
  clock.advance(1);
  assert.equal(player.index, 2);
  clock.advance(99); // "c" is the last word: 100 ms now, and no paragraph pause any more
  assert.equal(player.playing, true);
  clock.advance(1);
  assert.equal(player.playing, false);
  assert.deepEqual(states.at(-1), { playing: false, done: true });
});

test('player: an empty text is inert', () => {
  const { player, shown, clock } = setup('');
  player.play();
  player.step(1);
  assert.equal(player.playing, false);
  assert.deepEqual(shown, []);
  assert.equal(clock.pending, 0);
});

test('player: destroy stops the clock', () => {
  const { clock, player } = setup();
  player.play();
  player.destroy();
  assert.equal(clock.pending, 0);
  clock.advance(5000);
  assert.equal(player.index, 0);
});
