import { NPC_ROLES } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  DIALOGUE_GROUPS,
  type DialogueRow,
  type GuestTab,
  type NpcMark,
  type QuestGroup,
  type QuestPlace,
} from './contracts';
import {
  digitOfTab,
  heardKey,
  isEmpty,
  keptRow,
  leadingRow,
  openingTab,
  ROLE_ICONS,
  rowsOf,
  stepRow,
  TAB_OF_GROUP,
  tabOfDigit,
  TALK_TABS,
  talkView,
  waitingCount,
} from './dialogue-model';

const NPC = 'npc.armourer_bozena';
const ASK = [
  { id: 'gear', kind: 'goto', textKey: 'q_gear' },
  { id: 'road', kind: 'goto', textKey: 'q_road' },
] as const;
const BYE = { id: 'bye', kind: 'end', textKey: 'bye' } as const;
const SHOP = { id: 'shop', kind: 'shop', textKey: 'show_me' } as const;
const CHEST = { id: 'chest', kind: 'chest', textKey: 'chests' } as const;
type Option = (typeof ASK)[number] | typeof BYE | typeof SHOP | typeof CHEST;

const MARKS: Record<QuestPlace, NpcMark> = {
  hand_in: 'ready',
  take: 'side',
  running: 'active',
  locked: 'soon',
};
const quest = (id: string, group: QuestGroup, place: QuestPlace = 'take'): DialogueRow => ({
  ...{ id, group, place, text: `Úkol ${id}`, state: `state ${id}`, mark: MARKS[place] },
});
const view = (
  options: readonly Option[],
  quests: readonly DialogueRow[] = [],
  heard: ReadonlySet<string> = new Set(),
  npcId = NPC,
) => talkView({ npcId, options: [...options] }, quests, heard);
const ids = (tab: Parameters<typeof rowsOf>[0]) => rowsOf(tab).map(({ id }) => id);

describe('tabs of a conversation', () => {
  it('one for every group a person can have; „Úschova“ is the fourth, V3: „Přezky“ of another feature the fifth', () => {
    expect(TALK_TABS).toEqual(['quests', 'shop', 'ask', 'chest', 'buckles', 'answer']);
    expect(DIALOGUE_GROUPS.map((group) => TAB_OF_GROUP[group])).toEqual([
      ...['quests', 'quests', 'quests'],
      ...['shop', 'ask', 'chest'],
    ]);
  });

  it('„Úkoly“: to hand in, to take, each in the order of the groups; running, then locked ones grey', () => {
    const { quests } = view(
      [],
      [
        quest('daily', 'contracts'),
        quest('later', 'side', 'locked'),
        quest('done daily', 'contracts', 'hand_in'),
        quest('runs', 'contracts', 'running'),
        quest('caps', 'side'),
        quest('done side', 'side', 'hand_in'),
        quest('roots', 'side'),
        quest('chapter', 'story'),
        quest('goes on', 'story', 'running'),
        quest('next chapter', 'story', 'locked'),
      ],
    );
    expect(quests.sections.map(({ title, rows }) => [title, rows.map(({ id }) => id)])).toEqual([
      ['ui.npc.list.hand_in', ['done side', 'done daily']],
      ['ui.npc.list.take', ['chapter', 'caps', 'roots', 'daily']],
    ]);
    expect(quests.grey.map(({ id }) => id)).toEqual(['goes on', 'runs', 'next chapter', 'later']);
    expect(rowsOf(quests)[0]).toEqual({
      ...{ id: 'done side', group: 'side', mark: 'ready', heard: false },
      ...{ text: { words: 'Úkol done side' }, state: { words: 'state done side' } },
    });
  });

  it('counts what can be done now, never a running or a locked quest', () => {
    const grey = [quest('runs', 'side', 'running'), quest('later', 'side', 'locked')];
    expect(waitingCount(view([SHOP], grey))).toBe(0);
    expect(
      waitingCount(view([], [quest('a', 'side', 'hand_in'), quest('b', 'story'), ...grey])),
    ).toBe(2);
  });

  it('„Obchod“ is one button at everybody; several shops keep their own words', () => {
    expect(rowsOf(view([SHOP, BYE]).shop)).toMatchObject([
      { id: 'shop', text: { key: 'ui.npc.open_shop' }, state: { key: 'ui.npc.open_shop_note' } },
    ]);
    const second = { ...SHOP, id: 'back room', textKey: 'show_me_more' } as unknown as Option;
    expect(rowsOf(view([SHOP, second]).shop).map(({ text }) => text)).toEqual([
      { key: 'show_me' },
      { key: 'show_me_more' },
    ]);
  });

  it('„Úschova“ is one button at a keeper, with a shop or without, and nowhere else', () => {
    const wanted = [
      {
        ...{ id: 'chest', group: 'chest', mark: null, heard: false },
        ...{ text: { key: 'ui.npc.open_chest' }, state: { key: 'ui.npc.open_chest_note' } },
      },
    ];
    expect(rowsOf(view([CHEST, BYE]).chest)).toEqual(wanted);
    const keeper = view([SHOP, CHEST, ...ASK, BYE], [quest('a', 'story')]);
    expect(rowsOf(keeper.chest)).toEqual(wanted);
    expect([ids(keeper.quests), ids(keeper.shop), ids(keeper.ask)]).toEqual([
      ...[['a'], ['shop'], ['gear', 'road']],
    ]);
    expect(isEmpty(view([SHOP, ...ASK, BYE]).chest)).toBe(true);
  });

  it('marks a question asked before, of this person only', () => {
    const heard = new Set([heardKey(NPC, 'gear')]);
    expect(rowsOf(view(ASK, [], heard).ask)).toMatchObject([
      { heard: true, state: { key: 'ui.npc.heard' } },
      { heard: false, state: null },
    ]);
    expect(rowsOf(view(ASK, [], heard, 'npc.other').ask)[0]?.heard).toBe(false);
  });

  it('leaving is no row: a person without anything has only empty tabs', () => {
    expect(TALK_TABS.every((tab) => isEmpty(view([BYE])[tab]))).toBe(true);
    const { quests, shop, ask } = view([SHOP], [quest('later', 'side', 'locked')]);
    expect([quests, shop, ask].map(isEmpty)).toEqual([false, false, true]);
  });
});

