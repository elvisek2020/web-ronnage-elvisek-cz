/**
 * Modal overlays (M4.4 §3.8): settings, controls and about panels on the title screen, the game
 * menu and its sub-panels in the world. A stack: each overlay is a `role=dialog` with a scrim,
 * focus moves into it, Tab/Shift+Tab stay inside, everything below (the screen and lower
 * overlays) is `inert`, and closing returns focus to the element that opened it.
 * Also the arrow-key navigation shared by the big menus (`nextIndex`, `bindMenuKeys`).
 */
import { el } from './dom';

/**
 * `side` = right part of the title screen, `center` = centred panel, `menu` = the game menu,
 * `fullscreen` (M4.5) = the zone map (styles in `ui/styles/nav.css`).
 */
export type OverlayVariant = 'side' | 'center' | 'menu' | 'fullscreen';

export interface OverlayOptions {
  /** Panel content (its own heading and close button). */
  content: HTMLElement;
  /** Accessible name of the dialog. */
  label: string;
  variant?: OverlayVariant;
  /** Called once after the overlay closed, whatever closed it. */
  onClose?: () => void;
  /** A click on the dimmed scrim closes the overlay (default true). */
  closeOnScrim?: boolean;
  /**
   * M4.11: while this returns true, `closeTop()` (Esc) leaves the overlay open (and still reports
   * the key as handled). `handle.close()` and `closeAll()` always close. Used by dialogs with a
   * request in flight, whose result must not be lost.
   */
  keepOpen?: () => boolean;
}

export interface OverlayHandle {
  readonly element: HTMLElement;
  readonly closed: boolean;
  /** Closes this overlay (and any overlay opened above it); focus returns to the opener. */
  close(): void;
}

export interface OverlayHost {
  open(options: OverlayOptions): OverlayHandle;
  /** Number of open overlays. */
  readonly depth: number;
  /** Closes the topmost overlay (unless its `keepOpen` says no); false when none is open. */
  closeTop(): boolean;
  /** Closes every overlay without restoring focus (navigation to another screen). */
  closeAll(): void;
}

const FOCUSABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Index after moving by `delta` in a list of `count` items, wrapping around; -1 when empty. */
export function nextIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return delta < 0 ? count - 1 : 0;
  return (((current + delta) % count) + count) % count;
}

/** Visible, enabled focusable elements inside `root`, in DOM order. */
export function focusablesIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => !element.closest('[hidden], [inert]') && element.getClientRects().length > 0,
  );
}

/**
 * ArrowUp/ArrowDown move focus between `items()` (wrapping), Home/End jump to the first/last.
 * Enter/Space stay native (buttons). Returns the unbind function.
 */
export function bindMenuKeys(container: HTMLElement, items: () => HTMLElement[]): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const list = items().filter((item) => !item.hidden && !(item as HTMLButtonElement).disabled);
    const current = list.indexOf(document.activeElement as HTMLElement);
    let next: number;
    switch (event.key) {
      case 'ArrowDown':
        next = nextIndex(current, 1, list.length);
        break;
      case 'ArrowUp':
        next = nextIndex(current, -1, list.length);
        break;
      case 'Home':
        next = list.length > 0 ? 0 : -1;
        break;
      case 'End':
        next = list.length - 1;
        break;
      default:
        return;
    }
    if (next < 0) return;
    event.preventDefault();
    list[next]?.focus();
  };
  container.addEventListener('keydown', onKeyDown);
  return () => container.removeEventListener('keydown', onKeyDown);
}

interface Entry {
  element: HTMLElement;
  opener: HTMLElement | null;
  onClose: (() => void) | undefined;
  keepOpen: (() => boolean) | undefined;
  handle: OverlayHandle;
}

/**
 * Overlays are mounted into `layer`; `background()` lists the elements made inert while any
 * overlay is open (the screen slot).
 */
export function createOverlayHost(
  layer: HTMLElement,
  background: () => readonly HTMLElement[],
): OverlayHost {
  const stack: Entry[] = [];

  const refreshInert = () => {
    const open = stack.length > 0;
    for (const element of background()) element.inert = open;
    stack.forEach((entry, index) => {
      entry.element.inert = index !== stack.length - 1;
    });
  };

  const close = (entry: Entry, restoreFocus: boolean) => {
    const index = stack.indexOf(entry);
    if (index < 0) return;
    // Overlays opened from this one go first (top down).
    while (stack.length > index + 1) {
      const top = stack[stack.length - 1];
      if (top) close(top, false);
    }
    stack.pop();
    entry.element.remove();
    refreshInert();
    if (restoreFocus && entry.opener?.isConnected) entry.opener.focus();
    entry.onClose?.();
  };

  return {
    open(options) {
      const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const dialog = el(
        'div',
        {
          className: 'overlay__dialog',
          attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': options.label },
        },
        options.content,
      );
      const scrim = el('div', { className: 'overlay__scrim' });
      const element = el(
        'div',
        { className: `overlay overlay--${options.variant ?? 'center'}` },
        scrim,
        dialog,
      );
      let closed = false;
      const handle: OverlayHandle = {
        element,
        get closed() {
          return closed;
        },
        close: () => close(entry, true),
      };
      const entry: Entry = {
        element,
        opener,
        onClose: () => {
          closed = true;
          options.onClose?.();
        },
        keepOpen: options.keepOpen,
        handle,
      };
      if (options.closeOnScrim !== false) scrim.addEventListener('click', () => handle.close());
      // Focus trap: Tab and Shift+Tab cycle inside the dialog.
      element.addEventListener('keydown', (event) => {
        if (event.key !== 'Tab') return;
        const items = focusablesIn(dialog);
        if (items.length === 0) {
          event.preventDefault();
          return;
        }
        const index = items.indexOf(document.activeElement as HTMLElement);
        const outside = index < 0;
        const atEdge = event.shiftKey ? index === 0 : index === items.length - 1;
        if (outside || atEdge) {
          event.preventDefault();
          items[outside ? 0 : nextIndex(index, event.shiftKey ? -1 : 1, items.length)]?.focus();
        }
      });
      stack.push(entry);
      layer.append(element);
      refreshInert();
      const first =
        dialog.querySelector<HTMLElement>('[data-autofocus]') ?? focusablesIn(dialog)[0] ?? dialog;
      if (first === dialog) dialog.tabIndex = -1;
      first.focus();
      return handle;
    },
    get depth() {
      return stack.length;
    },
    closeTop() {
      const top = stack[stack.length - 1];
      if (!top) return false;
      if (top.keepOpen?.() !== true) close(top, true);
      return true;
    },
    closeAll() {
      const bottom = stack[0];
      if (bottom) close(bottom, false);
    },
  };
}
