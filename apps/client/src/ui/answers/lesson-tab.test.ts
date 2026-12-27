/** R3: the tab „Odpověď“ in the real window of the talk, over a fake document: its number, what the three buttons say, what is sent, the keys. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_BRANCH_GUIDE } from '../../answers/answers-fixture';
import { isAffordable, lessonOf } from '../../answers/learn';
import type { LessonOutcome } from '../../answers/lesson-net';
import type { TalkTabPart } from '../../npc/contracts';
import { spell } from '../../quests/quest-fixture';
import { byClass, FakeElement, find, findAll, installFakeDocument } from '../admin/test-dom';
import { createDialogueWindow } from '../npc/dialogue-window';
import { createLessonTab, type LessonTab } from './lesson-tab';

const GUIDE = { ...TEST_BRANCH_GUIDE, question: { quest: 'quest.q', candle: 'item.candle' } };

let nowMs = 0;
beforeEach(() => {
  nowMs = 1000;
  vi.stubGlobal('HTMLOListElement', class {});
  installFakeDocument();
  Object.assign(FakeElement.prototype, {
    scrollIntoView() {},
    matches(this: FakeElement, selector: string) {
      return selector !== '[role="radio"]' && this.tagName === 'BUTTON';
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { document?: unknown }).document;
  for (const name of ['scrollIntoView', 'matches'])
    delete (FakeElement.prototype as unknown as Record<string, unknown>)[name];
});

function setup({ rank = 1, points = 30_000, offered = true } = {}) {
  const now = { rank, points, busy: false };
  const lesson = () =>
    lessonOf(GUIDE, 'class.warden', { answer: 'stay', rank: now.rank }, now.points);
  const did: string[] = [];
  let tab: LessonTab | null = null;
  const part: TalkTabPart = {
    id: 'answer',
    offers: () => true,
    calls: () => (isAffordable(lesson()) ? 'now' : null),
    mount(npcId, host) {
      tab = createLessonTab({
        ...{ t: spell, npcId, host, catalog: null, lesson },
        net: {
          get busy() {
            return now.busy;
          },
          start(asked) {
            did.push(`learn ${asked}`);
            now.busy = true;
            return true;
          },
        },
        learned: () => did.push('learned'),
      });
      return tab;
    },
  };
  const window = createDialogueWindow({
    t: spell,
    person: { id: 'npc.x', nameKey: 'x', role: 'keeper', roleKey: 'role' },
    extension: { rows: () => [], open: () => {} },
    tabs: offered ? [part] : [],
    heard: new Set(),
    choose: () => true,
    close: () => did.push('close'),
    mayFocus: () => true,
    confirms: (code) => code === 'KeyF',
    confirmKey: () => 'F',
    now: () => nowMs,
  });
  const root = window.element as unknown as FakeElement;
  const dialogue = {
    ...{ npcId: 'npc.x', node: 'first', textKey: 'npc_text.x.first' },
    options: [{ id: 'stones', kind: 'goto', textKey: 'about stones' }],
  };
  window.show(dialogue as never, true);
  const key = (code: string) =>
    window.key({ key: code.replace(/^(?:Digit|Key)/u, ''), code, repeat: false } as KeyboardEvent);
  const gold = () => find(root, byClass('rl-btn--primary'));
  return {
    ...{ window, root, now, key, gold },
    did: () => did.splice(0),
    tabs: () => findAll(root, (node) => node.getAttribute('role') === 'tab' && !node.hidden),
    call: () => findAll(root, byClass('dlg-tab__call')).map(({ hidden }) => !hidden),
    open() {
      key('Digit5');
      nowMs += 300;
    },
    states: () =>
      findAll(root, byClass('an-step')).map(({ className, textContent }) => [
        className.replace('an-step is-', ''),
        textContent,
      ]),
    label: () => find(gold(), byClass('rl-btn__label')).textContent,
    note: () => find(root, byClass('an-note')).textContent,
    words: () => find(root, byClass('an-leaf')).textContent,
    answer(outcome: LessonOutcome, next: Partial<typeof now> = {}) {
      Object.assign(now, { busy: false, ...next });
      tab!.settled(outcome);
    },
    refresh: () => tab!.refresh(),
  };
}

describe('the tab of whoever teaches the buttons (R3)', () => {
  it('is the fifth like that of the smith, and lit while the next button can be paid', () => {
    const rich = setup();
    expect(rich.tabs().map((tab) => tab.getAttribute('aria-keyshortcuts'))).toEqual([
      ...['1', '2', '3', '5'],
    ]);
    expect(rich.call()).toEqual([true]);
    // Seen: the light goes.
    rich.open();
    expect(rich.call()).toEqual([false]);
    expect(setup({ points: 10 }).call()).toEqual([false]);
    const other = setup({ offered: false });
    expect(other.tabs()).toHaveLength(3);
    other.key('Digit5');
    expect(findAll(other.root, byClass('an'))).toEqual([]);
  });

  it('shows what is learned, what is next and for how much, and sends only that', () => {
    const it_ = setup();
    it_.open();
    expect(it_.words()).toContain('npc_text.x.answer');
    expect(it_.states()).toEqual([
      ['learned', 'ui.branch.learn.learned'],
      ['next', expect.stringContaining('25000')],
      ['later', expect.stringContaining('50000')],
    ]);
    expect(it_.label()).toContain('skill.come_here.name');
    it_.key('KeyF');
    expect(it_.did()).toEqual(['learn 2']);
    // Nothing moves before the answer, and nothing goes twice.
    expect(it_.states()[1]![0]).toBe('next');
    expect(it_.label()).toBe('ui.branch.learn.working');
    it_.key('KeyF');
    expect(it_.did()).toEqual([]);
  });

  it('the answer brings the next price under the finger, and a quarter of a second it presses nothing', () => {
    const it_ = setup({ points: 90_000 });
    it_.open();
    it_.key('KeyF');
    it_.did();
    it_.answer({ kind: 'done', rank: 2 }, { rank: 2, points: 65_000 });
    expect(it_.did()).toEqual(['learned']);
    expect(it_.note()).toContain('skill.come_here.name');
    expect(it_.states().map(([state]) => state)).toEqual(['learned', 'learned', 'next']);
    it_.key('KeyF');
    expect(it_.did()).toEqual([]);
    nowMs += 300;
    it_.key('KeyF');
    expect(it_.did()).toEqual(['learn 3']);
    it_.answer({ kind: 'done', rank: 3 }, { rank: 3, points: 15_000 });
    expect(it_.label()).toBe('ui.branch.learn.no_more');
    expect(it_.words()).toContain('npc_text.x.answer_all');
    nowMs += 300;
    it_.did();
    it_.key('KeyF');
    expect(it_.did()).toEqual([]);
  });

  it('says how much is missing, and what the server refused', () => {
    const it_ = setup({ points: 24_000 });
    it_.open();
    expect(it_.label()).toBe('ui.branch.learn.missing(1000)');
    expect(it_.gold().getAttribute('aria-disabled')).toBe('true');
    it_.key('KeyF');
    expect(it_.did()).toEqual([]);
    // Points came while she talks.
    it_.now.points = 25_000;
    it_.refresh();
    it_.key('KeyF');
    expect(it_.did()).toEqual(['learn 2']);
    it_.answer({ kind: 'refused', rank: 2, i18nKey: 'why' });
    expect(it_.note()).toBe('why');
    // `Esc` closes nothing inside: the talk is over.
    expect(it_.window.escape()).toBe(false);
  });
});
