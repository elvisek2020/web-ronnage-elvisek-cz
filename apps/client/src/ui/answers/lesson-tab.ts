/**
 * R3 (docs/modules/client-answers.md „Záložka Odpověď“, ADR 0093, addendum): the tab „Odpověď“ of the talk with whoever teaches the buttons of an answer.
 * Her words on the leaf, under them the three buttons with what each does, what it was before and what it costs, and one gold button for the next one that
 * says why it cannot be pressed. Everything is what the server said last (`Lesson`); while a button is asked for nothing changes.
 *
 * P6 (docs/milestones/P6.md): once ranks behind the buttons are open every button has a second line, the rule it can be taught. „Bez téhle odpovědi“ goes
 * to the tooltip then: it is the line that makes the room, so that nothing scrolls on a tablet.
 */
import '../quests/quest-page.css';
import './lesson-tab.css';
import type { SkillCatalog } from '@ronnage/content-schema';
import {
  isAffordable,
  knowsAll,
  type Lesson,
  type LessonButton,
  type LessonRule,
  nextRuleOf,
  wordsOf,
} from '../../answers/learn';
import type { LessonNet, LessonOutcome } from '../../answers/lesson-net';
import type { Translate } from '../../i18n/translator';
import type { TalkTabContent, TalkTabHost } from '../../npc/contracts';
import { skillOf } from '../../skills/catalog';
import { ruleLines } from '../../skills/rule-text';
import { type OwnNumbers, resultLines } from '../../skills/skill-results';
import { skillTooltipLines } from '../../skills/skill-text';
import { skillArt } from '../art-icon';
import {
  bindShort,
  h,
  paper,
  pressesButton,
  primaryButton,
  scrollFade,
  setKids,
  setText,
} from '../ledger';
import { spoken } from '../npc/spoken';

/** How far an arrow moves the buttons where they do not fit (px). */
const SCROLL_PX = 60;

export interface LessonTabOptions {
  readonly t: Translate;
  readonly npcId: string;
  readonly host: TalkTabHost;
  readonly catalog: SkillCatalog | null;
  /** The numbers of the own character as they are now, for what a button does in its hands. */
  readonly own: () => OwnNumbers | null;
  /** Null = the server says nothing about an answer (any more): the last picture stays. */
  readonly lesson: () => Lesson | null;
  readonly net: Pick<LessonNet, 'start' | 'busy'>;
  /** The button is learned: a sound, a nod. */
  readonly learned: () => void;
}

export interface LessonTab extends TalkTabContent {
  /** The answer or the points changed. */
  refresh(): void;
  settled(outcome: LessonOutcome): void;
}

