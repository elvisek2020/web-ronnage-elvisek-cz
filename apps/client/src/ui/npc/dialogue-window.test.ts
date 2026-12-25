/**
 * The dialogue window over a fake document: the tabs of M4.20, the light, and the key that talks and answers (M4.16:
 * once per press and never with the press that opened the talk).
 */
import type { NpcDialogueMessage } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DialogueHost, DialogueRow, QuestGroup, QuestPlace } from '../../npc/contracts';
import { heardKey } from '../../npc/dialogue-model';
import { spell } from '../../quests/quest-fixture';
import { byClass, FakeElement, find, findAll, installFakeDocument } from '../admin/test-dom';
import { createDialogueWindow } from './dialogue-window';

const SHOP = { id: 'shop', kind: 'shop', textKey: 'show me' };
const GEAR = { id: 'gear', kind: 'goto', textKey: 'about gear' };
const ROAD = { id: 'road', kind: 'goto', textKey: 'about roads' };
const CHEST = { id: 'chest', kind: 'chest', textKey: 'chests' };
const BYE = { id: 'bye', kind: 'end', textKey: 'bye' };
const HUB = [SHOP, GEAR, ROAD, BYE];

const MARKS = { hand_in: 'ready', take: 'side', running: 'active', locked: 'soon' } as const;
const quest = (id: string, group: QuestGroup, place: QuestPlace = 'take'): DialogueRow => ({
  ...{ id, group, place, text: id, state: `${place}!`, mark: MARKS[place] },
});
const QUESTS = [
  quest('daily', 'contracts'),
  quest('later', 'side', 'locked'),
  quest('done', 'side', 'hand_in'),
  quest('chapter', 'story'),
  quest('runs', 'contracts', 'running'),
];

/** What the person says to somebody known; the greeting before it is the key of its text. */
const AGAIN = 'You again.';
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
  for (const name of ['scrollIntoView', 'matches']) {
    delete (FakeElement.prototype as unknown as Record<string, unknown>)[name];
  }
});

interface Talk {
  quests?: DialogueRow[];
  options?: typeof HUB;
  /** False = the player writes into the chat. */
  mayFocus?: boolean;
  confirmKey?: () => string | null;
}
function setup({ quests = [], options = HUB, mayFocus = true, confirmKey = () => 'F' }: Talk = {}) {
  let rows = quests;
  const heard = new Set<string>();
  /** False = the last choice is not answered yet, nothing is sent. */
  let answers = true;
  const did: string[] = [];
  let host!: DialogueHost;
  const window = createDialogueWindow({
    t: (key, params) => (key === 'npc_text.x.again' ? AGAIN : spell(key, params)),
    person: { id: 'npc.x', nameKey: 'x', role: 'keeper', roleKey: 'role' },
    extension: {
      rows: () => rows,
      open: (id) => did.push(`open ${id}`),
      attach(_npcId, given) {
        host = given;
        return () => {};
      },
    },
    heard,
    choose(id) {
      did.push(`choose ${id}`);
      if (!answers) return false;
      heard.add(heardKey('npc.x', id));
      return true;
    },
    close: () => did.push('close'),
    mayFocus: () => mayFocus,
    confirms: (code) => code === 'KeyF' || code === 'Space',
    confirmKey,
    now: () => nowMs,
  });
  const root = window.element as unknown as FakeElement;
  const show = (node = 'first', over: Partial<NpcDialogueMessage> = {}) =>
    window.show(
      { npcId: 'npc.x', node, textKey: `npc_text.x.${node}`, options, ...over } as never,
      mayFocus,
    );
  show();
  const key = (code: string, repeat = false) =>
    window.key({
      key: code === 'Space' ? ' ' : code.replace(/^(?:Digit|Key)/u, ''),
      code,
      repeat,
    } as KeyboardEvent);
  const texts = (name: string) => findAll(root, byClass(name)).map((node) => node.textContent);
  /** Those that can be seen. */
  const tabs = () => findAll(root, (node) => node.getAttribute('role') === 'tab' && !node.hidden);
  return {
    window,
    root,
    host,
    show,
    key,
    texts,
    tabs,
    /** Nothing more is sent until the answer comes. */
    block: (on: boolean) => (answers = !on),
    /** What the player did, since the last look. */
    did: () => did.splice(0),
    /** The quests changed, as after an answer of the server. */
    become: (next: DialogueRow[]) => {
      rows = next;
      host.refresh();
    },
    tab: () => tabs().find((tab) => tab.getAttribute('aria-selected') === 'true')?.dataset.tab,
    rows: () => findAll(root, byClass('rl-choice')).map((row) => row.dataset.row),
    lit: () => findAll(root, byClass('is-lit')).map((row) => row.dataset.row),
    leaf: () => texts('dlg-text').join(),
    press: (tab: string) => find(root, (node) => node.id === `dlg-panel-${tab}`).click(),
    page() {
      const page = new FakeElement('div');
      const gold = new FakeElement('button');
      page.append(gold);
      const keys = vi.fn((event: KeyboardEvent) => event.key === 'Enter');
      host.openPage(page as unknown as HTMLElement, keys);
      return { page, gold, keys };
    },
  };
}
const focused = () => document.activeElement as unknown as FakeElement;

