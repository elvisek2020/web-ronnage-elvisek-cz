/**
 * R3 (docs/milestones/R3.md §7.3): the card at the top of the skill book: the own answer, its three buttons, and where the next one is learned for how much.
 * It only says so: learned they are in the talk with whoever teaches them (`ui/answers/lesson-tab.ts`). After the last one it says that there is no
 * more. Hidden without an own answer.
 */
import type { SkillCatalog } from '@ronnage/content-schema';
import type { Lesson } from '../answers/learn';
import type { Translate } from '../i18n/translator';
import { skillOf } from '../skills/catalog';
import { skillTooltipLines } from '../skills/skill-text';
import { writeAnswer } from './action-bar';
import { skillArt } from './art-icon';
import { el } from './dom';
import './styles/learn-strip.css';

export interface LearnStripOptions {
  readonly t: Translate;
  readonly catalog: SkillCatalog | null;
}
export interface LearnStripView {
  readonly element: HTMLElement;
  show(lesson: Lesson | null): void;
}

export function createLearnStrip({ catalog, t }: LearnStripOptions): LearnStripView {
  const title = el('h3', { className: 'learn-strip__title' });
  const buttons = el('div', { className: 'learn-strip__buttons', attrs: { role: 'list' } });
  const note = el('p', { className: 'learn-strip__note', attrs: { role: 'status' } });
  const element = el(
    'section',
    { className: 'learn-strip', attrs: { 'data-testid': 'learn-strip' } },
    title,
    buttons,
    note,
  );
  element.hidden = true;
  let drawn = '';

  return {
    element,
    show(lesson) {
      const now = JSON.stringify(lesson);
      if (now === drawn) return;
      drawn = now;
      element.hidden = lesson === null;
      if (!lesson) return;
      const { answer, buttons: all, nameKey, next, points } = lesson;
      element.dataset.answer = answer;
      title.textContent = t('ui.branch.learn.title', {
        name: t(nameKey),
        say: t(`ui.branch.${answer}`),
      });
      buttons.replaceChildren(
        ...all.flatMap(({ form, place, state }) => {
          const entry = skillOf(catalog, form);
          if (!entry) return [];
          const tile = el('span', { className: 'learn-strip__art' });
          tile.append(skillArt(form, entry.icon, '', place));
          writeAnswer(tile, null, { formId: form });
          return el(
            'div',
            {
              className: `learn-strip__button learn-strip__button--${state}`,
              attrs: { role: 'listitem', title: skillTooltipLines(entry, t).join('\n') },
            },
            tile,
            el('strong', { text: t(entry.nameKey) }),
            el('small', { text: t(`ui.branch.learn.${state}`) }),
          );
        }),
      );
      const where = t('ui.branch.learn.where');
      note.textContent = !next
        ? t('ui.branch.learn.no_more')
        : points === null
          ? where
          : `${where} ${t('ui.branch.learn.cost', { cost: next.sp, sp: points })}`;
    },
  };
}
