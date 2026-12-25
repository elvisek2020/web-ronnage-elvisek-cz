/**
 * M4.20 (docs/modules/client-npc.md): the column left of a conversation: „Úkoly“, „Obchod“, „Zeptat se“ with the
 * keys 1–3 and „Odejít“ (`Esc`) under them, the same at every person. A tab without anything keeps its place and
 * can still be asked why. M6.5: „Úschova“ (4) comes behind them at a keeper of the chests only. Drawing and focus only; what a tab does is the window's.
 */
import type { Translate } from '../../i18n/translator';
import { keyText } from '../../input/keymap';
import { TALK_TABS, type TalkTab } from '../../npc/dialogue-model';
import { focusOn, h, keyCap, lineIcon, setOff, setText } from '../ledger';

/** What the tabs show at the moment. */
export interface TalkTabsState {
  selected: TalkTab;
  empty: (tab: TalkTab) => boolean;
  /** Things to hand in and to take. */
  waiting: number;
}

export interface TalkTabsColumn {
  /** The tablist and the way out, to be put into the window. */
  readonly element: HTMLElement;
  /** Id of a tab, the label of its panel. */
  idOf(tab: TalkTab): string;
  set(state: TalkTabsState): void;
  /** Like a click on it, with its sound. */
  press(tab: TalkTab): void;
  hasFocus(): boolean;
  /** The focus goes to the next tab; it is opened by a press only, the shop would open under the arrows. */
  step(step: -1 | 1 | 'first' | 'last'): void;
}

/** The plate of a key is for the eyes; a reader hears `aria-keyshortcuts`. */
function silentCap(text: string): HTMLElement {
  const cap = keyCap(text);
  cap.setAttribute('aria-hidden', 'true');
  return cap;
}

export function createTalkTabs(options: {
  t: Translate;
  /** Id of the element the tabs stand for. */
  panelId: string;
  /** A click, a tap, or `Enter` on the focused tab. */
  press: (tab: TalkTab) => void;
  leave: () => void;
}): TalkTabsColumn {
  const { t, panelId } = options;
  const idOf = (tab: TalkTab) => `${panelId}-${tab}`;
  const badge = h('span', 'dlg-tab__badge', { 'aria-hidden': true });
  const waiting = h('span', 'rl-sr');
  const views = TALK_TABS.map((tab, index) => {
    const button = h(
      'button',
      'dlg-tab',
      {
        type: 'button',
        role: 'tab',
        id: idOf(tab),
        'aria-controls': panelId,
        'aria-keyshortcuts': index + 1,
        'data-tab': tab,
      },
      silentCap(String(index + 1)),
      h('span', 'dlg-tab__label', {}, t(`ui.npc.tab.${tab}`)),
      tab === 'quests' && [badge, waiting],
      tab === 'chest' && lineIcon('chest'),
    );
    button.addEventListener('click', () => options.press(tab));
    // A pointer on a grey tab only asks why: the focus stays with the lit row, else `F` would press this tab again.
    button.addEventListener('mousedown', (event) => {
      if (button.getAttribute('aria-disabled') === 'true') event.preventDefault();
    });
    return { tab, button };
  });
  const buttons = views.map(({ button }) => button);
  const leave = h(
    'button',
    'dlg-tab dlg-tab--leave',
    { type: 'button', 'data-ui-sound': 'off' },
    silentCap(keyText('Escape', t)),
    h('span', 'dlg-tab__label', {}, t('ui.npc.tab.leave')),
    lineIcon('leave'),
  );
  leave.addEventListener('click', options.leave);
  const reachable = () => buttons.filter(({ hidden }) => !hidden);

  return {
    element: h(
      'div',
      'dlg-tabs',
      {},
      h(
        'div',
        'dlg-tabs__list',
        { role: 'tablist', 'aria-label': t('ui.npc.tabs'), 'aria-orientation': 'vertical' },
        buttons,
      ),
      leave,
    ),
    idOf,
    set({ selected, empty, waiting: count }) {
      for (const { tab, button } of views) {
        button.setAttribute('aria-selected', String(tab === selected));
        button.tabIndex = tab === selected ? 0 : -1;
        const off = tab !== selected && empty(tab);
        setOff(button, off);
        button.hidden = off && tab === 'chest';
      }
      badge.hidden = count === 0;
      setText(badge, String(count));
      setText(waiting, count === 0 ? '' : t('ui.npc.waiting', { count }));
    },
    press: (tab) => views.find((view) => view.tab === tab)?.button.click(),
    hasFocus: () => buttons.some((button) => button === document.activeElement),
    step(step) {
      const all = reachable();
      const at = all.findIndex((button) => button === document.activeElement);
      const to =
        step === 'first' ? 0 : step === 'last' ? -1 : (at + step + all.length) % all.length;
      focusOn(all.at(to));
    },
  };
}