describe('the tabs', () => {
  it('are the same three at everybody, with „Odejít“ under them', () => {
    const { root, tabs, texts } = setup({ options: [BYE] });
    const list = find(root, (node) => node.getAttribute('role') === 'tablist');
    expect(tabs().map(({ dataset }) => dataset.tab)).toEqual(['quests', 'shop', 'ask']);
    expect(tabs().every((tab) => list.contains(tab))).toBe(true);
    expect(texts('rl-key').slice(0, 5)).toEqual(['1', '2', '3', '4', 'ui.keybind.key.escape']);
    expect(find(root, byClass('dlg-tab--leave')).textContent).toContain('ui.npc.tab.leave');
    // The number is said as a key, not as a part of the name.
    expect(tabs().map((tab) => tab.getAttribute('aria-keyshortcuts'))).toEqual(['1', '2', '3']);
    const caps = findAll(root, byClass('rl-key')).slice(0, 5);
    expect(caps.every((cap) => cap.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('name the panel, and one of them can be reached with Tab', () => {
    const { root, tabs, key } = setup({ quests: QUESTS });
    const panel = find(root, (node) => node.getAttribute('role') === 'tabpanel');
    expect(tabs().map((tab) => tab.getAttribute('aria-controls'))).toEqual(Array(3).fill(panel.id));
    const labelled = () => [
      panel.getAttribute('aria-labelledby'),
      tabs().map((tab) => (tab as unknown as HTMLElement).tabIndex),
    ];
    expect(labelled()).toEqual(['dlg-panel-quests', [0, -1, -1]]);
    key('Digit3');
    expect(labelled()).toEqual(['dlg-panel-ask', [-1, -1, 0]]);
  });

  it('„Úkoly“ carries the number of things to do here, and says it aloud', () => {
    const { root, texts, become } = setup({ quests: QUESTS });
    expect(texts('dlg-tab__badge')).toEqual(['3']);
    expect(find(root, (node) => node.id === 'dlg-panel-quests').textContent).toContain(
      'ui.npc.waiting(3)',
    );
    become([quest('runs', 'side', 'running')]);
    expect(find(root, byClass('dlg-tab__badge')).hidden).toBe(true);
  });

  it('the talk begins where something waits, else on the shop, else on the questions', () => {
    const grey = [quest('later', 'side', 'locked')];
    expect(setup({ quests: QUESTS }).tab()).toBe('quests');
    expect(setup({ quests: grey }).tab()).toBe('shop');
    expect(setup({ quests: grey, options: [GEAR, BYE] }).tab()).toBe('ask');
    const nothing = setup({ quests: grey, options: [BYE] });
    expect([nothing.tab(), nothing.texts('dlg-grey__line')]).toEqual([
      'quests',
      ['locked!: later'],
    ]);
    expect(setup({ options: [BYE] }).texts('dlg-grey--none')).toEqual(['ui.npc.none.quests']);
  });

  it('1, 2 and 3 choose them; the key 2 and a click open the shop at once', () => {
    const talk = setup({ quests: QUESTS });
    talk.key('Digit3');
    expect([talk.tab(), talk.rows(), talk.did()]).toEqual(['ask', ['gear', 'road'], []]);
    talk.key('Digit2');
    expect([talk.tab(), talk.did()]).toEqual(['shop', ['choose shop']]);
    talk.key('Digit1');
    expect(talk.tab()).toBe('quests');
    talk.press('shop');
    expect(talk.did()).toEqual(['choose shop']);
    // Every other number is nothing, and still no key of the action bar.
    expect(['Digit4', 'Digit0', 'Numpad9'].map((code) => talk.key(code))).toEqual(
      Array(3).fill('used'),
    );
    talk.key('Digit3', true);
    expect([talk.tab(), talk.did()]).toEqual(['shop', []]);
  });

  it('a talk that begins on „Obchod“ shows one big button and waits', () => {
    const talk = setup();
    expect([talk.tab(), talk.rows(), talk.did()]).toEqual(['shop', ['shop'], []]);
    expect(talk.texts('rl-choice__label')).toEqual(['ui.npc.open_shop']);
    nowMs += 300;
    talk.key('KeyF');
    expect(talk.did()).toEqual(['choose shop']);
  });

  it('several shops have to be told apart first', () => {
    const talk = setup({ options: [GEAR, SHOP, { ...SHOP, id: 'cellar', textKey: 'the cellar' }] });
    talk.key('Digit3');
    talk.key('Digit2');
    expect([talk.did(), talk.texts('rl-choice__label')]).toEqual([[], ['show me', 'the cellar']]);
  });

  it('a tab without anything is grey: its key does nothing, a press says why', () => {
    const talk = setup({ quests: QUESTS, options: [GEAR, BYE] });
    expect(talk.tabs().map((tab) => tab.getAttribute('aria-disabled'))).toEqual([
      ...['false', 'true', 'false'],
    ]);
    expect(talk.tabs().some((tab) => tab.hasAttribute('disabled') || tab.disabled)).toBe(false);
    talk.key('Digit2');
    expect([talk.tab(), talk.texts('dlg-why')]).toEqual(['quests', ['']]);
    talk.press('shop');
    expect([talk.tab(), talk.texts('dlg-why'), talk.did()]).toEqual([
      'quests',
      ['ui.npc.none.shop'],
      [],
    ]);
    talk.key('Digit3');
    expect(talk.texts('dlg-why')).toEqual(['']);
  });

  it('a mouse or a finger on a grey tab leaves the focus where it was, so F still answers', () => {
    const talk = setup({ quests: QUESTS, options: [GEAR, BYE] });
    const kept = (tab: number) => {
      const preventDefault = vi.fn();
      talk.tabs()[tab]?.dispatch('mousedown', { preventDefault });
      return preventDefault.mock.calls.length > 0;
    };
    expect([kept(0), kept(1), kept(2)]).toEqual([false, true, false]);
  });

  /** M6.5 */
  describe('of a keeper of the chests', () => {
    const KEEPER = [SHOP, CHEST, GEAR, BYE];

    it('the fourth is „Úschova“; the key 4, a click and Enter open the chests at once', () => {
      const talk = setup({ quests: QUESTS, options: KEEPER });
      expect(talk.tabs().map(({ dataset }) => dataset.tab)).toEqual([
        ...['quests', 'shop', 'ask', 'chest'],
      ]);
      expect(talk.tabs()[3]?.getAttribute('aria-keyshortcuts')).toBe('4');
      expect(talk.root.classList.contains('is-keeper')).toBe(true);
      talk.key('Digit4');
      expect([talk.tab(), talk.rows(), talk.did()]).toEqual([
        ...['chest', ['chest'], ['choose chest']],
      ]);
      expect(talk.texts('rl-choice__label')).toEqual(['ui.npc.open_chest']);
      // The answer did not come: the button stands there.
      nowMs += 300;
      talk.key('KeyF');
      expect(talk.did()).toEqual(['choose chest']);
      talk.key('Digit1');
      talk.press('chest');
      expect(talk.did()).toEqual(['choose chest']);
      talk.key('Digit4', true);
      expect(talk.did()).toEqual([]);
      talk.tabs()[3]?.focus();
      expect(talk.key('Enter')).toBe('native');
      talk.key('KeyF');
      expect(talk.did()).toEqual([]); // not with the press that brought it
      nowMs += 300;
      talk.tabs()[3]?.focus();
      talk.key('KeyF');
      expect(talk.did()).toEqual(['choose chest']);
    });

    it('without a shop: 2 stays the shop he does not have, 4 the chests', () => {
      const talk = setup({ options: [CHEST, BYE] });
      expect([talk.tab(), talk.rows(), talk.did()]).toEqual(['chest', ['chest'], []]);
      expect(talk.tabs().map((tab) => tab.getAttribute('aria-disabled'))).toEqual([
        ...['true', 'true', 'true', 'false'],
      ]);
      talk.key('Digit2');
      expect([talk.tab(), talk.did()]).toEqual(['chest', []]);
      talk.press('shop');
      expect(talk.texts('dlg-why')).toEqual(['ui.npc.none.shop']);
      talk.key('Digit4');
      expect(talk.did()).toEqual(['choose chest']);
    });

    it('the arrows reach it, at anybody else they pass over it', () => {
      const walk = (options: typeof HUB) => {
        const talk = setup({ quests: QUESTS, options });
        talk.tabs()[0]?.focus();
        return ['End', 'ArrowDown', 'ArrowUp', 'Home'].map((code) => {
          talk.key(code);
          return focused().dataset.tab;
        });
      };
      expect(walk(KEEPER)).toEqual(['chest', 'quests', 'chest', 'quests']);
      expect(walk(HUB)).toEqual(['ask', 'quests', 'ask', 'quests']);
    });

    it('leaves the page of a quest and an answer like the others', () => {
      const talk = setup({ quests: QUESTS, options: KEEPER });
      const { page } = talk.page();
      talk.key('Digit4');
      expect([talk.root.contains(page), talk.tab(), talk.did()]).toEqual([
        ...[false, 'chest', ['choose chest']],
      ]);
    });

    it('nobody else has it: 4 is nothing there, and the window is not higher', () => {
      const talk = setup({ quests: QUESTS });
      expect(talk.key('Digit4')).toBe('used');
      expect([talk.tab(), talk.did(), talk.texts('dlg-why')]).toEqual(['quests', [], ['']]);
      expect(talk.root.classList.contains('is-keeper')).toBe(false);
    });
  });

  it('„Odejít“ and × end the talk', () => {
    const { root, did } = setup();
    find(root, byClass('dlg-tab--leave')).click();
    find(root, byClass('rl-close')).click();
    expect(did()).toEqual(['close', 'close']);
  });
});

describe('the rows', () => {
  it('to hand in, to take, and the rest as lines without a button', () => {
    const { rows, texts } = setup({ quests: QUESTS });
    expect(texts('dlg-group__title')).toEqual(['ui.npc.list.hand_in', 'ui.npc.list.take']);
    expect(rows()).toEqual(['done', 'chapter', 'daily']);
    expect(texts('dlg-grey__line')).toEqual(['running!: runs', 'locked!: later']);
  });

  it('the light starts on the first useful one and carries the key; arrows move it', () => {
    const { lit, key, root, texts } = setup({ quests: QUESTS });
    expect([lit(), focused().dataset.row]).toEqual([['done'], 'done']);
    expect(texts('rl-choice__confirm')).toEqual(['F', 'F', 'F']);
    const walk = ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Home', 'End'].map((code) => {
      key(code);
      expect(focused().dataset.row).toBe(lit()[0]);
      return lit().join();
    });
    expect(walk).toEqual(['chapter', 'daily', 'done', 'daily', 'done', 'daily']);
    // One stop for the key Tab.
    const stops = findAll(root, byClass('rl-choice')) as unknown as HTMLElement[];
    expect(stops.map(({ tabIndex }) => tabIndex)).toEqual([-1, -1, 0]);
  });

  it('the plate says Enter when nothing is bound to the key that talks', () => {
    const { texts } = setup({ options: [GEAR], confirmKey: () => null });
    expect(texts('rl-choice__confirm')).toEqual(['ui.keybind.key.enter']);
  });

  it('F, Space and Enter press the lit row, but never the press that opened the talk, nor a held one', () => {
    const talk = setup({ quests: QUESTS });
    expect(talk.key('KeyF')).toBe('used');
    expect(talk.did()).toEqual([]);
    nowMs += 300;
    expect(talk.key('KeyF', true)).toBe('used');
    expect(talk.did()).toEqual([]);
    talk.key('KeyF');
    talk.key('ArrowDown');
    talk.key('Space');
    // The browser presses the focused button.
    expect(talk.key('Enter')).toBe('native');
    expect(talk.did()).toEqual(['open done', 'open chapter']);
  });

  it('without the focus the lit row is pressed all the same', () => {
    const talk = setup({ quests: QUESTS, mayFocus: false });
    expect(focused()).toBeNull();
    nowMs += 300;
    talk.key('KeyF');
    talk.key('Enter');
    expect([talk.lit(), talk.did()]).toEqual([['done'], ['open done', 'open done']]);
  });

  it('a row that came under the light a moment ago is not pressed, another one of the server neither', () => {
    const talk = setup({ quests: QUESTS });
    nowMs += 300;
    talk.become(QUESTS.filter(({ id }) => id !== 'done'));
    talk.key('KeyF');
    expect([talk.lit(), talk.did()]).toEqual([['chapter'], []]);
    talk.key('Digit3');
    nowMs += 200;
    talk.key('KeyF');
    expect(talk.did()).toEqual([]);
    nowMs += 100;
    talk.key('KeyF');
    expect(talk.did()).toEqual(['choose gear']);
  });

  it('nothing to press: F does nothing', () => {
    const talk = setup({ quests: [quest('runs', 'side', 'running')], options: [BYE] });
    nowMs += 300;
    talk.key('KeyF');
    talk.key('Enter');
    talk.key('ArrowDown');
    expect([talk.lit(), talk.did(), focused()]).toEqual([[], [], talk.root]);
  });

  it('a button that got the focus with Tab is the one that is pressed; the light waits', () => {
    const talk = setup({ quests: QUESTS });
    nowMs += 300;
    const leave = find(talk.root, byClass('dlg-tab--leave'));
    leave.focus();
    talk.root.dispatch('focusin');
    expect(talk.lit()).toEqual([]);
    talk.key('KeyF');
    expect(talk.did()).toEqual(['close']);
    talk.key('ArrowDown');
    talk.root.dispatch('focusin');
    expect(talk.lit()).toEqual(['chapter']);
  });

  it('on a focused tab the arrows go through the tabs and open none', () => {
    const talk = setup({ quests: QUESTS });
    talk.tabs()[0]?.focus();
    const walk = ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End'].map((code) => {
      talk.key(code);
      return focused().dataset.tab;
    });
    expect(walk).toEqual(['shop', 'ask', 'quests', 'ask', 'quests', 'ask']);
    expect([talk.tab(), talk.did()]).toEqual(['quests', []]);
    expect(talk.key('Enter')).toBe('native');
  });
});

