/** R3: the tab „Odpověď“ in the real window of the talk, over a fake document: its number, what the three buttons say, what is sent, the keys. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_BRANCH_GUIDE, withDeeper } from '../../answers/answers-fixture';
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

/** `open` = how many ranks players can learn (P6). */
function setup({ rank = 1, points = 30_000, offered = true, open = 0, level = 23 } = {}) {
  const now = { rank, points, level, busy: false };
  const guide = open === 0 ? GUIDE : withDeeper(GUIDE, open);
  const lesson = () =>
    lessonOf(guide, 'class.warden', { answer: 'stay', rank: now.rank }, now.points, now.level);
  const did: string[] = [];
  let tab: LessonTab | null = null;
  const part: TalkTabPart = {
    id: 'answer',
    offers: () => true,
    calls: () => (isAffordable(lesson()) ? 'now' : null),
    mount(npcId, host) {
      tab = createLessonTab({
        ...{ t: spell, npcId, host, catalog: null, lesson, own: () => null },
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
    rules: () =>
      findAll(root, byClass('an-rule')).map(({ className, textContent }) => [
        className.replace('an-rule is-', ''),
        textContent,
      ]),
    /** „Bez téhle odpovědi“ under the names. */
    before: () => findAll(root, (node) => node.tagName === 'SMALL').length,
    titles: () => findAll(root, byClass('an-button')).map((node) => node.getAttribute('title')),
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

describe('P6: the rules behind the buttons', () => {
  it('asleep the tab says today’s words, whatever somebody bought before', () => {
    for (const rank of [1, 3, 5]) {
      const [now, before] = [setup({ rank, open: 3 }), setup({ rank })];
      for (const one of [now, before]) one.open();
      expect(now.root.textContent).toBe(before.root.textContent);
      expect([now.rules(), now.before()]).toEqual([[], 3]);
    }
  });

  it('open every button has a second line, and what it was before is in the tooltip', () => {
    const it_ = setup({ open: 6 });
    it_.open();
    expect(it_.before()).toBe(0);
    expect(it_.titles()).toHaveLength(3);
    expect(it_.rules().map(([state]) => state)).toEqual(['later', 'later', 'later']);
    expect(it_.rules()[0]![1]).toContain('branch.wall.rank_4.name');
    expect(it_.rules()[0]![1]).toContain('30000');
    expect(it_.words()).toContain('npc_text.x.answer');
    // Only one is open.
    const one = setup({ open: 4 });
    one.open();
    expect(one.rules()).toHaveLength(1);
  });

  it('teaches the rule by its name, the buttons of it stay learned', () => {
    const it_ = setup({ open: 6, rank: 3, points: 90_000 });
    it_.open();
    expect(it_.words()).toContain('npc_text.x.answer_deeper');
    expect(it_.label()).toContain('branch.wall.rank_4.name');
    it_.key('KeyF');
    expect(it_.did()).toEqual(['learn 4']);
    it_.answer({ kind: 'done', rank: 4 }, { rank: 4, points: 60_000 });
    expect(it_.note()).toContain('branch.wall.rank_4.name');
    expect(it_.rules().map(([state]) => state)).toEqual(['learned is-fresh', 'next', 'later']);
    expect(it_.label()).toContain('branch.wall.rank_5.name');
  });

  it('a level that is missing is said on the line and on the button, and nothing is sent', () => {
    const it_ = setup({ open: 6, rank: 4, points: 90_000, level: 21 });
    it_.open();
    expect(it_.rules()[1]![1]).toContain('ui.branch.learn.from_level(22)');
    expect(it_.label()).toBe('ui.branch.learn.level_missing(22)');
    it_.key('KeyF');
    expect(it_.did()).toEqual([]);
    it_.now.level = 22;
    it_.refresh();
    it_.key('KeyF');
    expect(it_.did()).toEqual(['learn 5']);
  });

  it('after the last one that is all; with a part of them open there is more to come', () => {
    const all = setup({ open: 6, rank: 6 });
    all.open();
    expect(all.label()).toBe('ui.branch.learn.all');
    expect(all.words()).toContain('npc_text.x.answer_deeper_all');
    const part = setup({ open: 4, rank: 4 });
    part.open();
    expect(part.label()).toBe('ui.branch.learn.no_more');
    expect(part.words()).toContain('npc_text.x.answer_all');
  });
});
