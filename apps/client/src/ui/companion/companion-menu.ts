/**
 * D2 (docs/modules/client-companions.md): what can be asked of the companion, beside his frame and over the world, never modal: whoever opens it in a fight can
 * still move and strike. It closes with a choice, a press outside, and `Esc` (the feature).
 */
import type { CompanionMood, CompanionOrder } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { h, setKids } from '../ledger';
import { bindMenuKeys } from '../overlay';
import { pressable } from '../touch/press';
import './companion.css';

/** An order to the server, or what stays in the client: be silent, talk again. */
export type CompanionWish = CompanionOrder | 'quiet' | 'talk';

/** Rows in their order: what makes sense while he does this. Pure. */
export function wishesOf(mood: CompanionMood, silent: boolean): CompanionWish[] {
  const talk: CompanionWish = silent ? 'talk' : 'quiet';
  switch (mood) {
    case 'home':
      return ['whistle', talk];
    case 'waits':
      return ['come', 'home', talk];
    case 'with':
      return ['wait', 'home', talk];
    default:
      return ['home', talk];
  }
}

export interface CompanionMenuOptions {
  readonly t: Translate;
  readonly name: string;
  readonly run: (wish: CompanionWish) => void;
  readonly closed: () => void;
}

export interface CompanionMenu {
  readonly element: HTMLElement;
  readonly isOpen: boolean;
  open(wishes: readonly CompanionWish[], takeFocus: boolean): void;
  /** While it is open: he does something else now. */
  update(wishes: readonly CompanionWish[]): void;
  close(): void;
  destroy(): void;
}

export function createCompanionMenu({ t, name, run, closed }: CompanionMenuOptions): CompanionMenu {
  const element = h('div', 'companion-menu', {
    role: 'menu',
    'aria-label': t('ui.companion.menu', { name }),
    'data-testid': 'companion-menu',
    'data-hud-solid': '',
  });
  element.hidden = true;
  let shown = '';
  const unbindKeys = bindMenuKeys(element, () => [
    ...element.querySelectorAll<HTMLButtonElement>('button'),
  ]);
  const draw = (wishes: readonly CompanionWish[]) => {
    shown = wishes.join();
    setKids(
      element,
      wishes.map((wish) => {
        const row = h(
          'button',
          'companion-menu__item',
          { type: 'button', role: 'menuitem', 'data-wish': wish },
          t(`ui.companion.${wish}`),
        );
        pressable(row, () => {
          close();
          run(wish);
        });
        return row;
      }),
    );
  };
  const close = () => {
    if (element.hidden) return;
    const inside = element.contains(document.activeElement);
    element.hidden = true;
    // The keys go back to the world.
    if (inside && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    closed();
  };
  // A press anywhere else closes it and still does what it means there; its own buttons do it themselves.
  const onPress = ({ target }: Event) => {
    if (element.hidden || !(target instanceof Node) || element.contains(target)) return;
    if (target instanceof Element && target.closest('.companion-frame')) return;
    close();
  };
  window.addEventListener('pointerdown', onPress, true);
  return {
    element,
    get isOpen() {
      return !element.hidden;
    },
    open(wishes, takeFocus) {
      draw(wishes);
      element.hidden = false;
      if (takeFocus) element.querySelector('button')?.focus();
    },
    update(wishes) {
      if (!element.hidden && wishes.join() !== shown) draw(wishes);
    },
    close,
    destroy() {
      close();
      window.removeEventListener('pointerdown', onPress, true);
      unbindKeys();
      element.remove();
    },
  };
}
