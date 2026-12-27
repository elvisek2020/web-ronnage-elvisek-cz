/**
 * R3 (docs/modules/client-answers.md „Záložka Odpověď“, ADR 0093, addendum): the tab „Odpověď“ of the talk with whoever teaches the buttons of an answer.
 * Her words on the leaf, under them the three buttons with what each does, what it was before and what it costs, and one gold button for the next one that
 * says why it cannot be pressed. Everything is what the server said last (`Lesson`); while a button is asked for nothing changes.
 *
 * A button has a list of steps with one entry today: ranks that add a rule to a button one has already (P6) become its second entry.
 */
import '../quests/quest-page.css';
import './lesson-tab.css';
import type { SkillCatalog } from '@ronnage/content-schema';
import type { Lesson, LessonButton } from '../../answers/learn';
import type { LessonNet, LessonOutcome } from '../../answers/lesson-net';
import type { Translate } from '../../i18n/translator';
import type { TalkTabContent, TalkTabHost } from '../../npc/contracts';
import { skillOf } from '../../skills/catalog';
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
  let fresh: string | null = null;
  let drawn = '';

  const nameOf = (skillId: string) => t(skillOf(catalog, skillId)?.nameKey ?? `${skillId}.name`);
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
  const row = (one: LessonButton): HTMLElement => {
    const entry = skillOf(catalog, one.form);
    const picture = h('span', 'an-button__art', { 'aria-hidden': true });
    if (entry) picture.append(skillArt(one.form, entry.icon, '', one.place));
    return h(
      'li',
      `an-button is-${one.state}${one.form === fresh ? ' is-fresh' : ''}`,
      { title: entry && skillTooltipLines(entry, t).join('\n'), 'data-form': one.form },
      picture,
      h(
        'div',
        'an-button__text',
        {},
        h('b', '', {}, nameOf(one.form)),
        h('small', '', {}, t('ui.branch.instead_of', { name: nameOf(one.place) })),
        entry && h('p', '', {}, bindShort(t(entry.descKey))),
      ),
      h('ul', 'an-button__steps', {}, step(one)),
    );
  };

  function press(): void {
    const next = lesson?.next;
    if (net.busy || !next || next.missing > 0) return;
    fresh = null;
    note = net.start(next.rank) ? null : { text: t('error.branch_busy'), bad: true };
    draw();
    host.focus(gold.element);
  }

  function drawButton({ next }: Lesson): void {
    if (net.busy) gold.set({ text: t('ui.branch.learn.working'), busy: true });
    else if (!next) gold.set({ text: t('ui.branch.learn.no_more'), off: true });
    else if (next.missing > 0)
      gold.set({ text: t('ui.branch.learn.missing', { sp: next.missing }), off: true });
    else
      gold.set({
        text: t('ui.branch.learn.learn', { name: nameOf(next.form) }),
        more: h('span', '', {}, pointsText(next.sp)),
      });
  }

  function draw(): void {
    lesson = options.lesson() ?? lesson;
    if (!lesson) return;
    const { answer, buttons, nameKey, next, points } = lesson;
    // Built again only when something is another: a picture that is built again would flash.
    const now = JSON.stringify([answer, buttons, fresh]);
    if (now !== drawn) {
      drawn = now;
      element.dataset.answer = answer;
      setText(
        title,
        t('ui.branch.learn.title', { name: t(nameKey), say: t(`ui.branch.${answer}`) }),
      );
      const words = t(`npc_text.${person}.${next ? 'answer' : 'answer_all'}`);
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
        fresh = options.lesson()?.buttons[outcome.rank - 1]?.form ?? null;
        const text = fresh === null ? '' : t('ui.branch.learn.done', { name: nameOf(fresh) });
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
