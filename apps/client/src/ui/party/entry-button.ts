/**
 * D1 (docs/modules/client-party.md): the way to the window „Družina“, a square beside the sound button. While a card waits for the end of a fight it is an
 * envelope: a press opens the card at once.
 */
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { icon } from '../icons';
import { pressable, setAttr } from '../touch/press';
import './party.css';

export interface PartyEntry {
  readonly element: HTMLButtonElement;
  /** `waits` = name of who invites, null = no card waits. */
  render(state: {
    waits: string | null;
    together: boolean;
    open: boolean;
    key: string | null;
  }): void;
}

export function createPartyEntry(t: Translate, press: () => void): PartyEntry {
  const element = el('button', {
    className: 'hud__panel party-entry',
    attrs: { type: 'button', 'data-testid': 'party-entry' },
  });
  pressable(element, press);
  let shown = '';
  return {
    element,
    render(state) {
      const next = JSON.stringify(state);
      if (next === shown) return;
      shown = next;
      const { key, open, together, waits } = state;
      element.replaceChildren(icon(waits === null ? 'party' : 'letter'));
      element.dataset.state = waits !== null ? 'waits' : together ? 'together' : 'alone';
      const words =
        waits === null ? t('ui.party.title') : t('ui.party.card_waits', { name: waits });
      setAttr(element, 'aria-label', words);
      setAttr(element, 'aria-pressed', String(open));
      const title =
        key === null || waits !== null ? words : t('ui.hud_menu.tooltip', { label: words, key });
      if (element.title !== title) element.title = title;
    },
  };
}
