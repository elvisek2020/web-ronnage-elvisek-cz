/**
 * M4.14 (docs/milestones/M4.14.md §6.2): the stats column of the character window – attributes in
 * two columns, the combat values in three groups with the ▲/▼ change of the pointed item, experience
 * with its bar and the skill points. Values are the server's `stats` and `progress`, never computed here.
 */
import type { ProgressMessage, StatsMessage } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import {
  statsColumnModel,
  type PreviewStat,
  type StatDeltas,
  type StatsRow,
  type StatValue,
} from './character-window-model';
import { CHARACTER_WINDOW_TEST_IDS } from './types';

export interface StatsView {
  readonly element: HTMLElement;
  render(stats: StatsMessage | null, progress: ProgressMessage | null): void;
  /** V3: what all buckles add together; '' = there is none, then there is no line either. */
  setBuckles(words: string): void;
  /** D1: why the numbers are those of a lower level; '' = the own strength. */
  setStep(words: string): void;
  /** Shows or clears (null) the changes an item would bring. */
  preview(deltas: StatDeltas | null): void;
}

export function createStatsView(t: Translate): StatsView {
  const attributes = el('dl', { className: 'cw-stats__attributes' });
  // Only beside the heading: the tooltip already names the item, the column keeps its shape.
  const previewNote = el('span', {
    className: 'cw-stats__preview-note',
    text: t('ui.character_window.preview_note'),
  });
  previewNote.hidden = true;
  const combatTitle = el(
    'h3',
    { className: 'character-window__heading cw-stats__combat-title' },
    el('span', { text: t('ui.stats.section_combat') }),
    previewNote,
  );
  const combat = el('dl', { className: 'cw-stats__list' });
  const xpValue = el('dd', { className: 'cw-stats__value' });
  const xpFill = el('span', { className: 'cw-stats__xp-fill' });
  const xpBar = el('span', { className: 'cw-stats__xp', attrs: { 'aria-hidden': 'true' } }, xpFill);
  const spValue = el('dd', { className: 'cw-stats__value' });
  const row = (label: string, value: HTMLElement, delta?: HTMLElement) =>
    el(
      'div',
      { className: 'cw-stats__row' },
      el('dt', { className: 'cw-stats__label', text: label }),
      delta,
      value,
    );
  const growth = el(
    'div',
    { className: 'cw-stats__growth' },
    el('dl', {}, row(t('ui.character_window.xp'), xpValue)),
    xpBar,
    el('dl', {}, row(t('ui.stats.sp'), spValue)),
  );
  let buckles: HTMLElement | null = null;
  let step: HTMLElement | null = null;
  const element = el(
    'section',
    {
      className: 'character-window__stats',
      attrs: {
        'aria-label': t('ui.stats.section_attributes'),
        'data-testid': CHARACTER_WINDOW_TEST_IDS.stats,
      },
    },
    el(
      'div',
      {},
      el('h3', { className: 'character-window__heading', text: t('ui.stats.section_attributes') }),
      attributes,
    ),
    el('div', {}, combatTitle, combat),
    growth,
  );
  const deltaCells = new Map<PreviewStat, { row: HTMLElement; cell: HTMLElement }>();
  let shown: StatDeltas | null = null;

  const valueText = (value: StatValue) =>
    typeof value === 'number' ? String(value) : t(value.key, value.params);

  const rowOf = (entry: StatsRow) => {
    const value = el('dd', { className: 'cw-stats__value', text: valueText(entry.value) });
    const delta = entry.stat ? el('dd', { className: 'cw-stats__delta' }) : undefined;
    const line = row(t(entry.labelKey), value, delta);
    line.classList.toggle('cw-stats__row--group', entry.group === true);
    if (entry.stat && delta) deltaCells.set(entry.stat, { row: line, cell: delta });
    return line;
  };

  const writePreview = () => {
    previewNote.hidden = shown === null || Object.values(shown).every((delta) => !delta);
    for (const [stat, { row: line, cell }] of deltaCells) {
      const delta = shown?.[stat] ?? 0;
      line.classList.toggle('cw-stats__row--changed', delta !== 0);
      cell.classList.toggle('cw-stats__delta--up', delta > 0);
      cell.classList.toggle('cw-stats__delta--down', delta < 0);
      if (delta === 0) {
        cell.textContent = '';
        continue;
      }
      const amount = Math.abs(delta);
      cell.textContent = t(delta > 0 ? 'ui.inventory.compare_up' : 'ui.inventory.compare_down', {
        value:
          stat === 'atkSpeed'
            ? t('ui.character_window.atk_speed_value', { value: amount })
            : String(amount),
      });
    }
  };
  writePreview();

  return {
    element,
    render(stats, progress) {
      const model = statsColumnModel(stats, progress);
      deltaCells.clear();
      attributes.replaceChildren(...model.attributes.map(rowOf));
      combat.replaceChildren(...model.combat.map(rowOf));
      growth.hidden = model.xp === null;
      if (model.xp) {
        xpValue.textContent = valueText({
          key: model.xp.value.key,
          params: model.xp.value.params ?? {},
        });
        xpFill.style.width = `${model.xp.fillPct}%`;
      }
      spValue.textContent = model.sp === null ? '' : String(model.sp);
      writePreview();
    },
    setBuckles(words) {
      if (words === '') {
        buckles?.remove();
        buckles = null;
        return;
      }
      if (!buckles) growth.after((buckles = el('p', { className: 'cw-stats__buckles' })));
      if (buckles.textContent !== words) buckles.textContent = words;
    },
    setStep(words) {
      element.classList.toggle('is-in-step', words !== '');
      if (words === '') {
        step?.remove();
        step = null;
        return;
      }
      if (!step) growth.before((step = el('p', { className: 'cw-stats__step' })));
      if (step.textContent !== words) step.textContent = words;
    },
    preview(next) {
      if (next === null && shown === null) return;
      shown = next;
      writePreview();
    },
  };
}
