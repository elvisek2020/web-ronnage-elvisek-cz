/** V3: the tab „Přezky“ in the real window of the talk, over a fake document: its number, the light on the places, what is sent, the question, the keys. */
import type { BuckleTemperMessage, EquipSlotName } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testBuckles } from '../../buckles/buckles-fixture';
import type { OwnSteps } from '../../buckles/buckle-model';
import type { BuckleOutcome } from '../../buckles/buckle-net';
import type { TalkTabPart } from '../../npc/contracts';
import { spell } from '../../quests/quest-fixture';
import { byClass, FakeElement, find, findAll, installFakeDocument } from '../admin/test-dom';
import { createDialogueWindow } from '../npc/dialogue-window';
import { createBuckleTab, type BuckleTab } from './buckle-tab';

let nowMs = 0;
beforeEach(() => {
  nowMs = 1000;
  vi.stubGlobal('HTMLOListElement', class {});
  installFakeDocument();
  Object.assign(FakeElement.prototype, {
    scrollIntoView() {},
    matches(this: FakeElement, selector: string) {
      const role = this.getAttribute('role');
      if (selector === '[role="radio"]') return role === 'radio';
      return this.tagName === 'BUTTON' && role !== 'option';
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { document?: unknown }).document;
  for (const name of ['scrollIntoView', 'matches'])
    delete (FakeElement.prototype as unknown as Record<string, unknown>)[name];
});

interface Setup {
  gold?: number;
  grains?: number;
  level?: number;
  steps?: OwnSteps | null;
  /** False = somebody who tempers nothing. */
  offered?: boolean;
}
function setup({ gold = 500, grains = 9, level = 5, steps = {}, offered = true }: Setup = {}) {
  const now = { gold, grains, level, steps, busy: false };
  const sent: BuckleTemperMessage[] = [];
  const did: string[] = [];
  let tab: BuckleTab | null = null;
  const part: TalkTabPart = {
    id: 'buckles',
    offers: () => true,
    mount(npcId, host) {
      tab = createBuckleTab({
        t: spell,
        npcId,
        host,
        rules: testBuckles(),
        classId: 'class.trace',
        items: null,
        bag: {
          get currency() {
            return now.gold;
          },
          entries: () => [
            { slot: 'bag:0', itemId: 'item.pelt', instanceId: 'a', qty: now.grains },
            { slot: 'bag:1', itemId: 'item.other', instanceId: 'b', qty: 7 },
          ],
          equipped: () => undefined,
          subscribe: () => () => did.push('bag let go'),
        },
        level: () => now.level,
        steps: () => now.steps,
        net: {
          get busy() {
            return now.busy;
          },
          start(request) {
            sent.push(request);
            now.busy = true;
            return true;
          },
        },
        confirmShare: 0.5,
        tempered: () => did.push('tempered'),
      });
      return tab;
    },
  };
  const window = createDialogueWindow({
    t: spell,
    person: { id: 'npc.x', nameKey: 'x', role: 'weaponsmith', roleKey: 'role' },
    extension: { rows: () => [], open: () => {} },
    tabs: offered ? [part] : [],
    heard: new Set(),
    choose: (id) => did.push(`choose ${id}`) > 0,
    close: () => did.push('close'),
    mayFocus: () => true,
    confirms: (code) => code === 'KeyF' || code === 'Space',
    confirmKey: () => 'F',
    now: () => nowMs,
  });
  const root = window.element as unknown as FakeElement;
  const dialogue = {
    npcId: 'npc.x',
    node: 'first',
    textKey: 'npc_text.x.first',
    options: [
      { id: 'shop', kind: 'shop', textKey: 'wares' },
      { id: 'gear', kind: 'goto', textKey: 'about gear' },
    ],
  };
  window.show(dialogue as never, true);
  const key = (code: string, name = code.replace(/^(?:Digit|Key)/u, '')) =>
    window.key({ key: code === 'Space' ? ' ' : name, code, repeat: false } as KeyboardEvent);
  const gold_ = () => find(root, byClass('rl-btn--primary'));
  const place = (slot: EquipSlotName) => find(root, (node) => node.dataset.place === slot);
  return {
    ...{ window, root, dialogue, now, sent, key, place },
    did: () => did.splice(0),
    tabs: () => findAll(root, (node) => node.getAttribute('role') === 'tab' && !node.hidden),
    open() {
      key('Digit5');
      nowMs += 300;
      did.splice(0);
    },
    chosen: () =>
      findAll(root, (node) => node.getAttribute('aria-checked') === 'true').map(
        ({ dataset }) => dataset.place,
      ),
    gold: gold_,
    label: () => find(gold_(), byClass('rl-btn__label')).textContent,
    note: () => find(root, byClass('bk-note')).textContent,
    answer(outcome: BuckleOutcome, next: OwnSteps = now.steps ?? {}) {
      Object.assign(now, { busy: false, steps: next });
      tab!.settled(outcome);
    },
    refresh: () => tab!.refresh(),
  };
}
const focused = () => document.activeElement as unknown as FakeElement;

describe('the fifth tab (V3)', () => {
  it('stands behind the others with its own number; nobody else has it, and no 4 either', () => {
    const smith = setup();
    expect(smith.tabs().map(({ dataset }) => dataset.tab)).toEqual([
      ...['quests', 'shop', 'ask', 'buckles'],
    ]);
    expect(smith.tabs().map((tab) => tab.getAttribute('aria-keyshortcuts'))).toEqual([
      ...['1', '2', '3', '5'],
    ]);
    const other = setup({ offered: false });
    const all = findAll(other.root, (node) => node.getAttribute('role') === 'tab');
    expect(all.map(({ dataset }) => dataset.tab)).toEqual(['quests', 'shop', 'ask', 'chest']);
    expect(other.root.classList.contains('is-keeper')).toBe(false);
    expect([other.key('Digit5'), other.root.dataset.tab]).toEqual(['used', 'shop']);
  });

  it('a talk never begins on it, and it opens nothing at the server', () => {
    const talk = setup();
    expect(talk.root.dataset.tab).toBe('shop');
    talk.key('Digit5');
    expect([talk.root.dataset.tab, talk.did(), talk.sent]).toEqual(['buckles', [], []]);
    expect(find(talk.root, byClass('dlg-text')).textContent).toBe('npc_text.x.buckles');
  });

  it('4 does nothing there; another number leads away and back, and the place is let go', () => {
    const talk = setup();
    talk.open();
    talk.key('Digit4');
    expect(talk.root.dataset.tab).toBe('buckles');
    talk.key('Digit3');
    expect([talk.root.dataset.tab, talk.did()]).toEqual(['ask', ['bag let go']]);
    expect(findAll(talk.root, byClass('bk'))).toEqual([]);
    // The words of the person are on the leaf again.
    expect(find(talk.root, byClass('dlg-text')).textContent).toContain('npc_text.x');
  });

  it('the same node again leaves it; a new talk and the end take it down', () => {
    const talk = setup();
    talk.open();
    talk.window.show(talk.dialogue as never, true);
    expect(talk.root.dataset.tab).toBe('buckles');
    talk.window.show(
      { ...talk.dialogue, node: 'anew', textKey: 'npc_text.x.again' } as never,
      true,
    );
    expect([talk.root.dataset.tab, talk.did()]).toEqual(['shop', ['bag let go']]);
    talk.open();
    talk.window.destroy();
    expect(talk.did()).toEqual(['bag let go']);
  });
});

describe('seven places', () => {
  it('as in the window „Postava“, each with its step, what the next adds and one price', () => {
    const talk = setup({ steps: { head: 2, feet: 3 } });
    talk.open();
    const places = findAll(talk.root, (node) => node.getAttribute('role') === 'radio');
    expect(places.map(({ dataset }) => dataset.place)).toEqual([
      ...['head', 'chest', 'hands', 'right_hand', 'legs', 'feet', 'left_hand'],
    ]);
    const lit = (slot: EquipSlotName) => findAll(talk.place(slot), byClass('is-on')).length;
    expect((['head', 'feet', 'chest'] as const).map(lit)).toEqual([2, 3, 0]);
    expect(talk.place('head').getAttribute('aria-label')).toContain('ui.buckles.next_step(III,');
    expect(find(talk.place('feet'), byClass('bk-place__price')).textContent).toBe(
      'ui.buckles.whole',
    );
    expect(places.some((node) => node.disabled || node.hasAttribute('disabled'))).toBe(false);
  });

  it('arrows walk over them as over the figure, only one can be reached with Tab', () => {
    const talk = setup();
    talk.open();
    expect([talk.chosen(), focused().dataset.place]).toEqual([['right_hand'], 'right_hand']);
    talk.key('ArrowRight');
    expect(talk.chosen()).toEqual(['left_hand']);
    talk.key('ArrowUp');
    expect([talk.chosen(), focused().dataset.place]).toEqual([['feet'], 'feet']);
    talk.key('Home');
    expect(talk.chosen()).toEqual(['head']);
    const reachable = findAll(
      talk.root,
      (node) => node.dataset.place !== undefined && (node as unknown as HTMLElement).tabIndex === 0,
    );
    expect(reachable.map(({ dataset }) => dataset.place)).toEqual(['head']);
  });
});

describe('the button', () => {
  it('F sends the next step of the chosen place with the price that was seen, once', () => {
    const talk = setup({ steps: { right_hand: 1 } });
    talk.open();
    talk.place('right_hand').click();
    nowMs += 300;
    expect(talk.label()).toBe('ui.buckles.temper(II)');
    talk.key('KeyF');
    talk.key('KeyF');
    expect(talk.sent).toEqual([{ slot: 'right_hand', step: 2, total: 60 }]);
    expect([talk.label(), talk.gold().getAttribute('aria-disabled')]).toEqual([
      ...['ui.buckles.working', 'true'],
    ]);
    // Nothing is shown before the answer, and nothing else can be chosen meanwhile.
    expect(findAll(talk.place('right_hand'), byClass('is-on'))).toHaveLength(1);
    talk.key('ArrowUp');
    expect(talk.chosen()).toEqual(['right_hand']);
  });

  it('not with the press that opened the tab, nor with the second half of a double press after the answer', () => {
    const talk = setup();
    talk.key('Digit5');
    talk.key('KeyF');
    expect(talk.sent).toEqual([]);
    nowMs += 300;
    talk.key('Space');
    const [request] = talk.sent;
    nowMs += 100;
    talk.answer({ kind: 'done', request: request! }, { right_hand: 1 });
    talk.key('Space');
    expect(talk.sent).toHaveLength(1);
    expect(talk.did()).toEqual(['tempered']);
    expect(talk.note()).toContain('ui.buckles.tempered(I,');
    expect(findAll(talk.place('right_hand'), byClass('is-on'))).toHaveLength(1);
    nowMs += 300;
    talk.key('Space');
    expect(talk.sent.at(-1)).toMatchObject({ step: 2, total: 60 });
  });

  it.each([
    ['too low a level', { level: 4 }, 'error.buckles.level_too_low(5)'],
    ['no gold', { gold: 5 }, 'error.buckles.not_enough_gold(15)'],
    ['no grain', { grains: 0 }, 'error.buckles.not_enough_grains(1)'],
    ['the server says nothing about buckles', { steps: null }, 'error.buckles.unavailable'],
  ])('%s: the reason is its label, nothing is sent', (_, over, label) => {
    const talk = setup(over);
    talk.open();
    talk.key('KeyF');
    expect([talk.label(), talk.sent]).toEqual([label, []]);
    expect(talk.gold().getAttribute('aria-disabled')).toBe('true');
    expect(talk.gold().disabled || talk.gold().hasAttribute('disabled')).toBe(false);
  });

  it('a buckle with every step cannot be pressed', () => {
    const talk = setup({ steps: { right_hand: 3 } });
    talk.open();
    talk.key('ArrowLeft');
    talk.key('End');
    talk.key('ArrowLeft');
    expect(talk.chosen()).toEqual(['right_hand']);
    expect(talk.label()).toBe('ui.buckles.full');
  });

  it('a refusal is said under the places and the same press works again', () => {
    const talk = setup();
    talk.open();
    talk.key('KeyF');
    talk.answer({
      kind: 'refused',
      request: talk.sent[0]!,
      i18nKey: 'why',
      params: { missing: 2 },
    });
    expect([talk.note(), talk.did()]).toEqual(['why(2)', []]);
    nowMs += 300;
    talk.key('KeyF');
    expect(talk.sent).toHaveLength(2);
    // The answer was lost, and then the server says that the step is there after all.
    talk.answer({ kind: 'refused', request: talk.sent[1]!, i18nKey: 'lost' });
    expect(talk.note()).toBe('lost');
    talk.now.steps = { right_hand: 1 };
    talk.refresh();
    expect(talk.note()).toContain('ui.buckles.sum');
  });
});

describe('a price above half of the purse', () => {
  const rich = { steps: { right_hand: 2 } as OwnSteps, gold: 500 };

  it('asks once; the safe answer has the focus, F takes that one', () => {
    const talk = setup(rich);
    talk.open();
    talk.key('ArrowUp');
    talk.key('ArrowDown');
    // The least tempered one was lit first.
    talk.key('End');
    talk.key('ArrowLeft');
    expect(talk.chosen()).toEqual(['right_hand']);
    nowMs += 300;
    talk.key('KeyF');
    expect([talk.sent, talk.note(), talk.label()]).toEqual([
      ...[[], 'ui.buckles.question', 'ui.buckles.confirm'],
    ]);
    expect(focused().textContent).toBe('ui.buckles.cancel');
    nowMs += 300;
    talk.key('KeyF');
    expect([talk.sent, talk.label()]).toEqual([[], 'ui.buckles.temper(III)']);
    nowMs += 300;
    talk.key('KeyF');
    talk.key('ArrowRight');
    expect(focused()).toBe(talk.gold());
    nowMs += 300;
    talk.key('KeyF');
    expect(talk.sent).toEqual([{ slot: 'right_hand', step: 3, total: 300 }]);
  });

  it('Esc takes only the question away, the next one ends the talk; another place forgets it', () => {
    const talk = setup(rich);
    talk.open();
    talk.key('End');
    talk.key('ArrowLeft');
    nowMs += 300;
    talk.key('KeyF');
    expect([talk.window.escape(), talk.note()]).toEqual([
      true,
      expect.not.stringContaining('question'),
    ]);
    expect(talk.window.escape()).toBe(false);
    nowMs += 300;
    talk.key('KeyF');
    talk.place('chest').click();
    expect(talk.note()).not.toContain('question');
  });

  it('half of it or less goes at once, and what can no longer be paid is not asked about', () => {
    const talk = setup({ ...rich, gold: 600 });
    talk.open();
    talk.place('right_hand').click();
    nowMs += 300;
    talk.key('KeyF');
    expect(talk.sent).toHaveLength(1);
    const poor = setup(rich);
    poor.open();
    poor.place('right_hand').click();
    nowMs += 300;
    poor.key('KeyF');
    poor.now.gold = 10;
    poor.refresh();
    expect([poor.note(), poor.label()]).toEqual([
      expect.not.stringContaining('question'),
      'error.buckles.not_enough_gold(290)',
    ]);
  });
});
