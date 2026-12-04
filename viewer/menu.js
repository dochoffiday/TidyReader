// A small pop-up menu that opens under a button. Items are real buttons, so Tab, Enter and Space
// work; ArrowUp / ArrowDown / Home / End move between items and Escape closes the menu.
//
//   const menu = createMenu({ anchor: button, label: 'Selection actions', onPick: (id) => ... });
//   menu.setItems([{ id: 'a', label: 'Do A', shortcut: 'Del' }, { id: 'b', label: 'Mode B', checked: true }]);
//
// `host` (default: the anchor's parent) must be position: relative: the menu is placed inside it.
// An item with a `checked` value is a radio item (shows a tick); one without is a plain command.
// `align: 'right'` opens the menu towards the left (for buttons near the right edge of the window);
// `separator: true` on an item draws a line above it.

export function createMenu({ anchor, host = anchor.parentElement, label = '', align = 'left', onPick }) {
  const menu = document.createElement('div');
  menu.className = align === 'right' ? 'menu right' : 'menu';
  menu.setAttribute('role', 'menu');
  if (label) menu.setAttribute('aria-label', label);
  menu.hidden = true;
  host.append(menu);
  anchor.setAttribute('aria-haspopup', 'menu');
  anchor.setAttribute('aria-expanded', 'false');

  const buttons = () => [...menu.querySelectorAll('button:not(:disabled)')];
  const isOpen = () => !menu.hidden;

  function close({ refocus = false } = {}) {
    if (!isOpen()) return;
    menu.hidden = true;
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    if (refocus) anchor.focus();
  }

  function open() {
    if (isOpen() || anchor.disabled) return;
    menu.hidden = false;
    anchor.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    const first = menu.querySelector('[aria-checked="true"]:not(:disabled)') || buttons()[0];
    if (first) first.focus();
  }

  function onOutside(e) {
    if (!host.contains(e.target)) close();
  }

  anchor.addEventListener('click', () => (isOpen() ? close() : open()));

  host.addEventListener('keydown', (e) => {
    if (!isOpen()) {
      // ArrowDown on the closed button opens it, like a native drop-down.
      if (e.target === anchor && e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        open();
      }
      return;
    }
    const items = buttons();
    const at = items.indexOf(document.activeElement);
    let next = null;
    if (e.key === 'ArrowDown') next = items[(at + 1) % items.length];
    else if (e.key === 'ArrowUp') next = items[(at - 1 + items.length) % items.length];
    else if (e.key === 'Home') next = items[0];
    else if (e.key === 'End') next = items[items.length - 1];
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // the editor must not also treat this as "clear the selection"
      return close({ refocus: true });
    } else if (e.key === 'Tab') {
      return close();
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation(); // arrows must not widen the editor's hover target
    if (next) next.focus();
  });

  host.addEventListener('focusout', (e) => {
    if (isOpen() && e.relatedTarget && !host.contains(e.relatedTarget)) close();
  });

  return {
    menu,
    isOpen,
    open,
    close,
    setItems(list) {
      menu.replaceChildren(
        ...list.map((item) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.dataset.id = item.id;
          const radio = item.checked !== undefined;
          b.setAttribute('role', radio ? 'menuitemradio' : 'menuitem');
          if (radio) b.setAttribute('aria-checked', String(Boolean(item.checked)));
          if (item.hint) b.title = item.hint;
          if (item.separator) b.classList.add('sep');
          b.disabled = Boolean(item.disabled);
          const text = document.createElement('span');
          text.className = 'menu-label';
          text.textContent = item.label;
          b.append(text);
          if (item.shortcut) {
            const kbd = document.createElement('span');
            kbd.className = 'menu-key';
            kbd.textContent = item.shortcut;
            b.append(kbd);
          }
          b.addEventListener('click', () => {
            close({ refocus: true });
            onPick(item.id);
          });
          return b;
        }),
      );
    },
  };
}
