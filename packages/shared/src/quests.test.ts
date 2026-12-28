import { QuestsContentSchema } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  acceptedTodayOf,
  contractAvailability,
  contractsOfDay,
  fnv1a32,
  followUpOf,
  isReady,
  nextMainQuest,
  npcMark,
  objectiveState,
  questAvailability,
  questTaskOf,
  rewardChoice,
  type QuestProgress,
  type QuestWho,
} from './quests';

const rewards = { xp: 10, sp: 1, currency: 5 };
const visit = (area: string) => ({
  objectives: [{ id: 'a', kind: 'visit' as const, area }],
});
const contract = (name: string, min_level = 2) => ({
  id: `contract.${name}`,
  min_level,
  objective: { id: 'a', kind: 'kill' as const, mobs: ['mob.wolf'], count: 6 },
  rewards,
});
/** Two chapters (the later one listed first), two side quests, one board. */
const content = QuestsContentSchema.parse({
  rules: {
    max_active: 20,
    credit_min_share: 0.1,
    credit_radius_m: 60,
    use_radius_m: 3,
    use_s: 2,
    trivial_levels: 5,
    soon_levels: 2,
    turn_in_wait_s: 3,
    daily: { timezone: 'Europe/Prague', reset_at: '04:00', max_per_day: 2 },
  },
  chapters: [
    { id: 'late', order: 2 },
    { id: 'early', order: 1 },
  ],
  quests: [
    {
      id: 'quest.third',
      category: 'main',
      chapter: 'late',
      min_level: 5,
      giver: 'npc.anna',
      requires: { quests: ['quest.second'], or_level: 6 },
      stages: [visit('x')],
      rewards,
    },
    {
      id: 'quest.first',
      category: 'main',
      chapter: 'early',
      min_level: 1,
      giver: 'npc.anna',
      turn_in: 'npc.bert',
      stages: [{ objectives: [{ id: 'a', kind: 'talk', npc: 'npc.cyril' }] }],
      rewards,
    },
    {
      id: 'quest.second',
      category: 'main',
      chapter: 'early',
      min_level: 2,
      giver: 'npc.bert',
      requires: { quests: ['quest.first'] },
      stages: [
        visit('x'),
        { objectives: [{ id: 'b', kind: 'deliver', item: 'item.fur', count: 4 }] },
      ],
      rewards,
    },
    {
      id: 'quest.warden_only',
      category: 'side',
      min_level: 3,
      classes: ['class.warden'],
      giver: 'npc.cyril',
      stages: [visit('x')],
      rewards,
    },
    {
      id: 'quest.side',
      category: 'side',
      min_level: 2,
      giver: 'npc.anna',
      stages: [visit('x')],
      rewards,
    },
  ],
  boards: [
    {
      id: 'town',
      npc: 'npc.cyril',
      per_day: 3,
      max_level: 9,
      contracts: ['one', 'two', 'three', 'four', 'five'].map((name) => contract(name)),
    },
  ],
  objects: [],
});
const DAY = '2026-12-24';
const who = (over: Partial<QuestWho> = {}): QuestWho => ({
  level: 1,
  classId: 'class.warden',
  done: new Set(),
  active: new Map(),
  day: DAY,
  doneToday: new Set(),
  acceptedToday: 0,
  ...over,
});
const running = (over: Partial<QuestProgress> = {}): QuestProgress => ({
  stage: 0,
  counts: {},
  points: {},
  period: '',
  ...over,
});
const noItems = () => 0;
const questOf = (id: string) => content.quests.find((quest) => quest.id === id)!;
const board = content.boards[0]!;