describe('an answer', () => {
  function ask() {
    const talk = setup({ quests: QUESTS });
    talk.key('Digit3');
    nowMs += 300;
    talk.key('KeyF');
    expect(talk.did()).toEqual(['choose gear']);
    return talk;
  }

  it('stands on the leaf with its question, the questions stay under it', () => {
    const talk = ask();
    talk.show('gear');
    expect([talk.tab(), talk.leaf(), talk.texts('rl-eyebrow')]).toEqual([
      ...['ask', 'npc_text.x.gear', ['about gear']],
    ]);
    // The next one that was not asked yet; and the answer is a new node for the key.
    expect(talk.lit()).toEqual(['road']);
    talk.key('KeyF');
    expect(talk.did()).toEqual([]);
  });

  it('every tab goes back to the greeting, nobody introduces themselves twice', () => {
    for (const [code, tab] of [
      ['Digit1', 'quests'],
      ['Digit3', 'ask'],
    ] as const) {
      const talk = ask();
      talk.show('gear');
      talk.key(code);
      expect([talk.tab(), talk.leaf(), talk.texts('rl-eyebrow')]).toEqual([...[tab, AGAIN, []]]);
    }
  });

  it('belongs to the question that was sent, not to one pressed before it came', () => {
    const talk = ask();
    talk.block(true);
    talk.key('ArrowDown');
    talk.key('KeyF');
    expect(talk.did()).toEqual(['choose road']);
    // The person was clicked again meanwhile: the same words once more.
    talk.show('first');
    talk.show('gear');
    expect([talk.tab(), talk.leaf(), talk.texts('rl-eyebrow')]).toEqual([
      ...['ask', 'npc_text.x.gear', ['about gear']],
    ]);
  });

  it('a greeting is none: the talk begins again', () => {
    const talk = ask();
    talk.show('again');
    expect([talk.tab(), talk.leaf(), talk.texts('rl-eyebrow')]).toEqual([...['quests', AGAIN, []]]);
  });

  it('nobody is pulled back by an answer to a question left behind', () => {
    const talk = ask();
    talk.key('Digit1');
    talk.show('gear');
    expect([talk.tab(), talk.leaf()]).toEqual(['quests', 'npc_text.x.first']);
    talk.key('Digit3');
    expect(talk.leaf()).toBe('npc_text.x.first');
  });
});

