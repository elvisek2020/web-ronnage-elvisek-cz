/**
 * R2.4 (ADR 0092): a set of clothes as one block: its name, how many pieces are on and every bonus, lit or waiting. The same block
 * stands in the tooltip of the window „Postava“, on the leaf of the shop and on the leaf of the chest; colours come from the place.
 */
import type { Translate } from '../../i18n/translator';
import {
  gearSetChangeText,
  statsText,
  type GearSetChange,
  type GearSetView,
} from '../../inventory/tooltip-model';
import { el } from '../dom';

export function renderGearSet(view: GearSetView, t: Translate): HTMLElement {
  return el(
    'div',
    { className: 'gear-set' },
    el(
      'p',
      { className: 'gear-set__name' },
      el('span', { text: t(view.nameKey) }),
      el('span', {
        className: 'gear-set__count',
        text: t('ui.gear_set.count', { worn: view.worn, of: view.of }),
      }),
    ),
    el(
      'ul',
      { className: 'gear-set__lines' },
      ...view.lines.map((line) => {
        const stats = statsText(line.stats, t);
        return el(
          'li',
          {
            className: `gear-set__line${line.active ? ' gear-set__line--on' : ''}`,
            attrs: {
              'aria-label': t(line.active ? 'ui.gear_set.line_on' : 'ui.gear_set.line_off', {
                count: line.worn,
                stats,
              }),
            },
          },
          el('span', {
            className: 'gear-set__pieces',
            text: t('ui.gear_set.pieces', { count: line.worn }),
          }),
          el('span', { text: stats }),
        );
      }),
    ),
  );
}

/** What a swap does to the bonuses, one sentence each. */
export const renderGearSetChanges = (
  changes: readonly GearSetChange[],
  t: Translate,
): HTMLElement[] =>
  changes.map((change) =>
    el('p', {
      className: `gear-set__change gear-set__change--${change.direction}`,
      text: gearSetChangeText(change, t),
    }),
  );
