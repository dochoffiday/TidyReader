// The RSVP reader overlay: shows the article one word at a time with the pivot letter held in the
// middle of the screen. The timing lives in lib/rsvp.js; this file is the screen and the keyboard.

import { LIMITS } from '../lib/export.js';
import { createPlayer, formatDuration, splitWord, tokenize, totalMs } from '../lib/rsvp.js';

const WPM_STEP = 25;
const clamp = (n, [lo, hi]) => Math.min(hi, Math.max(lo, n));

/**
 * @param {object} opts
 * @param {(wpm: number) => void} [opts.onSpeed]  the user changed the speed (remember it)
 * @param {() => void} [opts.onClose]
 */
export function createRsvp({ onSpeed = () => {}, onClose = () => {} } = {}) {
  const $ = (id) => document.getElementById(id);
  const el = $('rsvp');
  const stage = $('rsvp-stage');
  const word = $('rsvp-word');
  const left = word.querySelector('.l > span');
  const pivot = word.querySelector('.p');
  const right = word.querySelector('.r > span');
  const seek = $('rsvp-seek');
  const playButton = $('rsvp-play');
  const app = $('app');

  let player = null;
  let tokens = [];
  let wpm = 300;
  let punctuation = true;
  let opener = null;

  // ---- the word on screen
  function fit() {
    word.style.fontSize = '';
    const room = stage.clientWidth / 2 - pivot.offsetWidth / 2 - 32;
    const needed = Math.max(left.offsetWidth, right.offsetWidth);
    if (needed > room && room > 0) word.style.fontSize = `calc(var(--rsvp-size) * ${(room / needed).toFixed(3)})`;
  }

  function showWord(index, token) {
    const parts = splitWord(token.text);
    left.textContent = parts.left;
    pivot.textContent = parts.pivot;
    right.textContent = parts.right;
    fit();
    seek.value = String(index);
    const percent = Math.round(((index + 1) / tokens.length) * 100);
    const remaining = formatDuration(totalMs(tokens, index, wpm, { punctuation }));
    $('rsvp-progress').textContent = `Word ${index + 1} of ${tokens.length} · ${percent}% · ${remaining} left`;
  }

  function showState({ playing, done }) {
    playButton.textContent = playing ? 'Pause' : done ? 'Replay' : 'Play';
    playButton.title = playing ? 'Pause (Space)' : 'Play (Space)';
  }

  function showSpeed() {
    $('rsvp-wpm').textContent = `${wpm} wpm`;
    $('rsvp-slower').disabled = wpm <= LIMITS.wpm[0];
    $('rsvp-faster').disabled = wpm >= LIMITS.wpm[1];
  }

  function setSpeed(n) {
    wpm = clamp(Math.round(n), LIMITS.wpm);
    if (player) {
      player.setWpm(wpm);
      showWord(player.index, tokens[player.index]); // the time left changes with the speed
    }
    showSpeed();
    onSpeed(wpm);
  }

  // ---- open and close
  function open({ blocks, prefs, title = '' }) {
    tokens = tokenize(blocks);
    if (!tokens.length) return false;
    wpm = prefs.wpm;
    punctuation = prefs.pauseOnPunctuation;
    el.style.setProperty('--rsvp-size', `${prefs.fontSize}px`);
    el.style.setProperty('--rsvp-accent', prefs.color);
    $('rsvp-title').textContent = title;
    seek.max = String(tokens.length - 1);

    opener = document.activeElement;
    player?.destroy();
    player = createPlayer({ tokens, wpm, punctuation, onWord: showWord, onState: showState });
    showState({ playing: false, done: false });
    showSpeed();

    el.hidden = false;
    app.inert = true; // nothing behind the reader can be clicked or tabbed to
    fit();
    el.focus();
    return true;
  }

  function close() {
    if (el.hidden) return;
    player?.destroy();
    player = null;
    el.hidden = true;
    app.inert = false;
    if (opener && opener.isConnected) opener.focus();
    opener = null;
    onClose();
  }

  // ---- controls
  playButton.addEventListener('click', () => player && player.toggle());
  stage.addEventListener('click', () => player && player.toggle());
  $('rsvp-back').addEventListener('click', () => player && player.sentence(-1));
  $('rsvp-fwd').addEventListener('click', () => player && player.sentence(1));
  $('rsvp-slower').addEventListener('click', () => setSpeed(wpm - WPM_STEP));
  $('rsvp-faster').addEventListener('click', () => setSpeed(wpm + WPM_STEP));
  $('rsvp-close').addEventListener('click', close);
  seek.addEventListener('input', () => player && player.seek(Number(seek.value)));
  window.addEventListener('resize', () => !el.hidden && player && fit());

  // Keys are taken in the capture phase so the editor's own shortcuts never see them while the reader is open.
  document.addEventListener(
    'keydown',
    (e) => {
      if (el.hidden || !player || e.ctrlKey || e.altKey || e.metaKey) return;
      const onButton = e.target instanceof HTMLButtonElement;
      const onSlider = e.target === seek;
      switch (e.key) {
        case 'Escape':
          close();
          break;
        case ' ':
          if (onButton) return; // a focused button presses itself
          player.toggle();
          break;
        case 'ArrowLeft':
          if (onSlider) return; // the slider moves one word by itself
          if (e.shiftKey) player.step(-1);
          else player.sentence(-1);
          break;
        case 'ArrowRight':
          if (onSlider) return;
          if (e.shiftKey) player.step(1);
          else player.sentence(1);
          break;
        case 'ArrowUp':
          if (onSlider) return;
          setSpeed(wpm + WPM_STEP);
          break;
        case 'ArrowDown':
          if (onSlider) return;
          setSpeed(wpm - WPM_STEP);
          break;
        case 'Home':
          if (onSlider) return;
          player.seek(0);
          break;
        default:
          return;
      }
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );

  return {
    open,
    close,
    get isOpen() {
      return !el.hidden;
    },
  };
}
