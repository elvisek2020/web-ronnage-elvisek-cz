/** D1 (docs/milestones/D1.md §4.5): given friends who fight together, when a creature falls, then it counts for everybody with a hand in it, however small, and for nobody else. */
import type { ContentBundle, Quest } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import {
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  withTestEncounter,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { TEST_PARTY_RULES } from '../../testing/party-fixture';
import { questWorld, TEST_KEEPER_ID } from '../../testing/quest-world';
import { TRADE_MOB } from '../../testing/trade-fixture';
import { ENCOUNTERS_COMMANDS } from '../encounters';
import { PARTY_COMMANDS, partyInviteOf, stepsWith } from '../party';
import { bodyLevelOf, PROGRESSION_COMMANDS } from '../progression';
import { questLogOf } from './index';

const QUEST = 'quest.test_cull';
const cull: Quest = {
  ...{ id: QUEST, category: 'side', min_level: 1, giver: TEST_KEEPER_ID },
  stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: [TRADE_MOB.id], count: 9 }] }],
  rewards: { xp: 10, sp: 1, currency: 5 },
};
const FIRE = { x: 70, z: 60 };
const awake = (content: ContentBundle): ContentBundle => ({
  ...withTestEncounter(content, WORLD_TEST_ZONE_ID, FIRE),
  balance: { ...content.balance, party: TEST_PARTY_RULES },
});

function world() {
  const w = questWorld({ extra: [cull], change: awake });
  const bind = (from: EntityId, to: EntityId, characterId: string) => {
    w.run(PARTY_COMMANDS.invite, from, { characterId });
    const { id } = partyInviteOf(w.sim.world, characterId)!;
    expect(w.run(PARTY_COMMANDS.answer, to, { id, yes: true }).ok).toBe(true);
  };
  const hunter = (id: string, level = 1) => {
    const entity = w.join(id, { level });
    expect(w.accept(entity, QUEST).ok).toBe(true);
    return entity;
  };
  const counted = (entity: EntityId) =>
    questLogOf(w.sim.world, entity)!.active.get(QUEST)!.counts['a'] ?? 0;
  return { ...w, bind, hunter, counted };
}

describe('a kill of friends', () => {
  it('counts for a scratch as well, for a stranger’s scratch and an idle friend never', () => {
    const w = world();
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => w.hunter(id)) as [
      ...[EntityId, EntityId, EntityId, EntityId],
    ];
    w.bind(a, b, 'b');
    w.bind(a, c, 'c');
    const counts = () => [a, b, c, d].map(w.counted);
    // Of a thousand: b scratches it, c stands there, d is a stranger who scratches it too.
    w.kill(a, [
      { entity: b, damage: 5 },
      { entity: d, damage: 5 },
    ]);
    expect(counts()).toEqual([1, 1, 0, 0]);
    // The last blow of the smallest one counts for both.
    w.kill(b, [{ entity: a, damage: 5 }]);
    expect(counts()).toEqual([2, 2, 0, 0]);
    // A stranger took nearly all of it: together they have a tenth, neither alone.
    w.kill(d, [
      { entity: d, damage: 880 },
      { entity: a, damage: 60 },
      { entity: b, damage: 50 },
    ]);
    expect(counts()).toEqual([3, 3, 0, 1]);
    w.kill(d, [
      { entity: d, damage: 950 },
      { entity: a, damage: 20 },
    ]);
    expect(counts()).toEqual([3, 3, 0, 2]);
  });
});

describe('a fight of his own', () => {
  it('ends the step at once, and nobody steps while it runs', () => {
    const w = world();
    const strong = w.join('strong', {
      ...{ at: FIRE, level: 9 },
      rows: {
        active: [
          { questId: TEST_ENCOUNTER_QUEST_ID, period: '', stage: 0, counts: {}, points: {} },
        ],
      },
    });
    const weak = w.join('weak', { at: FIRE, level: 2 });
    w.bind(strong, weak, 'weak');
    const step = () => w.run(PROGRESSION_COMMANDS.step, strong, { member: 2 });
    expect(step().ok).toBe(true);
    expect(bodyLevelOf(w.sim.world, strong)).toBe(2);
    expect(w.run(ENCOUNTERS_COMMANDS.start, strong, { id: TEST_ENCOUNTER_ID }).ok).toBe(true);
    expect(stepsWith(w.sim.world, strong)).toBeNull();
    expect(bodyLevelOf(w.sim.world, strong)).toBe(9);
    expect(step()).toEqual({ ok: false, reason: 'private_fight' });
  });
});
