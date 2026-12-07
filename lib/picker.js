// Hover highlighting, click handling and multi-selection for the editable article.
//
// Tools ("modes"): delete, select, section, toend, span, break, edit, browse.
// Modifier keys temporarily switch tool: Shift = select, Alt = section, Ctrl/Cmd = to end.
// Under "edit" (typing, lib/edit.js) and "browse" the picker stays out of the way, modifiers included.
// While hovering, ArrowUp / ArrowDown widen / narrow what is highlighted.

import {
  ancestorTarget,
  blockTarget,
  cycleBreak,
  describe,
  elementsFromHere,
  findSectionHeading,
  rangeBetween,
  removeElements,
  removeFromHere,
  sectionOf,
  toggleSpan,
  unwrapQuote,
  wrapInQuote,
} from './dom-ops.js';

export const MODES = {
  select: {
    label: 'Select',
    hint: 'Click blocks to select them (Shift-click for a range), then use Actions to delete them, quote them or edit their HTML.',
  },
  delete: { label: 'Delete', hint: 'Click an element to delete it.' },
  section: { label: 'Section', hint: 'Click a heading, or anything under it, to delete the whole section.' },
  toend: { label: 'To end', hint: 'Click to delete that element and everything after it.' },
  span: { label: 'Span', hint: 'Click to make an element span all columns. Click again to undo.' },
  break: { label: 'Break', hint: 'Click to force a page break before an element, again for a column break, again to clear.' },
  edit: { label: 'Edit', hint: 'Click in the text and type. Ctrl+Z undoes your typing, Esc goes back to Select.' },
  browse: { label: 'Browse', hint: 'Editing is off. Links work normally.' },
};

const HOVER_CLASSES = ['pf-h-delete', 'pf-h-select', 'pf-h-mark'];
/** Tools under which a click or a key is not a command to the picker. */
const HANDS_OFF = ['browse', 'edit'];

/**
 * True for a key press that belongs to something else: a form field, editable text, or an open dialog.
 * Events from inside a shadow root are retargeted at the document, so the real target is the first in the path.
 */
export function isTyping(e) {
  const t = e.composedPath()[0] || e.target;
  if (!t || !t.tagName) return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || Boolean(t.isContentEditable) || Boolean(t.closest('dialog'));
}