describe('where a conversation begins', () => {
  const opens = (options: readonly Option[], quests: readonly DialogueRow[] = []) =>
    openingTab(view(options, quests));

  it('on the quests when something waits there, then on the shop, then on the questions', () => {
    const grey = [quest('runs', 'side', 'running'), quest('later', 'side', 'locked')];
    expect(opens([SHOP, ...ASK, BYE], [quest('a', 'contracts')])).toBe('quests');
    expect(opens([SHOP, ...ASK, BYE], [quest('a', 'story', 'hand_in')])).toBe('quests');
    expect(opens([SHOP, ...ASK, BYE], grey)).toBe('shop');
    expect(opens([...ASK, BYE], grey)).toBe('ask');
    expect(opens([BYE], grey)).toBe('quests');
    expect(opens([BYE])).toBe('quests');
    // M6.5: a keeper; his chests come last.
    expect(opens([CHEST, BYE], grey)).toBe('chest');
    expect(opens([...ASK, CHEST, BYE], grey)).toBe('ask');
    expect(opens([CHEST, BYE], [quest('a', 'side')])).toBe('quests');
  });
});

describe('the light', () => {
  const quests = [
    quest('new', 'story'),
    quest('done', 'contracts', 'hand_in'),
    quest('runs', 'side', 'running'),
    quest('caps', 'side'),
  ];
  const tab = view([], quests).quests;

  it('starts on the first thing to hand in, among questions on the first new one', () => {
    expect(leadingRow(tab)).toBe('done');
    expect(leadingRow(view([], [quest('runs', 'side', 'running')]).quests)).toBeNull();
    const asked = (...known: string[]) =>
      leadingRow(view(ASK, [], new Set(known.map((id) => heardKey(NPC, id)))).ask);
    expect([asked(), asked('gear'), asked('gear', 'road')]).toEqual(['gear', 'road', 'gear']);
  });

  it('stays on its row, and starts again when that is gone or grey', () => {
    expect(keptRow(tab, 'caps')).toBe('caps');
    expect(keptRow(tab, 'runs')).toBe('done');
    expect(keptRow(tab, null)).toBe('done');
    expect(keptRow(view([BYE]).ask, 'gear')).toBeNull();
  });

  it('goes round the rows and never onto a grey line', () => {
    expect(ids(tab)).toEqual(['done', 'new', 'caps']);
    const walk = [1, 1, 1].reduce<(string | null)[]>(
      (seen) => [...seen, stepRow(tab, seen.at(-1) ?? null, 1)],
      ['done'],
    );
    expect(walk).toEqual(['done', 'new', 'caps', 'done']);
    expect(stepRow(tab, 'done', -1)).toBe('caps');
    expect(stepRow(tab, 'new', 'first')).toBe('done');
    expect(stepRow(tab, 'done', 'last')).toBe('caps');
    expect([stepRow(tab, null, 'last'), stepRow(tab, null, 1)]).toEqual(['caps', 'done']);
    expect(stepRow(view([BYE]).ask, null, 1)).toBeNull();
    expect(stepRow(view([BYE]).ask, null, 'last')).toBeNull();
  });
});

it('1–4 are the tabs of everybody, 5 the one another feature draws at this person, every other number is nothing', () => {
  const tabs = (guest: GuestTab | null) =>
    [0, 1, 2, 3, 4, 5, 6, 9].map((digit) => tabOfDigit(digit, guest));
  const own = [null, 'quests', 'shop', 'ask', 'chest'];
  expect(tabs(null)).toEqual([...own, null, null, null]);
  expect(tabs('buckles')).toEqual([...own, 'buckles', null, null]);
  expect(tabs('answer')).toEqual([...own, 'answer', null, null]);
  expect(TALK_TABS.map(digitOfTab)).toEqual([1, 2, 3, 4, 5, 5]);
});

it('has an icon for every role', () => {
  expect(Object.keys(ROLE_ICONS).sort()).toEqual([...NPC_ROLES].sort());
});