describe('„Obchod“ and „Úschova“ pressed before an answer came', () => {
  const setOut = () => {
    const talk = setup({ options: [SHOP, CHEST, GEAR, ROAD, BYE] });
    talk.key('Digit3');
    nowMs += 300;
    talk.key('KeyF');
    talk.block(true);
    return talk;
  };

  it('open with the answer, once', () => {
    for (const [code, door] of [
      ['Digit4', 'chest'],
      ['Digit2', 'shop'],
    ] as const) {
      const talk = setOut();
      talk.key(code);
      expect(talk.did()).toEqual(['choose gear', `choose ${door}`]);
      // The same node once more is no answer, the next choice would not be sent.
      talk.show('first');
      expect(talk.did()).toEqual([]);
      talk.block(false);
      talk.show('gear');
      expect([talk.tab(), talk.did()]).toEqual([door, [`choose ${door}`]]);
      talk.show('gear');
      expect(talk.did()).toEqual([]);
    }
  });

  it('are forgotten when the player went on to something else', () => {
    const talk = setOut();
    talk.key('Digit4');
    talk.key('Digit1');
    talk.key('Digit3');
    talk.did();
    talk.block(false);
    talk.show('gear');
    expect([talk.tab(), talk.did()]).toEqual(['ask', []]);
    const other = setOut();
    other.key('Digit4');
    other.page();
    other.did();
    other.block(false);
    other.show('gear');
    expect(other.did()).toEqual([]);
  });

  it('a new beginning of the talk opens nothing', () => {
    const talk = setOut();
    talk.key('Digit4');
    talk.did();
    talk.block(false);
    talk.show('again');
    expect(talk.did()).toEqual([]);
  });
});

