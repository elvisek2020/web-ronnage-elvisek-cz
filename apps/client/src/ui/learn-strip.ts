/**
 * R3 (docs/milestones/R3.md §7.3): the strip at the top of the skill book: the own answer, its three buttons and one price at a time. After the last one it
 * says that there is no more. What it shows comes from `answers/learn.ts`; the server alone learns (`branch_learn`). Hidden without an own answer.
 */
import type { SkillCatalog } from '@ronnage/content-schema';
import type { LearnStrip } from '../answers/learn';
import type { Translate } from '../i18n/translator';
import { skillOf } from '../skills/catalog';
import { skillTooltipLines } from '../skills/skill-text';
import { writeAnswer } from './action-bar';
import { skillArt } from './art-icon';
import { button, el } from './dom';
import './styles/learn-strip.css';

export interface LearnStripOptions {
  readonly t: Translate;
  readonly catalog: SkillCatalog | null;
  readonly learn: (rank: number) => void;
}
export interface LearnStripView {
  readonly element: HTMLElement;
  /** `sp` = what the character has, null = not known yet. */
  show(strip: LearnStrip | null, sp: number | null): void;
}

export function createLearnStrip({ catalog, learn, t }: LearnStripOptions): LearnStripView {
  const title = el('h3', { className: 'learn-strip__title' });
  const buttons = el('div', { className: 'learn-strip__buttons', attrs: { role: 'list' } });
  let rank: number | null = null;
  const buy = button(
    '',
    () => {
      if (rank !== null && buy.getAttribute('aria-disabled') !== 'true') learn(rank);
    },
    'button button--small button--primary learn-strip__buy',
  );
  buy.setAttribute('data-testid', 'learn-strip-buy');
  const note = el('p', { className: 'learn-strip__note', attrs: { role: 'status' } });
  const element = el(
    'section',
    { className: 'learn-strip', attrs: { 'data-testid': 'learn-strip' } },
    title,
    buttons,
    el('div', { className: 'learn-strip__foot' }, buy, note),
  );
  element.hidden = true;
  let drawn = '';

  return {
    element,
    show(strip, sp) {
      const now = JSON.stringify([strip, sp]);
      if (now === drawn) return;
      drawn = now;
      element.hidden = strip === null;
      if (!strip) return;
      const { answer, buttons: all, nameKey, next } = strip;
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
      rank = next?.rank ?? null;
      buy.hidden = next === null;
      if (next) {
        buy.textContent = t('ui.branch.learn.learn', { sp: next.sp });
        buy.setAttribute('aria-disabled', String(next.missing > 0));
      }
      note.textContent = !next
        ? t('ui.branch.learn.no_more')
        : next.missing > 0
          ? t('ui.branch.learn.missing', { sp: next.missing })
          : sp === null
            ? t('ui.branch.learn.keeps')
            : `${t('ui.branch.learn.have', { sp })} ${t('ui.branch.learn.keeps')}`;
    },
  };
}
