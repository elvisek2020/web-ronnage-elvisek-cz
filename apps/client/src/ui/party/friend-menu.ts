/**
 * D1 (docs/modules/client-party.md): the menu of a frame, beside it and over the world, never modal: whoever opens it in a fight can still move and strike. It
 * closes with a choice, a press outside, `Esc` (the feature), and when its friend is gone. „Odejít z družiny“ asks once, in the same place.
 */
import { PARTY_CALLS, type PartyCallId } from '@ronnage/protocol';
import type { MessageParams, Translate } from '../../i18n/translator';
import type { FriendAction, FriendOption } from '../../party/frame-model';
import { h, setKids, setText } from '../ledger';
import { bindMenuKeys } from '../overlay';
import { pressable } from '../touch/press';
import './party.css';

export interface FriendMenuView {
  readonly member: number;
  readonly name: string;
  /** Level the own body would take. */
  readonly level: number;
  readonly options: readonly FriendOption[];
  /** For `ui.party.meet_wait`. */
  readonly waitS: number;
}

export interface FriendMenuOptions {
  readonly t: Translate;
  readonly run: (action: Exclude<FriendAction, 'calls'>, member: number) => void;
  readonly call: (call: PartyCallId) => void;
  /** Something that cannot be used now was pressed. */
  readonly refused: (i18nKey: string, params?: MessageParams) => void;
  readonly closed: () => void;
}

export interface FriendMenu {
  readonly element: HTMLElement;
  /** Member it is open for. */
  readonly member: number | null;
  open(view: FriendMenuView, takeFocus: boolean): void;
  /** While it is open: what may be done has changed. */
  update(view: FriendMenuView): void;
  close(): void;
  destroy(): void;
}

export function createFriendMenu(options: FriendMenuOptions): FriendMenu {
  const { t } = options;
  const element = h('div', 'party-menu', {
    role: 'menu',
    'data-testid': 'party-menu',
    'data-hud-solid': '',
  });
  element.hidden = true;
  let view: FriendMenuView | null = null;
  let shown = '';
  let asks = false;
  const unbindKeys = bindMenuKeys(element, () => [
    ...element.querySelectorAll<HTMLButtonElement>('button'),
  ]);

  const item = (className: string, text: string, press: () => void) => {
    const button = h('button', className, { type: 'button', role: 'menuitem' }, text);
    pressable(button, press);
    return button;
  };
  const close = () => {
    if (!view) return;
    const inside = element.contains(document.activeElement);
    view = null;
    shown = '';
    asks = false;
    element.hidden = true;
    // The keys go back to the world.
    if (inside && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    options.closed();
  };
  const optionNode = ({ action, off }: FriendOption, now: FriendMenuView) => {
    const { level, member, waitS } = now;
    if (action === 'calls')
      return h(
        'div',
        'party-menu__calls',
        { role: 'group', 'aria-label': t('ui.party.call_menu') },
        h('p', 'party-menu__title', {}, t('ui.party.call_menu')),
        PARTY_CALLS.map((call) =>
          item('party-menu__call', t(`ui.party.call.${call}`), () => {
            close();
            options.call(call);
          }),
        ),
      );
    const waits = off === 'ui.party.meet_wait';
    const params = waits ? { seconds: waitS } : undefined;
    const button = item(
      `party-menu__item party-menu__item--${action}`,
      waits ? t(off, params) : t(`ui.party.${action}`),
      () => {
        if (off) {
          if (!waits) options.refused(off, params);
          return;
        }
        if (action === 'leave') {
          asks = true;
          draw();
          return;
        }
        close();
        options.run(action, member);
      },
    );
    button.dataset.action = action;
    if (off) button.setAttribute('aria-disabled', 'true');
    return action === 'step'
      ? [button, h('p', 'party-menu__note', {}, t('ui.party.step_note', { level }))]
      : button;
  };
  const draw = () => {
    if (!view) return;
    const { member, name } = view;
    if (asks) {
      const stay = item('party-menu__item', t('ui.party.leave_cancel'), close);
      setKids(
        element,
        h('p', 'party-menu__title', {}, t('ui.party.leave_question')),
        item('party-menu__item party-menu__item--leave', t('ui.party.leave_confirm'), () => {
          close();
          options.run('leave', member);
        }),
        stay,
      );
      return;
    }
    const title = h('p', 'party-menu__title party-menu__title--name');
    setText(title, name);
    const now = view;
    setKids(
      element,
      title,
      now.options.map((option) => optionNode(option, now)),
    );
  };
  const show = (next: FriendMenuView) => {
    // The seconds alone change only a text: a button that is pressed right now has to stay.
    const key = JSON.stringify({ ...next, waitS: 0 });
    if (key === shown) {
      view = next;
      const waiting = element.querySelector('[data-action="meet"][aria-disabled="true"]');
      if (waiting && next.waitS > 0)
        setText(waiting, t('ui.party.meet_wait', { seconds: next.waitS }));
      return;
    }
    const active = document.activeElement;
    const focused =
      active instanceof HTMLElement && element.contains(active) ? active.dataset.action : undefined;
    shown = key;
    view = next;
    // The question stays as it stands.
    if (asks) return;
    draw();
    // The row under the keyboard stays the same one.
    if (focused) element.querySelector<HTMLElement>(`[data-action="${focused}"]`)?.focus();
  };

  // A press anywhere else closes it and still does what it means there.
  const onPress = ({ target }: Event) => {
    if (!view || !(target instanceof Node) || element.contains(target)) return;
    // Its own button closes it itself.
    if (target instanceof Element && target.closest('[aria-expanded="true"]')) return;
    close();
  };
  window.addEventListener('pointerdown', onPress, true);

  return {
    element,
    get member() {
      return view?.member ?? null;
    },
    open(next, takeFocus) {
      asks = false;
      shown = '';
      show(next);
      element.hidden = false;
      element.scrollTop = 0;
      if (takeFocus) element.querySelector('button')?.focus();
    },
    update(next) {
      if (view?.member === next.member) show(next);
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