export function createLessonTab(options: LessonTabOptions): LessonTab {
  const { t, catalog, host, net } = options;
  const [, person = ''] = options.npcId.split('.');
  let lesson: Lesson | null = null;
  /** In place of „Co už umíš, ti zůstane“, until something is asked again. */
  let note: { readonly text: string; readonly bad: boolean } | null = null;
  /** The rank that was learned just now. */
  let fresh: number | null = null;
  let drawn = '';

  const nameOf = (skillId: string) => t(skillOf(catalog, skillId)?.nameKey ?? `${skillId}.name`);
  /** What a rank is called: the button, or the rule behind it. */
  const rankName = ({ buttons, deeper }: Lesson, rank: number): string => {
    const button = buttons[rank - 1];
    const rule = deeper.find((one) => one.rank === rank);
    return button ? nameOf(button.form) : rule ? t(rule.nameKey) : '';
  };
  const pointsText = (sp: number) => t('ui.lamp.points', { sp });

  const leaf = h('div', 'an-leaf');
  const title = h('h3', 'an-title');
  const purse = h('p', 'an-purse');
  const list = h('ol', 'an-buttons', { 'aria-label': t('ui.branch.learn.buttons') });
  const fade = scrollFade(list);
  const gold = primaryButton(host.confirmKey(), () => press());
  const said = h('span', 'an-note', { role: 'status' });
  const element = h(
    'div',
    'an',
    {},
    leaf,
    h('div', 'an-head', {}, title, purse),
    list,
    h('div', 'dlg-actions an-actions', {}, gold.element, said),
  );

  const step = ({ sp, state }: LessonButton): HTMLElement =>
    h(
      'li',
      `an-step is-${state}`,
      {},
      h('b', '', {}, t(`ui.branch.learn.${state}`)),
      state !== 'learned' && sp !== null && h('span', '', {}, pointsText(sp)),
    );
  /** P6: „Nabitá Opora  Když Opora hodně zadrží…  Od úrovně 21 · 30 000 bodů“. */
  const ruleLine = (one: LessonRule): HTMLElement => {
    const { fromLevel, rank, sp, state } = one;
    const when =
      fromLevel === null
        ? t(`ui.branch.learn.${state}`)
        : t('ui.branch.learn.from_level', { level: fromLevel });
    return h(
      'div',
      `an-rule is-${state}${rank === fresh ? ' is-fresh' : ''}`,
      { title: ruleLines(wordsOf(one), t).join('\n'), 'data-rank': rank },
      h('span', 'an-rule__spark', { 'aria-hidden': true }),
      h('p', 'an-rule__text', {}, h('b', '', {}, t(one.nameKey)), ' ', bindShort(t(one.descKey))),
      h(
        'p',
        `an-step is-${state}`,
        {},
        h('b', '', {}, when),
        state !== 'learned' && h('span', '', {}, pointsText(sp)),
      ),
    );
  };
  const row = (one: LessonButton, _: number, all: readonly LessonButton[]): HTMLElement => {
    const deeper = lesson?.deeper ?? [];
    const rule = deeper.find(({ rank }) => rank === one.rank + all.length);
    const before = t('ui.branch.instead_of', { name: nameOf(one.place) });
    const entry = skillOf(catalog, one.form);
    const picture = h('span', 'an-button__art', { 'aria-hidden': true });
    if (entry) picture.append(skillArt(one.form, entry.icon, '', one.place));
    return h(
      'li',
      `an-button is-${one.state}${one.rank === fresh ? ' is-fresh' : ''}${rule ? ' has-rule' : ''}`,
      {
        title:
          entry &&
          [
            ...skillTooltipLines(entry, t, resultLines(entry, options.own(), catalog, t)),
            ...(deeper.length > 0 ? [before] : []),
          ].join('\n'),
        'data-form': one.form,
      },
      picture,
      h(
        'div',
        'an-button__text',
        {},
        h('b', '', {}, nameOf(one.form)),
        rule && ' ',
        deeper.length === 0 && h('small', '', {}, before),
        entry && h('p', '', {}, bindShort(t(entry.descKey))),
      ),
      h('ul', 'an-button__steps', {}, step(one)),
      rule && ruleLine(rule),
    );
  };

  function press(): void {
    const next = lesson?.next;
    if (net.busy || !next || !isAffordable(lesson)) return;
    fresh = null;
    note = net.start(next.rank) ? null : { text: t('error.branch_busy'), bad: true };
    draw();
    host.focus(gold.element);
  }

  function drawButton(now: Lesson): void {
    const { next } = now;
    if (net.busy) gold.set({ text: t('ui.branch.learn.working'), busy: true });
    else if (!next)
      gold.set({ text: t(`ui.branch.learn.${knowsAll(now) ? 'all' : 'no_more'}`), off: true });
    else if (next.fromLevel !== null)
      gold.set({ text: t('ui.branch.learn.level_missing', { level: next.fromLevel }), off: true });
    else if (next.missing > 0)
      gold.set({ text: t('ui.branch.learn.missing', { sp: next.missing }), off: true });
    else
      gold.set({
        text: t('ui.branch.learn.learn', { name: rankName(now, next.rank) }),
        more: h('span', '', {}, pointsText(next.sp)),
      });
  }

  function draw(): void {
    lesson = options.lesson() ?? lesson;
    if (!lesson) return;
    const { answer, buttons, deeper, nameKey, next, points } = lesson;
    // Built again only when something is another: a picture that is built again would flash.
    const now = JSON.stringify([answer, buttons, deeper, fresh]);
    if (now !== drawn) {
      drawn = now;
      element.dataset.answer = answer;
      setText(
        title,
        t('ui.branch.learn.title', { name: t(nameKey), say: t(`ui.branch.${answer}`) }),
      );
      const says = nextRuleOf(lesson)
        ? 'answer_deeper'
        : knowsAll(lesson)
          ? 'answer_deeper_all'
          : next
            ? 'answer'
            : 'answer_all';
      const words = t(`npc_text.${person}.${says}`);
      setKids(leaf, paper('dlg-paper dlg-paper--say', spoken(bindShort(words))));
      setKids(list, buttons.map(row));
    }
    setText(purse, points === null ? '' : t('ui.branch.learn.have', { sp: points }));
    drawButton(lesson);
    setText(said, bindShort(note?.text ?? t('ui.branch.learn.keeps')));
    said.classList.toggle('is-bad', note?.bad === true);
    said.classList.toggle('is-quiet', note === null);
    fade();
    // Once it stands in the window and has its size.
    globalThis.requestAnimationFrame?.(fade);
  }
  draw();

  return {
    element,
    refresh: draw,
    settled(outcome) {
      // The next button lies under the finger now.
      host.changed();
      if (outcome.kind === 'done') {
        const now = options.lesson();
        const name = now ? rankName(now, outcome.rank) : '';
        fresh = name === '' ? null : outcome.rank;
        const text = name === '' ? '' : t('ui.branch.learn.done', { name });
        note = { text, bad: false };
        options.learned();
      } else note = { text: t(outcome.i18nKey), bad: true };
      draw();
    },
    keys(event) {
      if (event.key === 'Enter') {
        if (pressesButton(element)) return false;
        gold.element.click();
        return true;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false;
      list.scrollBy({ top: event.key === 'ArrowDown' ? SCROLL_PX : -SCROLL_PX });
      return true;
    },
    escape: () => false,
    focus: () => host.focus(gold.element),
    destroy() {},
  };
}
