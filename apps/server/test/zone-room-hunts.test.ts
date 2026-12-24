/**
 * M4.18 rare hunts over a real connection (docs/milestones/M4.18.md §4): the count travels with the quest entry and the
 * database, and every hunter in the zone hears where the rare mob is until it is gone.
 */
import type { ContentBundle, Quest } from '@ronnage/content-schema';
import type { RareSightingMessage } from '@ronnage/protocol';
import { applyDamage, isAlive, livingMobOf, Mob, Position } from '@ronnage/sim';
import { contextOf } from '@ronnage/sim/testing';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { TEST_ZONE, testMob } from './fixtures';
import {
  accept,
  BETWEEN,
  createQuestDb,
  enterOpen,
  KEEPER,
  lastLog,
  newQuester,
  QUEST_CONTENT,
  simOf,
  startQuestServer,
  updates,
  type QuestDb,
  type Quester,
} from './support-quests';
import { eventually, type RoomHarness } from './support-room';

const HERD = testMob('mob.test_herd', { respawnS: 1 });
const RARE = { ...testMob('mob.test_rare', { respawnS: 1 }), rank: 'rare' as const };
const AFTER = 3;
const HUNTING: Quest = {
  id: 'quest.test_rare',
  category: 'side',
  rare_hunt: true,
  min_level: 1,
  giver: KEEPER,
  stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: [RARE.id], count: 1 }] }],
  rewards: { xp: 1, sp: 1, currency: 1 },
};
const zone = QUEST_CONTENT.zones[TEST_ZONE.id]!;
const CONTENT: ContentBundle = {
  ...QUEST_CONTENT,
  balance: {
    ...QUEST_CONTENT.balance,
    spawn: { ...QUEST_CONTENT.balance.spawn, corpse_s: 0.2, rare_arrival_s: 0.5 },
  },
  mobs: { ...QUEST_CONTENT.mobs, [HERD.id]: HERD, [RARE.id]: RARE },
  quests: { ...QUEST_CONTENT.quests!, quests: [...QUEST_CONTENT.quests!.quests, HUNTING] },
  zones: {
    ...QUEST_CONTENT.zones,
    [zone.id]: {
      ...zone,
      spawns: [
        {
          mob: HERD.id,
          count: 6,
          center: { x: BETWEEN.x + 10, z: BETWEEN.z },
          radius: 6,
          rare: { mob: RARE.id, chance: 0, after: AFTER },
        },
      ],
    },
  },
};

let db: QuestDb;
let harness: RoomHarness;
beforeEach(async () => {
  db = createQuestDb(CONTENT);
  harness = await startQuestServer(db, { content: CONTENT });
});
afterEach(async () => {
  await harness.colyseus.shutdown();
});

const sightings = (player: Quester) => player.log.all<RareSightingMessage>('rare_sighting');
const huntOf = (player: Quester) =>
  updates(player).findLast((update) => update.questId === HUNTING.id)?.entry?.hunt?.a;
const ctxOf = (player: Quester) => contextOf(simOf(harness, player));

/** One mob of the herd dies by the hand of the player, in the simulation itself. */
function killOne(player: Quester): void {
  const ctx = ctxOf(player);
  const mob = ctx.world
    .query(Mob)
    .find(
      (entity) =>
        ctx.world.require(entity, Mob).templateId === HERD.id && isAlive(ctx.world, entity),
    );
  if (mob === undefined) throw new Error('nobody left');
  applyDamage(ctx, mob, 100_000, player.entity);
}

it('counts, announces to every hunter, follows, and says when it is gone', async () => {
  const hunter = await enterOpen(harness, await newQuester(db));
  const second = await enterOpen(harness, await newQuester(db));
  const passerby = await enterOpen(harness, await newQuester(db));
  await accept(hunter, KEEPER, HUNTING.id);
  await accept(second, KEEPER, HUNTING.id);

  killOne(hunter);
  await eventually(() => expect(huntOf(hunter)).toBe(1));
  killOne(hunter);
  await eventually(() => expect(huntOf(hunter)).toBe(2));
  expect(huntOf(second)).toBeUndefined();

  // The count is stored and comes back after leaving.
  await hunter.room.leave();
  await eventually(() =>
    expect(db.store.active.get(hunter.character.id)?.get(HUNTING.id)?.hunt).toEqual({ a: 2 }),
  );
  const again = await enterOpen(harness, hunter.character);
  expect(lastLog(again)?.active.find(({ questId }) => questId === HUNTING.id)?.hunt).toEqual({
    a: 2,
  });

  killOne(again);
  // Full, and on its way: the count stays until the mob is dead (a restart now costs nothing).
  await eventually(() =>
    expect(updates(again).at(-1)?.entry).toMatchObject({ hunt: { a: AFTER }, coming: true }),
  );
  await eventually(() => expect(sightings(again)).toHaveLength(1));
  await eventually(() => expect(sightings(second)).toHaveLength(1));
  const [first] = sightings(again) as [RareSightingMessage];
  expect(first).toMatchObject({ mobId: RARE.id });
  expect(first.at).not.toBeNull();
  const { world } = ctxOf(again);
  expect(livingMobOf(world, zone.id, RARE.id)).toBe(first.entity);

  // Somebody who takes the quest now hears it with the next look; it moved for the others.
  world.add(first.entity, Position, { x: first.at!.x + 9, z: first.at!.z, heading: 0 });
  await accept(passerby, KEEPER, HUNTING.id);
  await eventually(() => expect(sightings(passerby)).toHaveLength(1), 8_000);
  await eventually(() => expect(sightings(second)).toHaveLength(2), 8_000);

  applyDamage(ctxOf(again), first.entity, 100_000, again.entity);
  for (const player of [again, second, passerby]) {
    await eventually(() =>
      expect(sightings(player).at(-1)).toEqual({ mobId: RARE.id, entity: first.entity, at: null }),
    );
  }
}, 30_000);
