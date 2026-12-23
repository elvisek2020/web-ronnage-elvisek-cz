/**
 * M6.1 test fixture (docs/milestones/M6.1.md §6): invented quests of the two people of
 * `npc-fixture.ts` as plain content, one per kind of objective, shared by the sim (`quests`), server
 * room and tool tests. Never the real game content. Pure data: imports nothing from `./index`.
 */
import type { ContentBundle, Quest, QuestsContent } from '@ronnage/content-schema';
import { TEST_KEEPER_ID, TEST_TRADER_ID } from './npc-fixture';

/** Area the fixture adds to the zone (a corner nobody starts in) for `quest.test_walk`. */
export const TEST_QUEST_AREA = { id: 'test_corner', x: 80, z: 80, width: 15, depth: 15 };
export const TEST_QUEST_OBJECT = {
  id: 'test_herb',
  model: 'herb',
  points: [
    { x: 44, z: 50 },
    { x: 44, z: 54 },
    { x: 40, z: 50 },
  ],
} as const;

export const TEST_QUEST_RULES: QuestsContent['rules'] = {
  max_active: 4,
  credit_min_share: 0.1,
  credit_radius_m: 60,
  use_radius_m: 3,
  use_s: 2,
  trivial_levels: 5,
  soon_levels: 2,
  turn_in_wait_s: 3,
  daily: { timezone: 'Europe/Prague', reset_at: '04:00', max_per_day: 2 },
};

/**
 * - `test_talk` (main): trader → talk to the keeper → trader; items without a choice; opens
 *   `test_hunt`;
 * - `test_hunt` (main, needs `test_talk` or level 5): keeper, 2 kills of `mob`, then the corner;
 * - `test_fetch`: keeper, 3 pelts, choice of two pieces every class can wear;
 * - `test_herbs`: keeper, 2 of 3 points of `test_herb`;
 * - `test_later`: keeper, level 9 (`level_too_low`, `locked`).
 */
export function testQuests(mob: `mob.${string}`): Quest[] {
  return [
    {
      id: 'quest.test_talk',
      category: 'main',
      chapter: 'test',
      min_level: 1,
      giver: TEST_TRADER_ID,
      stages: [{ objectives: [{ id: 'a', kind: 'talk', npc: TEST_KEEPER_ID }] }],
      rewards: {
        xp: 40,
        sp: 3,
        currency: 5,
        items: [{ item: 'item.trade_draught', qty: 2 }],
      },
    },
    {
      id: 'quest.test_hunt',
      category: 'main',
      chapter: 'test',
      min_level: 1,
      giver: TEST_KEEPER_ID,
      requires: { quests: ['quest.test_talk'], or_level: 5 },
      stages: [
        { objectives: [{ id: 'a', kind: 'kill', mobs: [mob], count: 2 }] },
        { objectives: [{ id: 'b', kind: 'visit', area: TEST_QUEST_AREA.id }] },
      ],
      rewards: { xp: 80, sp: 7, currency: 10 },
    },
    {
      id: 'quest.test_fetch',
      category: 'side',
      min_level: 1,
      giver: TEST_KEEPER_ID,
      stages: [{ objectives: [{ id: 'a', kind: 'deliver', item: 'item.trade_pelt', count: 3 }] }],
      rewards: { xp: 50, sp: 4, currency: 30, choice: ['item.trade_mace', 'item.trade_cap'] },
    },
    {
      id: 'quest.test_herbs',
      category: 'side',
      min_level: 1,
      giver: TEST_KEEPER_ID,
      stages: [{ objectives: [{ id: 'a', kind: 'use', object: TEST_QUEST_OBJECT.id, count: 2 }] }],
      rewards: { xp: 60, sp: 5, currency: 5 },
    },
    {
      id: 'quest.test_later',
      category: 'side',
      min_level: 9,
      giver: TEST_KEEPER_ID,
      stages: [{ objectives: [{ id: 'a', kind: 'visit', area: TEST_QUEST_AREA.id }] }],
      rewards: { xp: 100, sp: 8, currency: 5 },
    },
  ];
}

/** The whole bundle part; the trader's board offers 2 of 3 contracts a day up to level 6. */
export function testQuestsContent(mob: `mob.${string}`): QuestsContent {
  const rewards = { xp: 20, sp: 2, currency: 10 };
  return {
    rules: TEST_QUEST_RULES,
    chapters: [{ id: 'test', order: 1 }],
    quests: testQuests(mob),
    boards: [
      {
        id: 'test_board',
        npc: TEST_TRADER_ID,
        per_day: 2,
        max_level: 6,
        contracts: [
          {
            id: 'contract.test_cull',
            min_level: 1,
            objective: { id: 'a', kind: 'kill', mobs: [mob], count: 1 },
            rewards,
          },
          {
            id: 'contract.test_patrol',
            min_level: 1,
            objective: { id: 'a', kind: 'kill', mobs: [mob], count: 2 },
            rewards,
          },
          {
            id: 'contract.test_pelts',
            min_level: 1,
            objective: { id: 'a', kind: 'deliver', item: 'item.trade_pelt', count: 2 },
            rewards,
          },
        ],
      },
    ],
    objects: [{ ...TEST_QUEST_OBJECT, points: TEST_QUEST_OBJECT.points.map((p) => ({ ...p })) }],
  };
}

/** `content` of `withTestPeople` with the quests above; `mob` must be a template of that content. */
export function withTestQuests(
  content: ContentBundle,
  zoneId: string,
  options: { mob: `mob.${string}` },
): ContentBundle {
  const zone = content.zones[zoneId];
  if (!zone) throw new Error(`withTestQuests: no zone ${zoneId}`);
  if (!content.npcs[TEST_KEEPER_ID]) throw new Error('withTestQuests: call withTestPeople first');
  const { id, ...rect } = TEST_QUEST_AREA;
  return {
    ...content,
    quests: testQuestsContent(options.mob),
    zones: {
      ...content.zones,
      [zoneId]: {
        ...zone,
        areas: [...zone.areas, { id, name_key: `area.test.${id}`, kind: 'landmark', rect }],
      },
    },
  };
}