describe('questAvailability', () => {
  const state = (id: string, over: Partial<QuestWho>) =>
    questAvailability(questOf(id), who(over), content.rules);

  it.each([
    ['quest.first', {}, 'available'],
    ['quest.first', { active: new Map([['quest.first', running()]]) }, 'active'],
    ['quest.first', { done: new Set(['quest.first']) }, 'done'],
    ['quest.second', { level: 2 }, 'locked'],
    ['quest.second', { done: new Set(['quest.first']) }, 'soon'],
    ['quest.second', { level: 2, done: new Set(['quest.first']) }, 'available'],
    // Without the predecessor the level never makes it "soon"...
    ['quest.third', { level: 4 }, 'locked'],
    // ...with it, at most two levels ahead; `or_level` opens it alone, exactly from that level.
    ['quest.third', { level: 2, done: new Set(['quest.second']) }, 'locked'],
    ['quest.third', { level: 3, done: new Set(['quest.second']) }, 'soon'],
    ['quest.third', { level: 5 }, 'locked'],
    ['quest.third', { level: 6 }, 'available'],
    ['quest.warden_only', { level: 3 }, 'available'],
    ['quest.warden_only', { level: 3, classId: 'class.rune_mage' }, 'locked'],
  ] as const)('%s for %j is %s', (id, over, expected) => {
    expect(state(id, over)).toBe(expected);
  });
});

describe('contracts', () => {
  it('hashes like FNV-1a', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });

  it('offers per_day different contracts, the same on one day, whatever the order in YAML', () => {
    const offer = contractsOfDay(board, DAY).map(({ id }) => id);
    expect(new Set(offer).size).toBe(3);
    const reversed = { ...board, contracts: [...board.contracts].reverse() };
    expect(contractsOfDay(reversed, DAY).map(({ id }) => id)).toEqual(offer);
    expect(contractsOfDay(board, '')).toEqual([]);
  });

  it('knows every state', () => {
    const one = board.contracts[0]!;
    const state = (over: Partial<QuestWho>) =>
      contractAvailability(board, one, who({ level: 2, ...over }), content.rules);
    expect(state({})).toBe('available');
    expect(state({ level: 1 })).toBe('locked');
    expect(state({ level: 9 })).toBe('available');
    expect(state({ level: 10 })).toBe('too_high');
    expect(state({ acceptedToday: 2 })).toBe('limit');
    expect(state({ doneToday: new Set([one.id]) })).toBe('done');
    // Taken yesterday and still running.
    expect(state({ active: new Map([[one.id, running({ period: '2026-12-23' })]]) })).toBe(
      'active',
    );
  });

  it('counts the accepted ones of the day: running and finished, not yesterday, not quests', () => {
    const active = new Map([
      ['quest.first', running()],
      ['contract.one', running({ period: DAY })],
      ['contract.two', running({ period: '2026-12-23' })],
    ]);
    const doneToday = new Set(['contract.three']);
    expect(acceptedTodayOf({ active, doneToday, day: DAY })).toBe(2);
    expect(acceptedTodayOf({ active, doneToday, day: '' })).toBe(0);
  });
});

describe('progress', () => {
  it('reads deliver from the bag, caps at the need and is ready only in the last stage', () => {
    const task = questTaskOf(content, 'quest.second')!;
    const furs = (n: number) => (id: string) => (id === 'item.fur' ? n : 0);
    const [deliver] = task.stages[1]!;
    expect(objectiveState(deliver!, running(), furs(3))).toEqual({ have: 3, need: 4, done: false });
    expect(objectiveState(deliver!, running(), furs(9))).toEqual({ have: 4, need: 4, done: true });
    expect(isReady(task, running({ counts: { a: 1 } }), furs(9))).toBe(false);
    expect(isReady(task, running({ stage: 1, counts: { a: 1 } }), furs(4))).toBe(true);
    expect(isReady(task, running({ stage: 1, counts: { a: 1 } }), furs(3))).toBe(false);
  });

  it('views quests and contracts alike', () => {
    expect(questTaskOf(content, 'quest.first')).toMatchObject({
      kind: 'main',
      giver: 'npc.anna',
      turnIn: 'npc.bert',
      board: null,
    });
    expect(questTaskOf(content, 'contract.one')).toMatchObject({
      kind: 'contract',
      giver: 'npc.cyril',
      turnIn: 'npc.cyril',
      stages: [[{ id: 'a', count: 6 }]],
      quest: null,
    });
    expect(questTaskOf(content, 'quest.gone')).toBeNull();
    expect(questTaskOf(content, 'contract.gone')).toBeNull();
  });

  it('offers the pieces a class can wear', () => {
    const items = {
      'item.mace': { classes: ['class.warden'] },
      'item.staff': { classes: ['class.rune_mage'] },
      'item.hat': { classes: null },
    };
    const choice = ['item.mace', 'item.staff', 'item.hat', 'item.gone'] as never;
    expect(rewardChoice({ choice }, 'class.warden', items)).toEqual(['item.mace', 'item.hat']);
    expect(rewardChoice({}, 'class.warden', items)).toEqual([]);
  });
});

