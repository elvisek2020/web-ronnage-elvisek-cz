/**
 * R3 (docs/milestones/R3.md §7.3, docs/modules/client-answers.md): the card at the old lamp of Černá Hláska: one question and two halves, the light and the
 * dark, each with its sentence, its branch and its first button. A half is tried in a fight, and once both are, one of them is said for good.
 * What is offered comes from `answers/lamp.ts`; every order goes out through the feature. Parts: ui/ledger.
 */
import type { BranchAnswer, SkillCatalog } from '@ronnage/content-schema';
import type { LampCard, LampHalf } from '../../answers/lamp';
import type { Translate } from '../../i18n/translator';
import { skillOf } from '../../skills/catalog';
import { type OwnNumbers, resultLines } from '../../skills/skill-results';
import { skillTooltipLines } from '../../skills/skill-text';
import { itemArt, skillArt } from '../art-icon';
import {
  closeButton,
  focusOn,
  frame,
  h,
  pressesButton,
  setKids,
  setOff,
  stepFocus,
  textButton,
  type KeyUse,
} from '../ledger';
import { CONFIRM_AFTER_MS } from '../npc/dialogue-window';
import '../ledger/ledger.css';
import './lamp.css';

export interface LampWindowOptions {
  readonly t: Translate;
  readonly catalog: SkillCatalog | null;
  /** The numbers of the own character as they are now, for what a button does in its hands. */
  readonly own: () => OwnNumbers | null;
  /** Vector icon of the candle. */
  readonly candleIcon: string;
  /** Fingers have the round button: nothing has to lie on the bar for them. */
  readonly needsBar: () => boolean;
  readonly tryIt: (half: LampHalf) => void;
  readonly answer: (answer: BranchAnswer) => void;
  readonly toBar: (place: string) => void;
  readonly close: () => void;
  /** Tests only. */
  readonly now?: () => number;
}

export interface LampWindow {
  readonly element: HTMLElement;
  update(card: LampCard): void;
  key(event: KeyboardEvent): KeyUse;
  focus(): void;
  /** One of the halves asks whether the answer is meant: `Esc` takes that back first. */
  readonly asks: boolean;
  unask(): void;
}