describe('a node of the server', () => {
  it('sent again leaves the tab and the light', () => {
    const talk = setup({ quests: QUESTS });
    talk.key('Digit3');
    talk.key('ArrowDown');
    talk.show('first');
    expect([talk.tab(), talk.lit(), focused().dataset.row]).toEqual(['ask', ['road'], 'road']);
    talk.show('first', { options: [GEAR, BYE] as never });
    expect([talk.tab(), talk.lit(), focused().dataset.row]).toEqual(['ask', ['gear'], 'gear']);
  });

  it('sent again leaves an open page', () => {
    const talk = setup({ quests: QUESTS });
    const { page } = talk.page();
    talk.show('first');
    expect([talk.root.dataset.page, talk.root.contains(page)]).toEqual(['extension', true]);
  });

  it('nobody asked for is a new beginning', () => {
    const talk = setup({ quests: QUESTS });
    talk.key('Digit3');
    talk.show('again');
    expect([talk.tab(), talk.leaf(), talk.lit()]).toEqual([...['quests', AGAIN, ['done']]]);
  });

  it('changed quests move the light only when its row is gone or grey', () => {
    const talk = setup({ quests: QUESTS });
    talk.key('End');
    talk.become(QUESTS.filter(({ id }) => id !== 'done'));
    expect([talk.rows(), talk.lit()]).toEqual([['chapter', 'daily'], ['daily']]);
    talk.become([quest('chapter', 'story'), quest('daily', 'contracts', 'running')]);
    expect([talk.lit(), focused().dataset.row]).toEqual([['chapter'], 'chapter']);
  });
});

