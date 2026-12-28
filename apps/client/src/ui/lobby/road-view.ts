/**
 * „Kým se staneš“ on the creation screen: one quiet row under the classes, Dnes | Úroveň 10 | Úroveň 20. A press and the person on the
 * stage wears what the game has for that level (`promise.ts`). It is only a look ahead: whoever enters the world enters as today.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { ROAD_LEVELS, roadGearOf, type RoadGear } from './promise';

export interface RoadView {
  readonly element: HTMLElement;
  /** What the figure wears ahead of its time, null = today. */
  gear(): RoadGear | null;
  /** Another class: it begins today. */
  setClass(classId: string): void;
}

export interface RoadViewOptions {
  readonly t: Translate;
  readonly items: ItemCatalog | null;
  readonly classId: string;
  readonly onChange: () => void;
  /** Somebody is about to press this step. */
  readonly onNear: (gear: RoadGear) => void;
}

export function createRoadView({ t, items, classId, onChange, onNear }: RoadViewOptions): RoadView {
  const label = el('span', {
    className: 'appearance__slot-name',
    text: t('ui.lobby_road.title'),
    attrs: { id: 'lobby-road-label' },
  });
  const steps = el('div', { className: 'appearance__options appearance__options--chips-3' });
  const element = el(
    'div',
    {
      className: 'appearance__slot road',
      attrs: { role: 'radiogroup', 'aria-labelledby': label.id, 'data-testid': 'lobby-road' },
    },
    label,
    steps,
  );
  let gear: RoadGear | null = null;

  function setClass(id: string): void {
    gear = null;
    const road = ROAD_LEVELS.map((level) => roadGearOf(items, id, level));
    element.hidden = road.every((step) => step === null);
    steps.replaceChildren(
      ...[null, ...road.filter((step) => step !== null)].map((step) => {
        const text = step
          ? t('ui.lobby_road.level', { level: step.level })
          : t('ui.lobby_road.now');
        const radio = el('input', {
          className: 'appearance__radio',
          attrs: { type: 'radio', name: 'road', value: String(step?.level ?? 0) },
        });
        radio.checked = step === null;
        radio.addEventListener('change', () => {
          if (!radio.checked) return;
          gear = step;
          onChange();
        });
        const option = el(
          'label',
          { className: 'appearance__option appearance__option--chip' },
          radio,
          el('span', { className: 'appearance__chip', text }),
        );
        if (step) {
          const near = () => onNear(step);
          option.addEventListener('pointerenter', near);
          radio.addEventListener('focus', near);
        }
        return option;
      }),
    );
  }
  setClass(classId);

  return { element, gear: () => gear, setClass };
}