export function createLampWindow(options: LampWindowOptions): LampWindow {
  const { catalog, t } = options;
  let card: LampCard | null = null;
  let asking: BranchAnswer | null = null;
  const now = options.now ?? (() => performance.now());
  /** The second half of a double tap must not say „Ano, takhle“ to a question nobody has read: it lies where „Odpovědět“ lay. */
  let shownAtMs = now();
  const halves = h('div', 'lamp-halves');
  halves.addEventListener(
    'click',
    (event) => now() - shownAtMs < CONFIRM_AFTER_MS && event.stopImmediatePropagation(),
    { capture: true },
  );
  const foot = h('p', 'lamp-foot', { role: 'status' });
  const element = frame('lamp-window', t('ui.lamp.question'));
  element.setAttribute('data-testid', 'lamp-window');
  element.append(
    h(
      'header',
      'lamp-head',
      {},
      h('h2', 'rl-title', {}, t('ui.lamp.question')),
      closeButton(t('ui.lamp.close'), options.close),
    ),
    halves,
    foot,
  );

  const nameOf = (skillId: string) => t(skillOf(catalog, skillId)?.nameKey ?? skillId);

  const actions = (half: LampHalf, { candle }: LampCard): Node[] => {
    const { answer, reply, tried } = half;
    if (asking === answer) {
      const yes = textButton('primary', () => options.answer(answer), t('ui.lamp.yes'));
      yes.dataset.testid = `lamp-yes-${answer}`;
      return [
        h(
          'p',
          'lamp-half__sure',
          { role: 'alert' },
          t(candle ? 'ui.lamp.sure_candle' : 'ui.lamp.sure'),
        ),
        yes,
        textButton('iron', () => ask(null), t('ui.lamp.not_yet')),
      ];
    }
    const again = textButton(
      'iron',
      () => options.tryIt(half),
      t(tried ? 'ui.lamp.try_again' : 'ui.lamp.try'),
    );
    again.dataset.testid = `lamp-try-${answer}`;
    if (reply === 'later') return [again];
    if (reply === 'own') return [h('p', 'lamp-half__own', {}, t('ui.lamp.own')), again];
    const isPoor = candle !== null && candle.count === 0;
    const say = textButton(
      'iron',
      () => ask(answer),
      t(reply === 'first' ? 'ui.lamp.answer' : 'ui.lamp.answer_other'),
      candle && h('span', 'lamp-candle', {}, itemArt(candle.itemId, options.candleIcon)),
    );
    // Both halves have it: gold is only the one that is meant in the end.
    say.classList.add('lamp-say');
    say.dataset.testid = `lamp-answer-${answer}`;
    setOff(say, isPoor);
    if (isPoor) say.title = t('error.branch_no_candle');
    return [say, again];
  };

  /** A button that comes later: its picture, name and price; what it does is said under the mouse or a resting finger. */
  const later = ({ form, sp }: LampHalf['more'][number]): HTMLElement => {
    const entry = skillOf(catalog, form);
    const picture = h('span', 'lamp-skill__art', { 'aria-hidden': true });
    if (entry) picture.append(skillArt(form, entry.icon, ''));
    const says =
      entry && skillTooltipLines(entry, t, resultLines(entry, options.own(), catalog, t));
    const price = sp === null ? t('ui.branch.learn.learned') : t('ui.lamp.points', { sp });
    return h(
      'li',
      '',
      { title: says?.join('\n') ?? '' },
      picture,
      h('span', '', {}, h('b', '', {}, nameOf(form)), h('small', '', {}, price)),
    );
  };

  const drawing = (half: LampHalf, whole: LampCard): HTMLElement => {
    const { answer, descKey, form, nameKey, offBar, place } = half;
    const entry = skillOf(catalog, form);
    const picture = h('span', 'lamp-skill__art', { 'aria-hidden': true });
    if (entry) picture.append(skillArt(form, entry.icon, '', place));
    const warns = offBar && options.needsBar();
    const put = textButton('iron', () => options.toBar(place), t('ui.lamp.to_bar'));
    put.dataset.testid = `lamp-to-bar-${answer}`;
    return h(
      'section',
      `lamp-half lamp-half--${answer}${whole.halves.some(({ reply }) => reply === 'own') && half.reply === 'own' ? ' is-own' : ''}`,
      { 'data-answer': answer, 'aria-label': t(`ui.branch.${answer}`) },
      h('p', 'lamp-half__say', {}, t(`ui.branch.${answer}`)),
      h('p', 'lamp-half__what', {}, t(`ui.lamp.${answer}_text`)),
      h('h3', 'lamp-half__name', {}, t(nameKey)),
      h('p', 'lamp-half__desc', {}, t(descKey)),
      h(
        'div',
        'lamp-skill',
        {},
        picture,
        h(
          'div',
          '',
          {},
          h('b', '', {}, nameOf(form)),
          h('small', '', {}, t('ui.branch.instead_of', { name: nameOf(place) })),
          h('p', '', {}, entry ? t(entry.descKey) : ''),
        ),
      ),
      half.more.length > 0 &&
        h(
          'div',
          'lamp-more',
          {},
          h('small', '', {}, t('ui.lamp.more')),
          h('ul', '', {}, half.more.map(later)),
        ),
      warns &&
        h(
          'p',
          'lamp-half__warn',
          {},
          h('span', '', {}, t('ui.lamp.off_bar', { name: nameOf(place) })),
          put,
        ),
      h('div', 'lamp-half__actions', {}, ...actions(half, whole)),
    );
  };

  const footText = ({ candle, halves: both }: LampCard): string => {
    if (candle) return t('ui.lamp.candles', { count: candle.count });
    const left = both.filter(({ tried }) => !tried).length;
    if (left > 0) return t('ui.lamp.try_first', { count: left });
    return t('ui.lamp.free');
  };

  /** Rebuilding takes the focus away: it comes back to the same button. */
  const render = () => {
    if (!card) return;
    const whole = card;
    const { activeElement } = document;
    const held =
      activeElement instanceof HTMLElement && element.contains(activeElement)
        ? activeElement.dataset.testid
        : undefined;
    setKids(
      halves,
      whole.halves.map((half) => drawing(half, whole)),
    );
    foot.textContent = footText(whole);
    if (held !== undefined || (activeElement !== null && !activeElement.isConnected)) {
      const same = held && element.querySelector<HTMLElement>(`[data-testid="${held}"]`);
      focusOn(same || element, false);
    }
  };

  function ask(answer: BranchAnswer | null): void {
    const before = asking;
    asking = answer;
    shownAtMs = now();
    render();
    const id = answer === null ? `lamp-answer-${before}` : `lamp-yes-${answer}`;
    focusOn(element.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? element, false);
  }

  /** ← and → go to the first button of the other half. */
  const across = (step: -1 | 1) => {
    const all = [...halves.querySelectorAll<HTMLElement>('.lamp-half')];
    const at = all.findIndex((half) => half.contains(document.activeElement));
    const next =
      all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length];
    focusOn(next?.querySelector<HTMLElement>('.lamp-half__actions button'));
  };

  return {
    element,
    update(next) {
      if (JSON.stringify(next) === JSON.stringify(card)) return;
      card = next;
      // What was asked is answered, or it is no question any more.
      const half = next.halves.find(({ answer }) => answer === asking);
      if (half?.reply === 'own' || half?.reply === 'later') asking = null;
      render();
    },
    key(event) {
      switch (event.key) {
        case 'Tab':
          stepFocus(element, event.shiftKey);
          return 'used';
        case 'ArrowLeft':
        case 'ArrowRight':
          across(event.key === 'ArrowLeft' ? -1 : 1);
          return 'used';
        case 'Enter':
        case ' ':
          return pressesButton(element) ? 'native' : 'used';
        default:
          return 'pass';
      }
    },
    focus: () => focusOn(element, false),
    get asks() {
      return asking !== null;
    },
    unask: () => ask(null),
  };
}