describe('story and marks', () => {
  const next = (over: Partial<QuestWho>) => nextMainQuest(content, who(over))?.id ?? null;

  it('picks running, then available of the highest chapter, then the one waiting for a level', () => {
    expect(next({})).toBe('quest.first');
    expect(next({ level: 6 })).toBe('quest.third');
    expect(next({ level: 6, active: new Map([['quest.first', running()]]) })).toBe('quest.first');
    expect(next({ done: new Set(['quest.first']) })).toBe('quest.second');
    expect(next({ level: 2, done: new Set(['quest.first', 'quest.second']) })).toBe('quest.third');
    const all = new Set(['quest.first', 'quest.second', 'quest.third']);
    expect(next({ level: 20, done: all })).toBeNull();
  });

  it('names the quest a completion opened, only when it can be taken now', () => {
    const done = new Set(['quest.first']);
    expect(followUpOf(content, 'quest.first', who({ level: 2, done }))?.id).toBe('quest.second');
    expect(followUpOf(content, 'quest.first', who({ level: 1, done }))).toBeNull();
    expect(followUpOf(content, 'contract.one', who())).toBeNull();
  });

  it('shows one mark per person, the most useful one', () => {
    const mark = (npc: string, over: Partial<QuestWho>, bag = noItems) =>
      npcMark(npc, content, who(over), bag);
    const talk = new Map([['quest.first', running()]]);
    const talked = new Map([['quest.first', running({ counts: { a: 1 } })]]);
    expect(mark('npc.anna', {})).toEqual({ kind: 'main', trivial: false });
    // An open talk objective waits at Cyril, the hand-in at Bert.
    expect(mark('npc.cyril', { active: talk })?.kind).toBe('main_run');
    expect(mark('npc.bert', { active: talk })?.kind).toBe('active');
    expect(mark('npc.bert', { active: talked })?.kind).toBe('ready');
    expect(mark('npc.anna', { level: 2, active: talk })?.kind).toBe('side');
    expect(mark('npc.cyril', { level: 2, classId: 'class.rune_mage' })?.kind).toBe('daily');
    expect(mark('npc.cyril', { level: 1, classId: 'class.warden' })?.kind).toBe('soon');
    expect(mark('npc.bert', {})).toBeNull();
    expect(mark('npc.nobody', {})).toBeNull();
    // An easy side quest is left for the switch of the atlas.
    const old = { level: 8, done: new Set(['quest.first', 'quest.second', 'quest.third']) };
    expect(mark('npc.anna', old)).toEqual({ kind: 'side', trivial: true });
    expect(mark('npc.anna', { ...old, level: 7 })).toEqual({ kind: 'side', trivial: false });
  });

  it('keeps the mark of a side quest that beckons for whoever has outgrown it', () => {
    const quests = content.quests.map((quest) =>
      quest.id === 'quest.side' ? { ...quest, beckons: true as const } : quest,
    );
    const old = who({
      level: 23,
      done: new Set(['quest.first', 'quest.second', 'quest.third']),
    });
    const mark = (all: typeof content) => npcMark('npc.anna', all, old, noItems);
    expect(mark(content)).toEqual({ kind: 'side', trivial: true });
    expect(mark({ ...content, quests })).toEqual({ kind: 'side', trivial: false });
  });
});