describe('a page of a quest', () => {
  it('stands beside the tabs, a number leaves it for its tab', () => {
    const talk = setup({ quests: QUESTS });
    const { page, keys } = talk.page();
    expect([talk.tab(), talk.tabs().length, talk.rows()]).toEqual(['quests', 3, []]);
    expect(talk.leaf()).toBe('');
    talk.key('Digit4');
    expect(talk.root.contains(page)).toBe(true);
    talk.key('Digit3');
    expect([talk.root.contains(page), talk.tab(), talk.leaf()]).toEqual([...[false, 'ask', AGAIN]]);
    talk.page();
    talk.key('Digit1');
    expect([talk.tab(), talk.lit()]).toEqual(['quests', ['done']]);
    const last = talk.page();
    talk.key('Digit2');
    expect([talk.root.contains(last.page), talk.did()]).toEqual([false, ['choose shop']]);
    // The numbers are no key of a page (the cards of a reward have the arrows).
    expect(keys).not.toHaveBeenCalled();
  });

  it('ends at „Úkoly“ with the words of the person, wherever the talk was', () => {
    const talk = setup({ quests: QUESTS });
    talk.key('Digit3');
    talk.page();
    expect(talk.tab()).toBe('quests');
    talk.host.closePage('Good luck.');
    expect([talk.tab(), talk.leaf(), talk.lit()]).toEqual(['quests', 'Good luck.', ['done']]);
    talk.page();
    expect(talk.window.escape()).toBe(true);
    expect([talk.tab(), talk.leaf()]).toEqual(['quests', AGAIN]);
    expect(talk.window.escape()).toBe(false);
  });

  it('F presses its gold button, or the button that has the focus', () => {
    const talk = setup();
    const { page, keys } = talk.page();
    nowMs += 300;
    const card = new FakeElement('button');
    card.setAttribute('role', 'radio');
    const back = new FakeElement('button');
    const clicked = vi.fn();
    back.addEventListener('click', clicked);
    page.append(card, back);
    card.focus(); // a chosen reward is only a choice
    talk.key('KeyF');
    expect(keys.mock.lastCall?.[0].key).toBe('Enter');
    expect(clicked).not.toHaveBeenCalled();
    keys.mockClear();
    back.focus();
    talk.key('Space');
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(keys.mock.calls.every(([event]) => event.key !== 'Enter')).toBe(true);
  });

  it('Enter on a focused tab beside it never takes the quest', () => {
    const talk = setup({ quests: QUESTS });
    const { keys } = talk.page();
    talk.tabs()[2]?.focus();
    expect(talk.key('Enter')).toBe('native');
    expect(keys).not.toHaveBeenCalled();
  });

  it('is left alone when the quests change under it, only the badge follows', () => {
    const talk = setup({ quests: QUESTS });
    const { page } = talk.page();
    talk.become([quest('chapter', 'story')]);
    expect([talk.root.contains(page), talk.texts('dlg-tab__badge')]).toEqual([true, ['1']]);
  });
});