export function createPicker({ shadow, root, getMode, onChange, onSelection = () => {}, onInfo = () => {} }) {
  let hoverBase = null;
  let hoverLevel = 0;
  let hoverEls = [];
  let mods = { shift: false, alt: false, ctrl: false };
  let pointer = null;
  let anchor = null;
  const selection = new Set();

  const modsOf = (e) => ({ shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey });

  function effectiveMode(m = mods) {
    const base = getMode();
    if (HANDS_OFF.includes(base)) return base;
    if (m.shift) return 'select';
    if (m.ctrl) return 'toend';
    if (m.alt) return 'section';
    return base;
  }

  const currentTarget = () => (hoverBase && root.contains(hoverBase) ? ancestorTarget(hoverBase, hoverLevel, root) : null);

  function affected(mode, el) {
    if (mode === 'section') {
      const heading = findSectionHeading(el, root);
      return heading ? sectionOf(heading) : [el];
    }
    if (mode === 'toend') return elementsFromHere(root, el);
    return [el];
  }

  function clearHoverClasses() {
    for (const el of hoverEls) el.classList.remove(...HOVER_CLASSES);
    hoverEls = [];
  }

  // Tells the editor stylesheet which cursor to show (see lib/editor-css.js). Tracks the *effective*
  // tool, so holding Alt / Ctrl on another tool switches the cursor to the trash can as well.
  function paintCursor(mode) {
    const tool =
      mode === 'delete' || mode === 'section' || mode === 'toend'
        ? 'delete'
        : mode === 'select'
          ? 'select'
          : mode === 'span' || mode === 'break'
            ? 'mark'
            : mode === 'edit'
              ? 'edit'
              : '';
    const page = shadow.querySelector('#pf-page');
    if (!page) return;
    if (tool) page.setAttribute('data-pf-tool', tool);
    else page.removeAttribute('data-pf-tool');
  }

  function paintHover() {
    clearHoverClasses();
    const mode = effectiveMode();
    paintCursor(mode);
    const el = currentTarget();
    if (HANDS_OFF.includes(mode) || !el) {
      onInfo(null);
      return;
    }
    hoverEls = affected(mode, el);
    const cls = mode === 'select' ? 'pf-h-select' : mode === 'span' || mode === 'break' ? 'pf-h-mark' : 'pf-h-delete';
    for (const n of hoverEls) n.classList.add(cls);
    onInfo({ mode, text: describe(el), count: hoverEls.length });
  }

  function paintSelection() {
    for (const el of root.querySelectorAll('.pf-sel')) el.classList.remove('pf-sel');
    for (const el of [...selection]) {
      if (root.contains(el)) el.classList.add('pf-sel');
      else selection.delete(el);
    }
    onSelection(selection.size);
  }

  function repaintAtPointer() {
    hoverLevel = 0;
    hoverBase = null;
    if (pointer) {
      const under = shadow.elementFromPoint(pointer.x, pointer.y);
      hoverBase = under ? blockTarget(under, root) : null;
    }
    paintHover();
  }

  function changed(kind) {
    clearHoverClasses();
    paintSelection();
    onChange(kind);
    repaintAtPointer();
  }

  function clearSelection() {
    selection.clear();
    anchor = null;
    paintSelection();
  }

  function deleteSelected() {
    if (!selection.size) return 0;
    const n = removeElements(root, [...selection]);
    selection.clear();
    anchor = null;
    changed('delete-selected');
    return n;
  }

  /** Wraps the selected blocks in a quote. Keeps the selection if nothing could be wrapped. */
  function wrapSelectedInQuote() {
    if (!selection.size) return { quotes: 0, blocks: 0 };
    const result = wrapInQuote(root, [...selection]);
    if (result.quotes) {
      selection.clear();
      anchor = null;
      changed('quote');
    }
    return result;
  }

  /** Removes the quote around each selected block. Returns how many quotes were removed. */
  function unquoteSelected() {
    if (!selection.size) return 0;
    const n = unwrapQuote(root, [...selection]);
    if (n) {
      selection.clear();
      anchor = null;
      changed('unquote');
    }
    return n;
  }

  function act(mode, el, shift) {
    switch (mode) {
      case 'delete':
        removeElements(root, [el]);
        return changed('delete');
      case 'select':
        if (shift && anchor && root.contains(anchor)) {
          for (const n of rangeBetween(anchor, el, root)) selection.add(n);
        } else {
          if (selection.has(el)) selection.delete(el);
          else selection.add(el);
          anchor = el;
        }
        clearHoverClasses();
        paintSelection();
        return paintHover();
      case 'section': {
        const heading = findSectionHeading(el, root);
        removeElements(root, heading ? sectionOf(heading) : [el]);
        return changed('section');
      }
      case 'toend':
        removeFromHere(root, el);
        return changed('to-end');
      case 'span':
        toggleSpan(el);
        return changed('span');
      case 'break':
        cycleBreak(el);
        return changed('break');
      default:
    }
  }

  // ---- events on the shadow tree
  const onMove = (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    mods = modsOf(e);
    const target = blockTarget(e.target, root);
    if (target !== hoverBase) {
      hoverBase = target;
      hoverLevel = 0;
    }
    paintHover();
  };

  const onOut = (e) => {
    if (e.relatedTarget && root.contains(e.relatedTarget)) return;
    pointer = null;
    hoverBase = null;
    hoverLevel = 0;
    paintHover();
  };

  const onMouseDown = (e) => {
    if (!HANDS_OFF.includes(effectiveMode(modsOf(e)))) e.preventDefault(); // no text selection while picking blocks
  };

  const onClick = (e) => {
    const m = modsOf(e);
    const mode = effectiveMode(m);
    if (mode === 'browse') return;
    if (mode === 'edit') {
      // The click places the text cursor; on a link it must not also open the page.
      if (e.target.closest && e.target.closest('a')) e.preventDefault();
      return;
    }
    const base = blockTarget(e.target, root);
    const el = base && base === hoverBase ? currentTarget() : base;
    if (!el) {
      // The list of addresses at the end is not part of the article: while editing, a click on one is not a delete,
      // and it should not open the page either (the article's own links are already stopped by the branch below).
      if (e.target.closest && e.target.closest('#pf-links a')) e.preventDefault();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    mods = m;
    act(mode, el, m.shift);
  };

  // ---- keyboard (document level)
  const onKeyDown = (e) => {
    if (isTyping(e) || getMode() === 'edit') return;
    if (['Shift', 'Alt', 'Control', 'Meta'].includes(e.key)) {
      mods = modsOf(e);
      return paintHover();
    }
    if (e.ctrlKey || e.metaKey) return; // leave Ctrl+Z, Ctrl+P ... alone
    if (e.key === 'Escape') {
      clearSelection();
      hoverLevel = 0;
      return paintHover();
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selection.size) {
        e.preventDefault();
        return deleteSelected();
      }
      const el = currentTarget();
      if (e.key === 'Delete' && el && effectiveMode() !== 'browse') {
        e.preventDefault();
        return act(effectiveMode() === 'select' ? 'delete' : effectiveMode(), el, false);
      }
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && currentTarget() && effectiveMode() !== 'browse') {
      e.preventDefault();
      const maxed = ancestorTarget(hoverBase, hoverLevel + 1, root) === currentTarget();
      hoverLevel = e.key === 'ArrowUp' ? (maxed ? hoverLevel : hoverLevel + 1) : Math.max(0, hoverLevel - 1);
      paintHover();
    }
  };

  const onKeyUp = (e) => {
    if (['Shift', 'Alt', 'Control', 'Meta'].includes(e.key)) {
      mods = modsOf(e);
      paintHover();
    }
  };

  const onBlur = () => {
    mods = { shift: false, alt: false, ctrl: false };
    paintHover();
  };

  shadow.addEventListener('mousemove', onMove);
  shadow.addEventListener('mouseout', onOut);
  shadow.addEventListener('mousedown', onMouseDown);
  shadow.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  return {
    deleteSelected,
    wrapSelectedInQuote,
    unquoteSelected,
    clearSelection,
    get selected() {
      return [...selection].filter((el) => root.contains(el));
    },
    get selectionCount() {
      return selection.size;
    },
    /** Call when the tool changes or the DOM was replaced (undo, new source ...). */
    reset() {
      selection.clear();
      anchor = null;
      hoverBase = null;
      hoverLevel = 0;
      hoverEls = [];
      paintSelection();
      paintHover();
    },
    clearHover() {
      hoverBase = null;
      clearHoverClasses();
      onInfo(null);
    },
    destroy() {
      shadow.removeEventListener('mousemove', onMove);
      shadow.removeEventListener('mouseout', onOut);
      shadow.removeEventListener('mousedown', onMouseDown);
      shadow.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    },
  };
}
