/**
 * M5 (docs/milestones/M5.md §10.4): „Získáno: …“ toasts above the bottom HUD. At most
 * `LOOT_TOAST_MAX` stacked (the oldest goes first), each shown `LOOT_TOAST_MS`. The text is
 * translated already; the colour is the item's rarity colour. M4.15: the item's icon stands left of
 * the text.
 */
import type { LootToastContent } from '../../inventory/inventory-controller';
import { itemArt } from '../art-icon';
import { el } from '../dom';

export const LOOT_TOAST_MAX = 3;
export const LOOT_TOAST_MS = 3_000;

export interface LootToasts {
  readonly element: HTMLElement;
  show(content: LootToastContent, color?: string): void;
  /** M6.1: a row of its own content; the same `key` again replaces it in place and starts its time anew. */
  put(key: string, content: readonly Node[], className?: string): void;
  clear(): void;
}

export interface LootToastOptions {
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export function createLootToasts(options: LootToastOptions = {}): LootToasts {
  const setTimer = options.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer =
    options.clearTimer ??
    ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const element = el('div', {
    className: 'loot-toasts',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  interface Entry {
    node: HTMLElement;
    timer: unknown;
    key?: string;
  }
  const live: Entry[] = [];
  const drop = (entry: Entry) => {
    const index = live.indexOf(entry);
    if (index >= 0) live.splice(index, 1);
    clearTimer(entry.timer);
    entry.node.remove();
  };
  const add = (entry: Entry) => {
    entry.timer = setTimer(() => drop(entry), LOOT_TOAST_MS);
    live.push(entry);
    element.append(entry.node);
    while (live.length > LOOT_TOAST_MAX) {
      const oldest = live[0];
      if (!oldest) break;
      drop(oldest);
    }
  };
  return {
    element,
    put(key, content, className = '') {
      const known = live.find((entry) => entry.key === key);
      if (known) {
        clearTimer(known.timer);
        known.node.className = `loot-toast ${className}`.trimEnd();
        known.node.replaceChildren(...content);
        known.timer = setTimer(() => drop(known), LOOT_TOAST_MS);
        return;
      }
      const node = el('p', { className: `loot-toast ${className}`.trimEnd() }, ...content);
      add({ key, node, timer: null });
    },
    show({ text, itemId, icon }, color) {
      const node = el(
        'p',
        { className: 'loot-toast' },
        itemArt(itemId, icon, 'loot-toast__icon'),
        el('span', { text }),
      );
      if (color) node.style.setProperty('--rarity-color', color);
      add({ node, timer: null });
    },
    clear() {
      for (const entry of [...live]) drop(entry);
    },
  };
}
