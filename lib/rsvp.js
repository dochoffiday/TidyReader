// The engine behind the RSVP (Rapid Serial Visual Presentation) reader: turns text into timed words,
// finds the letter to hold the eye on, and plays them back. No DOM, and the clock is injectable, so
// all of it is unit-tested with a fake timer.

const HAS_WORD = /[\p{L}\p{N}]/u;
const SENTENCE_END = /[.!?…]["'”’)\]]*$/u;
const CLAUSE_END = /(?:[,;:–—―]|--)["'”’)\]]*$/u;
// Where "lot—except" comes apart: after an em dash, or a typed "--" that follows a word. Not after an en dash
// or a hyphen, which join things that are read together ("1990–1995", "well-known").
const AFTER_DASH = /(?<=[—―]|[\p{L}\p{N}]--)(?!-)/u;

// Longer words and the end of a sentence, clause or paragraph need more time to take in.
const PAUSE = { sentence: 2.2, clause: 1.5, paragraph: 2.8 };

/**
 * The words in one run of characters without spaces. The dash stays on the word before it, which gives that word
 * the clause pause, and punctuation that would be left on its own (a closing quote) stays with its word.
 */
function splitAtDashes(chunk) {
  const words = [];
  let lead = '';
  for (const piece of chunk.split(AFTER_DASH)) {
    if (HAS_WORD.test(piece)) {
      words.push(lead + piece);
      lead = '';
    } else if (words.length) words[words.length - 1] += piece;
    else lead += piece;
  }
  return words; // nothing at all for a lone "—": it is not a word
}

/**
 * @param {string[]} blocks  the text of each paragraph / heading / list item, in order
 * @returns {{ text: string, pause: number, sentenceStart: boolean }[]}
 *   `pause` is the extra time factor for punctuation or the end of a block (1 = none).
 */
export function tokenize(blocks) {
  const tokens = [];
  let startOfSentence = true;
  for (const block of blocks) {
    const words = String(block).split(/\s+/).flatMap(splitAtDashes);
    words.forEach((text, i) => {
      let pause = 1;
      if (SENTENCE_END.test(text)) pause = PAUSE.sentence;
      else if (CLAUSE_END.test(text)) pause = PAUSE.clause;
      if (i === words.length - 1) pause = Math.max(pause, PAUSE.paragraph);
      tokens.push({ text, pause, sentenceStart: startOfSentence });
      startOfSentence = SENTENCE_END.test(text) || i === words.length - 1;
    });
  }
  return tokens;
}

/** Index (in characters) of the letter to highlight: about a third of the way in, ignoring quotes and punctuation. */
export function orpIndex(word) {
  const chars = [...word];
  const isLetter = (c) => HAS_WORD.test(c);
  if (!chars.some(isLetter)) return 0; // nothing to hold the eye on: the first character
  let from = 0;
  while (from < chars.length - 1 && !isLetter(chars[from])) from++;
  let to = chars.length;
  while (to > from + 1 && !isLetter(chars[to - 1])) to--;
  const len = to - from;
  const offset = len <= 1 ? 0 : len <= 5 ? 1 : len <= 9 ? 2 : len <= 13 ? 3 : 4;
  return Math.min(chars.length - 1, from + offset);
}

/** The word split around its highlighted letter. */
export function splitWord(word) {
  const chars = [...word];
  const at = orpIndex(word);
  return { left: chars.slice(0, at).join(''), pivot: chars[at] ?? '', right: chars.slice(at + 1).join('') };
}

/** How long to show a token, in milliseconds. `punctuation: false` keeps a steady beat. */
export function delayMs(token, wpm, { punctuation = true } = {}) {
  const len = [...token.text.replace(/[^\p{L}\p{N}]/gu, '')].length;
  const lengthFactor = len > 6 ? 1 + Math.min(0.5, (len - 6) * 0.07) : 1;
  return Math.round((60000 / Math.max(1, wpm)) * lengthFactor * (punctuation ? token.pause : 1)); // whole milliseconds
}

export function totalMs(tokens, from, wpm, options) {
  let sum = 0;
  for (let i = from; i < tokens.length; i++) sum += delayMs(tokens[i], wpm, options);
  return sum;
}

/** 75000 -> "1:15", 3725000 -> "1:02:05" */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

/** Index of the start of the sentence before (dir < 0) or after (dir > 0) `index`. */
export function sentenceIndex(tokens, index, dir) {
  if (dir > 0) {
    for (let i = index + 1; i < tokens.length; i++) if (tokens[i].sentenceStart) return i;
    return tokens.length - 1;
  }
  let i = index;
  if (i > 0 && !tokens[i].sentenceStart) {
    while (i > 0 && !tokens[i].sentenceStart) i--; // first press: the start of this sentence
    return i;
  }
  for (i = index - 1; i > 0; i--) if (tokens[i].sentenceStart) return i;
  return 0;
}

/**
 * Plays tokens one after another. `onWord(index, token)` is called whenever the shown word changes
 * and `onState({ playing, done })` whenever playing starts or stops.
 */
export function createPlayer({ tokens, wpm = 300, punctuation = true, onWord = () => {}, onState = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let index = 0;
  let playing = false;
  let timer = null;
  const settings = { wpm, punctuation };

  const last = () => tokens.length - 1;
  const show = () => onWord(index, tokens[index]);

  function schedule() {
    clearTimer(timer);
    timer = setTimer(() => {
      if (index >= last()) {
        playing = false;
        timer = null;
        onState({ playing: false, done: true });
        return;
      }
      index++;
      show();
      schedule();
    }, delayMs(tokens[index], settings.wpm, { punctuation: settings.punctuation }));
  }

  const api = {
    get index() {
      return index;
    },
    get playing() {
      return playing;
    },
    get length() {
      return tokens.length;
    },
    play() {
      if (!tokens.length) return;
      if (playing) return;
      if (index >= last()) {
        index = 0; // pressing play at the end starts again
        show();
      }
      playing = true;
      onState({ playing: true, done: false });
      schedule();
    },
    pause() {
      if (!playing) return;
      playing = false;
      clearTimer(timer);
      timer = null;
      onState({ playing: false, done: false });
    },
    toggle() {
      if (playing) api.pause();
      else api.play();
    },
    seek(to) {
      if (!tokens.length) return;
      index = Math.min(last(), Math.max(0, Math.round(to)));
      show();
      if (playing) schedule(); // the new word gets its full time
    },
    step(delta) {
      api.seek(index + delta);
    },
    sentence(dir) {
      api.seek(sentenceIndex(tokens, index, dir));
    },
    setWpm(n) {
      settings.wpm = Math.max(1, n);
    },
    setPunctuation(on) {
      settings.punctuation = Boolean(on);
    },
    get wpm() {
      return settings.wpm;
    },
    get punctuation() {
      return settings.punctuation;
    },
    destroy() {
      playing = false;
      clearTimer(timer);
      timer = null;
    },
  };
  if (tokens.length) show();
  return api;
}
