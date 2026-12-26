/** Small quest catalog and world for the client unit tests (no content of the game). */
import type { NpcGuide, NpcGuideEntry, QuestCatalog, WorldGuide } from '@ronnage/content-schema';
import type { QuestEntry, QuestLogMessage } from '@ronnage/protocol';
import { InventoryModel } from '../inventory/inventory-model';
import { TEST_WORLD_GUIDE } from '../world-guide';
import { QuestLogStore } from './quest-store';
import { QuestWords } from './quest-text';
import { QuestTracking } from './quest-tracking';

export const TEST_DAY = '2026-12-23';
const REWARD = { xp: 100, sp: 5, currency: 10 };

/** Two chapters, two side quests and a board, one quest per kind of objective. */
export const TEST_QUESTS: QuestCatalog = {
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
    { id: 'one', order: 1 },
    { id: 'two', order: 2 },
  ],
  quests: [
    {
      id: 'quest.hello',
      category: 'main',
      chapter: 'one',
      min_level: 1,
      giver: 'npc.reeve',
      turn_in: 'npc.guard',
      stages: [{ objectives: [{ id: 'a', kind: 'talk', npc: 'npc.herbalist' }] }],
      rewards: REWARD,
    },
    {
      id: 'quest.wolves',
      category: 'main',
      chapter: 'one',
      min_level: 1,
      giver: 'npc.guard',
      requires: { quests: ['quest.hello'] },
      stages: [
        { objectives: [{ id: 'a', kind: 'visit', area: 'meadow' }] },
        {
          objectives: [
            { id: 'b', kind: 'kill', mobs: ['mob.wolf'], count: 3 },
            { id: 'c', kind: 'use', object: 'shard', count: 2 },
          ],
        },
      ],
      rewards: {
        ...REWARD,
        items: [{ item: 'item.test_draught', qty: 2 }],
        choice: ['item.test_club', 'item.test_cap'],
      },
    },
    {
      id: 'quest.beyond',
      category: 'main',
      chapter: 'two',
      min_level: 5,
      giver: 'npc.guard',
      requires: { quests: ['quest.wolves'], or_level: 9 },
      stages: [{ objectives: [{ id: 'a', kind: 'waystone', waystone: 'far' }] }],
      rewards: REWARD,
    },
    {
      id: 'quest.caps',
      category: 'side',
      min_level: 1,
      giver: 'npc.herbalist',
      stages: [{ objectives: [{ id: 'a', kind: 'deliver', item: 'item.test_draught', count: 3 }] }],
      rewards: REWARD,
    },
    {
      id: 'quest.later',
      category: 'side',
      min_level: 4,
      giver: 'npc.herbalist',
      stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: ['mob.wolf'], count: 1 }] }],
      rewards: REWARD,
    },
  ],
  boards: [
    {
      id: 'town',
      npc: 'npc.reeve',
      per_day: 2,
      max_level: 10,
      contracts: [
        {
          id: 'contract.wolves',
          min_level: 1,
          objective: { id: 'a', kind: 'kill', mobs: ['mob.wolf'], count: 2 },
          rewards: REWARD,
        },
        {
          id: 'contract.boars',
          min_level: 6,
          objective: { id: 'a', kind: 'kill', mobs: ['mob.boar'], count: 2 },
          rewards: REWARD,
        },
      ],
    },
  ],
  objects: [
    {
      id: 'shard',
      model: 'rune_shard',
      points: [
        { x: 60, z: 10 },
        { x: 70, z: 10 },
        { x: 90, z: 10 },
      ],
    },
  ],
  hints: {
    'quest.hello': { a: [{ shape: 'point', zone: 'zone.test', x: 10, z: 10 }] },
    'quest.wolves': {
      a: [{ shape: 'rect', zone: 'zone.test', x: 40, z: 0, width: 60, depth: 60 }],
      b: [{ shape: 'circle', zone: 'zone.test', x: 80, z: 40, radius: 10 }],
      c: [60, 70, 90].map((x) => ({ shape: 'point' as const, zone: 'zone.test', x, z: 10 })),
    },
    'quest.beyond': { a: [] },
    'quest.caps': { a: [] },
    'quest.later': { a: [] },
    'contract.wolves': { a: [] },
    'contract.boars': { a: [] },
  },
};

const PEOPLE = [
  { id: 'npc.reeve', x: 20, z: 20 },
  { id: 'npc.guard', x: 38, z: 20 },
  { id: 'npc.herbalist', x: 10, z: 10 },
] as unknown as NpcGuideEntry[];
export const TEST_NPCS = { zones: { 'zone.test': PEOPLE } } as unknown as NpcGuide;

/** Says the key and its parameters, like the translator of a missing text. */
export const spell = (key: string, params?: Record<string, string | number>): string =>
  params ? `${key}(${Object.values(params).join(',')})` : key;

export const entry = (questId: string, over: Partial<QuestEntry> = {}): QuestEntry => ({
  questId,
  period: questId.startsWith('contract.') ? TEST_DAY : '',
  stage: 0,
  counts: {},
  ...over,
});

export const logOf = (over: Partial<QuestLogMessage> = {}): QuestLogMessage => ({
  available: true,
  day: TEST_DAY,
  resetInS: 3600,
  acceptedToday: 0,
  active: [],
  done: [],
  doneToday: [],
  ...over,
});
/** The lists of a closed log are empty and mean nothing. */
export const CLOSED = logOf({ available: false });

export const testWords = (world: WorldGuide = TEST_WORLD_GUIDE): QuestWords =>
  new QuestWords({
    t: spell,
    items: null,
    npcs: TEST_NPCS,
    world,
    zoneId: () => 'zone.test',
  });

export function testStore({
  level = 3,
  catalog = TEST_QUESTS,
  world,
}: { level?: number; catalog?: QuestCatalog | null; world?: WorldGuide } = {}) {
  const bag = new InventoryModel();
  const store = new QuestLogStore({
    words: testWords(world),
    classId: 'class.warden',
    bag,
    tracking: new QuestTracking(null, 'test'),
    level,
    now: () => 0,
  });
  store.setCatalog(catalog);
  let revision = 0;
  /** Fills the bag with `qty` pieces of one item (0 = empty). */
  const carry = (itemId: string, qty: number, slot = 'bag:0') =>
    bag.applyFull({
      revision: ++revision,
      bagSlots: 40,
      currency: 0,
      items:
        qty > 0 ? [{ slot, itemId, qty, instanceId: '00000000-0000-4000-8000-000000000001' }] : [],
    });
  return { store, bag, carry };
}
