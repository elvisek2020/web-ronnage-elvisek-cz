/** M4.17 (docs/milestones/M4.17.md §4): the groups of the dialogue window over a fake document. */
import type { NpcDialogueMessage } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DialogueRow, QuestGroup } from '../../npc/contracts';
import { spell } from '../../quests/quest-fixture';
import { byClass, FakeElement, find, findAll, installFakeDocument } from '../admin/test-dom';
import { createDialogueWindow } from './dialogue-window';

const HUB = [
  { id: 'shop', kind: 'shop', textKey: 'shop' },
  { id: 'gear', kind: 'goto', textKey: 'gear' },
  { id: 'bye', kind: 'end', textKey: 'bye' },
] as const;
const quest = (id: string, group: QuestGroup, enabled = true): DialogueRow => ({
  ...{ id, group, text: id, state: null, strong: enabled, enabled },
  mark: enabled ? 'side' : 'soon',
});

/** The clock of the windows of this test. */
let nowMs = 0;

function setup(
  quests: DialogueRow[],
  options: readonly (typeof HUB)[number][] = HUB,
  takeFocus = true,
) {
  let rows = quests;
  const opened: string[] = [];
  const close = vi.fn();
  const window = createDialogueWindow({
    t: spell,
    person: { id: 'npc.x', nameKey: 'x', role: 'keeper', roleKey: 'role' },
    extension: { rows: () => rows, open: (id) => opened.push(id) },
    heard: new Set(),
    choose: (id) => opened.push(id),
    close,
    mayFocus: () => true,
    confirms: (code) => code === 'KeyF',
    now: () => nowMs,
  });
  const root = window.element as unknown as FakeElement;
  window.show({ npcId: 'npc.x', node: 'n', textKey: 'hello', options } as never, takeFocus);
  const key = (name: string, code = name) =>
    window.key({ key: name, code, repeat: false } as KeyboardEvent);
  return {
    root,
    opened,
    close,
    key,
    show: (next: DialogueRow[], node: Partial<NpcDialogueMessage> = {}) => {
      rows = next;
      window.show({ npcId: 'npc.x', node: 'n', textKey: 'hello', options, ...node } as never, true);
    },
    headings: () => findAll(root, byClass('dlg-group__title')).map((node) => node.textContent),
    focused: () => (document.activeElement as unknown as FakeElement).dataset.row,
  };
}

beforeEach(() => {
  vi.stubGlobal('HTMLOListElement', class {});
  installFakeDocument();
  Object.assign(FakeElement.prototype, { scrollIntoView: () => undefined, matches: () => false });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { document?: unknown }).document;
  delete (FakeElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  delete (FakeElement.prototype as { matches?: unknown }).matches;
});

describe('groups of the dialogue window', () => {
  const ALL = [
    quest('daily', 'contracts'),
    quest('later', 'side', false),
    quest('caps', 'side'),
    quest('chapter', 'story'),
  ];

  it('stand under their headings in the order of the owner, leaving apart from all', () => {
    const { root, headings } = setup(ALL);
    expect(headings()).toEqual(
      ['story', 'side', 'contracts', 'shop', 'ask'].map((group) => `ui.npc.group.${group}`),
    );
    const groups = findAll(root, byClass('dlg-group'));
    expect(groups.map((group) => group.getAttribute('role'))).toEqual(Array(5).fill('group'));
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(headings());
    const rowsOf = (group: FakeElement) =>
      findAll(group, byClass('rl-choice')).map((row) => row.dataset.row);
    expect(groups.map(rowsOf)).toEqual([
      ['chapter'],
      ['later', 'caps'],
      ['daily'],
      ['shop'],
      ['gear'],
    ]);
    expect(rowsOf(find(root, byClass('dlg-leave')))).toEqual(['bye']);
    // Leaving never scrolls away with the list.
    expect(findAll(find(root, byClass('dlg-choices')), byClass('dlg-leave'))).toEqual([]);
    // „Obchod“ stands above the row already.
    expect(findAll(find(root, byClass('dlg-group--shop')), byClass('rl-choice__note'))).toEqual([]);
  });

  it('draw no heading for one group alone', () => {
    const talk = setup([], [HUB[1], HUB[2]]);
    expect(talk.headings()).toEqual([]);
    expect(findAll(talk.root, byClass('rl-choice'))).toHaveLength(2);
  });

  it('numbers and arrows run through the rows of all groups, never onto a heading', () => {
    const { key, opened, focused, close } = setup(ALL);
    expect(focused()).toBe('chapter');
    const seen = [1, 2, 3, 4, 5, 6].map(() => {
      key('ArrowDown');
      return focused();
    });
    expect(seen).toEqual(['later', 'caps', 'daily', 'shop', 'gear', 'bye']);
    key('ArrowDown');
    expect(focused()).toBe('chapter');
    key('End');
    expect(focused()).toBe('bye');
    for (let digit = 1; digit <= 5; digit += 1) key(String(digit), `Digit${digit}`);
    expect(opened).toEqual(['chapter', 'caps', 'daily', 'shop', 'gear']);
    // A number without a row does nothing, and is still not a key of the action bar.
    expect(key('6', 'Digit6')).toBe('used');
    expect(opened).toHaveLength(5);
    expect(close).not.toHaveBeenCalled();
  });

  it('the focus starts at something to hand in, whatever its group', () => {
    const ready = { ...quest('done', 'contracts'), mark: 'ready' as const };
    const { key, focused } = setup([quest('chapter', 'story'), quest('caps', 'side'), ready]);
    expect(focused()).toBe('done');
    key('Home');
    expect(focused()).toBe('chapter');
  });

  it('F without a focused row hands in like Enter, it never accepts a new quest instead', () => {
    const ready = { ...quest('done', 'side'), mark: 'ready' as const };
    const { key, opened } = setup([quest('chapter', 'story'), ready], HUB, false);
    nowMs += 1000;
    key('f', 'KeyF');
    key('Enter');
    expect(opened).toEqual(['done', 'done']);
  });

  it('the key 0 is the tenth row', () => {
    const many = Array.from({ length: 11 }, (_, index) => quest(`q${index}`, 'side'));
    const { key, opened } = setup(many);
    key('0', 'Digit0');
    expect(opened).toEqual(['q9']);
  });

  it('many rows make the window dense, and it lets go with them', () => {
    const { root, show } = setup(ALL);
    expect(root.classList.contains('is-dense')).toBe(true);
    show([]);
    expect(root.classList.contains('is-dense')).toBe(false);
    expect(find(root, byClass('dlg-choices')).dataset.size).toBe('few');
  });
});
