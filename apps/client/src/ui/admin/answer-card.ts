/**
 * R3 (docs/milestones/R3.md §7.3): staff lends its own character an answer, to play a branch before anybody is asked: both branches of its class,
 * each with its first, first two and all three buttons, P6: then with the rules behind them, also while players cannot learn them; and „Vrátit“. One tap = one `gm_command answer`; what is lit is what the server said last.
 */
import { BRANCH_ANSWERS, type BranchAnswer } from '@ronnage/content-schema';
import type { AnswersView } from '../../answers/branch-store';
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import { adminButton, muted } from './admin-dom';
import type { SuperCardContext } from './super-cards';
import './answer-card.css';

export interface AnswerCardOptions extends SuperCardContext {
  readonly t: Translate;
  readonly answers: Pick<AnswersView, 'guide' | 'state'>;
  readonly classId: string;
}
export interface AnswerCard {
  readonly element: HTMLElement;
  render(): void;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];

/** Null = the class has no branches. */
export function createAnswerCard(options: AnswerCardOptions): AnswerCard | null {
  const { answers, classId, command, t } = options;
  const branches = answers.guide?.classes[classId];
  if (!branches) return null;

  const state = el('p', {
    className: 'admin__state',
    attrs: { 'data-testid': 'admin-answer-state', 'aria-live': 'polite' },
  });
  const back = adminButton(t('ui.branch.staff.back'), () =>
    command({ cmd: 'answer', answer: null, rank: 1 }),
  );
  back.setAttribute('data-testid', 'admin-answer-back');
  const ranks: { answer: BranchAnswer; rank: number; button: HTMLButtonElement }[] = [];

  const rows = BRANCH_ANSWERS.map((answer) => {
    const branch = branches[answer];
    const name = t(branch.name_key);
    const { deeper = [], ranks: forms } = branch;
    const names = [
      ...forms.map(({ form }) => `${form}.name`),
      ...deeper.map((one) => one.name_key),
    ];
    const buttons = names.map((_, i) => {
      const rank = i + 1;
      const button = adminButton(ROMAN[i] ?? String(rank), () =>
        command({ cmd: 'answer', answer, rank }),
      );
      button.title = names
        .slice(0, rank)
        .map((key) => t(key))
        .join(', ');
      button.setAttribute('aria-label', t('ui.branch.staff.lend', { name, list: button.title }));
      button.setAttribute('data-testid', `admin-answer-${answer}-${rank}`);
      // A thin line between the buttons and the rules.
      if (i === forms.length) button.classList.add('admin-answer__first-rule');
      ranks.push({ answer, rank, button });
      return button;
    });
    return el(
      'div',
      { className: 'admin-answer__row' },
      el(
        'div',
        { className: 'admin-answer__text' },
        el('strong', { className: 'admin-answer__name', text: name }),
        el('span', { className: 'admin-answer__say', text: t(`ui.branch.${answer}`) }),
        el('span', {
          className: 'admin-answer__forms',
          text: branch.ranks.map(({ form }) => t(`${form}.name`)).join(' · '),
        }),
      ),
      el('div', { className: 'admin-answer__ranks' }, ...buttons),
    );
  });

  const render = () => {
    const lent = answers.state()?.lent;
    const mine = lent?.by === 'staff' ? lent : null;
    for (const { answer, rank, button } of ranks)
      button.setAttribute('aria-pressed', String(mine?.answer === answer && mine.rank === rank));
    back.disabled = mine === null;
    state.classList.toggle('admin-super__state--on', mine !== null);
    state.textContent = mine
      ? t('ui.branch.staff.lent', { name: t(branches[mine.answer].name_key), count: mine.rank })
      : t('ui.branch.staff.none');
  };
  render();

  return {
    element: el(
      'section',
      { className: 'admin-answer', attrs: { 'data-testid': 'admin-answer' } },
      el('h3', { className: 'admin__heading', text: t('ui.branch.staff.title') }),
      muted(t('ui.branch.staff.intro')),
      el('div', { className: 'admin__group-head' }, state, back),
      ...rows,
    ),
    render,
  };
}
