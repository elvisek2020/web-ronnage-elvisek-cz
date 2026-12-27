/**
 * P1: „Moře ti něco nechalo“, a card in the lane of the big moments (`ui/quests/completion.ts`): the thing, its name, its sentence and how many there
 * are. It waits for a moment that stands there, gives way to one that comes, and never takes a click or a tap.
 */
import type { Translate } from '../../i18n/translator';
import { bindShort, h, setKids } from '../../ui/ledger';
import { findDrawing } from './drawings';
import './finds.css';

/** Long enough to read two sentences (ms). */
export const CARD_MS = 7_000;

export interface FindCard {
  readonly element: HTMLElement;
  show(id: string, count: number, total: number): void;
  hide(): void;
}

export function createFindCard(t: Translate): FindCard {
  // The live region stays, its content comes and goes.
  const element = h('div', 'find-lane', { role: 'status', 'aria-live': 'polite' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hide = () => {
    clearTimeout(timer);
    setKids(element);
  };
  return {
    element,
    show(id, count, total) {
      hide();
      const line = count >= total ? t('ui.finds.complete') : t('ui.finds.count', { count, total });
      setKids(
        element,
        h(
          'div',
          'find-card',
          { 'data-testid': 'find-card', 'data-hud-solid': '' },
          h('span', 'find-card__art', {}, findDrawing(id)),
          h(
            'div',
            'find-card__text',
            {},
            h('p', 'find-card__eyebrow', {}, t('ui.finds.eyebrow')),
            h('h2', '', {}, bindShort(t(`find.${id}.name`))),
            h('p', 'find-card__desc', {}, bindShort(t(`find.${id}.desc`))),
            h('p', 'find-card__count', {}, line),
          ),
        ),
      );
      timer = setTimeout(hide, CARD_MS);
    },
    hide,
  };
}
