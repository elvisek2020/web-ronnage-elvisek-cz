/**
 * D2 test fixture (docs/milestones/D2.md): an invented companion for the test zones, and any content with its companions awake. Never the real words. Pure data: imports
 * nothing from `./index`.
 */
import type {
  Companion,
  CompanionRules,
  ContentBundle,
  Quest,
  QuestsContent,
  Zone,
} from '@ronnage/content-schema';
import { TEST_KEEPER_ID } from './npc-fixture';

export const TEST_COMPANION_ID = 'companion.test_friend';
export const TEST_FRIEND_ID = 'npc.test_friend';
/** Whoever has finished it may whistle. */
export const TEST_COMPANION_QUEST_ID = 'quest.test_along';
export const TEST_FRIEND_AT = { x: 46, z: 46 };

/** As in content/balance.yaml at design time, but he needs only 2 s after a journey. */
export const TEST_COMPANION_RULES: CompanionRules = {
  enabled: true,
  max_in_zone: 8,
  follow: { near_m: 3, far_m: 5, catch_up: 1.2, lost_m: 48, late_s: 2 },
  idle_s: 300,
  waits_off_m: 10,
  pebble: { below_hp: 0.4, stagger_s: 1.5, every_s: 60, range_m: 12 },
  bring_m: 12,
  talk: {
    gap_s: 90,
    late_after_s: 3600,
    late_gap_s: 165,
    evening_s: 14_400,
    pebble_again_s: 1200,
    remember_days: 14,
    show_s: 5,
    calm_s: 6,
    sight_m: 25,
    narrow_hp: 0.2,
    warn_after_ms: 700,
  },
};

/** K1: the numbers of content/balance.yaml. `TEST_COMPANION_RULES` has none: without them he throws only pebbles. */
export const TEST_FOOD_RULES: NonNullable<CompanionRules['food']> = {
  bun: { heals: 0.08, below_hp: 0.8, every_s: 10 },
  loaf: { heals: 0.3, strong_heals: 0.15, below_hp: 0.4, every_s: 60 },
  deed_s: 6,
  range_m: 12,
  words_every_s: 600,
};

export function testCompanion(
  zone: `zone.${string}`,
  refuses: Companion['refuses'] = [],
): Companion {
  return {
    id: TEST_COMPANION_ID,
    person: {
      id: TEST_FRIEND_ID,
      name_key: `${TEST_FRIEND_ID}.name`,
      role: 'traveller',
      role_key: `${TEST_FRIEND_ID}.role`,
      look: { outfit: 'test', color: '#808080', appearance: {} },
      idle: 'stand',
      kit: 'none',
      dialogue: 'dialogue.test_friend',
    },
    dialogue: {
      id: 'dialogue.test_friend',
      start: [{ node: 'hello' }],
      nodes: {
        hello: {
          text_key: 'npc_text.test.friend',
          options: [{ id: 'bye', kind: 'end', text_key: 'npc_text.test.bye' }],
        },
      },
    },
    home: { zone, ...TEST_FRIEND_AT, face: { x: 50, z: 50 } },
    quest: {
      id: TEST_COMPANION_QUEST_ID,
      category: 'side',
      min_level: 1,
      giver: TEST_FRIEND_ID,
      stages: [{ objectives: [{ id: 'a', kind: 'talk', npc: TEST_KEEPER_ID }] }],
      rewards: { xp: 0, sp: 0, currency: 1 },
    },
    refuses,
    lines: [],
  };
}

/**
 * The content as content-build makes it once its companions are awake (`wakeCompanions`): their person, talk, place and quest stand at the end of the others. One that
 * is awake already, like the real one, only gets the changed rules.
 */
export function withCompanionsAwake(
  content: ContentBundle,
  change: Partial<CompanionRules> = {},
): ContentBundle {
  const { balance, companions = {}, npcs, dialogues, quests } = content;
  const rules = balance.companions;
  if (!rules || !quests) throw new Error('withCompanionsAwake: no companions or no quests');
  if (rules.enabled) {
    return { ...content, balance: { ...balance, companions: { ...rules, ...change } } };
  }
  const all = Object.values(companions);
  const own: Quest[] = all.map(({ quest }) => quest);
  const allQuests: QuestsContent = { ...quests, quests: [...quests.quests, ...own] };
  const zones = Object.values(content.zones).map((zone): [string, Zone] => {
    const placed = all.flatMap(({ home: { zone: zoneId, ...place }, person }) =>
      zoneId === zone.id ? [{ npc: person.id, ...place }] : [],
    );
    return [zone.id, { ...zone, npcs: [...zone.npcs, ...placed] }];
  });
  return {
    ...content,
    balance: { ...balance, companions: { ...rules, ...change, enabled: true } },
    npcs: { ...npcs, ...Object.fromEntries(all.map(({ person }) => [person.id, person])) },
    dialogues: {
      ...dialogues,
      ...Object.fromEntries(all.map(({ dialogue }) => [dialogue.id, dialogue])),
    },
    quests: allQuests,
    zones: Object.fromEntries(zones),
  };
}

/** `content` (with people and quests of the fixtures) with the companion above, awake. */
export function withTestCompanion(
  content: ContentBundle,
  zoneId: `zone.${string}`,
  options: { refuses?: Companion['refuses']; rules?: Partial<CompanionRules> } = {},
): ContentBundle {
  const companion = testCompanion(zoneId, options.refuses);
  return withCompanionsAwake(
    {
      ...content,
      companions: { [companion.id]: companion },
      balance: { ...content.balance, companions: { ...TEST_COMPANION_RULES, enabled: false } },
    },
    options.rules,
  );
}
