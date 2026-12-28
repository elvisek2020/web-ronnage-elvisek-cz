/**
 * D2 (docs/milestones/D2.md §8): the companion of the real content, awake, on the real map. Whatever his friend does he is beside him again soon, and never on ground he
 * does not enter. What he is worth in a fight: companion-gate.test.ts.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { openTideGround, tideAt, tideKindAt, tidePeriodMs } from '@ronnage/shared';
import {
  companionOf,
  COMPANIONS_COMMANDS,
  companionsOut,
  createRng,
  findPlayerEntity,
  GAME_MODULES,
  GM_COMMANDS,
  hazardAt,
  hazardGridFor,
  Health,
  Faction,
  inventoryOf,
  isMoving,
  LOCOMOTION_COMMANDS,
  Loot,
  Mob,
  MOVEMENT_COMMANDS,
  navGridFor,
  navRegions,
  cellAt,
  isWalkable,
  Position,
  PRESENCE_COMMANDS,
  QUESTS_COMMANDS,
  seaNowIn,
  TRAVEL_COMMANDS,
  type EntityId,
  type Rng,
  type Simulation,
} from '@ronnage/sim';
import { contextOf, createTestSimulation, withCompanionsAwake } from '@ronnage/sim/testing';
import { steerAngleOfHeading } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { setHour, SHOALS_ZONE } from './tide-testing';

const QUEST = 'quest.somebody_along';
const FRIENDS = 8;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = withCompanionsAwake(result.bundle);
}, 120_000);

/** Ground nobody of his kind may ever stand on, straight from the content and without the module. */
function forbidden(sim: Simulation) {
  const zone = content.zones[SHOALS_ZONE]!;
  const nav = navGridFor(content, SHOALS_ZONE);
  const hazards = hazardGridFor(content, SHOALS_ZONE)!;
  const sea = openTideGround(content.maps[zone.map!]!, zone.tide!, content.balance.tide!)!;
  const areas = zone.areas.filter(({ id }) => ['hlaska_top', 'ash_cauldron'].includes(id));
  const camps = zone.spawns.flatMap((spawn) =>
    content.mobs[spawn.mob]?.ai.pack_call?.band === 'ash_people' && 'center' in spawn
      ? [spawn]
      : [],
  );
  expect(areas).toHaveLength(2);
  expect(camps.length).toBeGreaterThanOrEqual(3);
  const { waits_off_m: offM } = content.balance.companions!;
  /** `moreM` < 0: somebody may stand right at the line. */
  const refused = (x: number, z: number, moreM = 0): string | null => {
    for (const { id, rect } of areas) {
      const dx = Math.max(rect.x - x, 0, x - rect.x - rect.width);
      const dz = Math.max(rect.z - z, 0, z - rect.z - rect.depth);
      if (Math.hypot(dx, dz) < offM + moreM) return id;
    }
    const camp = camps.find(
      ({ center, radius }) => Math.hypot(center.x - x, center.z - z) < radius + offM + moreM,
    );
    return camp ? 'camp' : null;
  };
  const inTheWay = (x: number, z: number): string | null => {
    if (!isWalkable(nav, x, z)) return 'a wall';
    if (hazardAt(hazards, x, z) !== null) return 'ember';
    const flow = seaNowIn(contextOf(sim), SHOALS_ZONE)?.flow ?? 0;
    return flow !== 0 && tideKindAt(sea, x, z) === 'gully' ? 'a running gully' : null;
  };
  return { nav, refused, inTheWay };
}

interface Friend {
  readonly id: string;
  readonly entity: EntityId;
  trips: number;
  /** Since when he has stood on ground where he can be reached (ticks), null = he goes. */
  standsSince: number | null;
  steersUntil: number | null;
  busyUntil: number;
}

function zoneWith(friends: number, seed: number, worldMs: number) {
  const sim = createTestSimulation({ modules: GAME_MODULES, seed, content });
  setHour(sim, worldMs);
  const all: Friend[] = Array.from({ length: friends }, (_, i) => {
    const id = `friend_${i}`;
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        ...{ characterId: id, name: `Friend${i}`, classId: 'class.warden', zoneId: SHOALS_ZONE },
        ...{ position: { x: 60 + i, z: 140, heading: 0 }, progress: { level: 20, xp: 0, sp: 0 } },
      },
    });
    sim.step();
    const entity = findPlayerEntity(sim.world, id)!;
    const none = { active: [], doneToday: [], unpaid: [] };
    sim.enqueue({
      type: QUESTS_COMMANDS.restore,
      actor: null,
      payload: { entity, done: [QUEST, 'quest.last_ember'], ...none },
    });
    sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload: { run: i % 4 !== 3 } });
    sim.step();
    sim.enqueue({ type: COMPANIONS_COMMANDS.order, actor: entity, payload: { do: 'whistle' } });
    return { id, entity, trips: 0, standsSince: null, steersUntil: null, busyUntil: 0 };
  });
  sim.step();
  return { sim, all };
}

/** Friends of a companion on so many random ways each; what went wrong, and how long he was missed. */
function strolls({
  trips: TRIPS,
  worldMs,
  northOf = 0,
}: {
  trips: number;
  worldMs: number;
  /** Only south of this line (z). */
  northOf?: number;
}) {
  const { follow } = content.balance.companions!;
  const limitTicks = (follow.late_s + 10) * 10;
  const { sim, all } = zoneWith(FRIENDS, 11, worldMs);
  const { world } = sim;
  const rng: Rng = createRng(4711);
  const { nav, refused, inTheWay } = forbidden(sim);
  const regions = navRegions(nav);
  const regionAt = (x: number, z: number) => {
    const cell = cellAt(nav, x, z);
    return cell ? (regions[cell.row * nav.cols + cell.col] ?? 0) : 0;
  };
  const mainland = regionAt(60, 140);
  const zone = content.zones[SHOALS_ZONE]!;
  const somewhere = (from?: { x: number; z: number }, withinM = 0) => {
    for (;;) {
      const x = from ? from.x + rng.float(-withinM, withinM) : rng.float(1, zone.size.width - 1);
      const z = from
        ? from.z + rng.float(-withinM, withinM)
        : rng.float(northOf + 1, zone.size.depth - 1);
      if (isWalkable(nav, x, z) && z > northOf && regionAt(x, z) === mainland) return { x, z };
    }
  };
  const stones = (zone.waystones ?? []).filter(({ z }) => z > northOf).map(({ id }) => id);
  const arches = (zone.portals ?? []).filter(({ arrive }) => arrive.z > northOf);
  const offences: string[] = [];
  const waits: number[] = [];
  const late: string[] = [];
  const kinds: Record<string, number> = {};
  let rides = 0;
  sim.bus.on('tide.ride_changed', ({ riding }) => void (rides += riding ? 1 : 0));
  let lost = 0;
  let onFoot = 0;
  sim.bus.on('companions.changed', ({ reason, lost: isLost }) => {
    if (reason === 'on_foot') onFoot += 1;
    if (isLost) lost += 1;
  });

  const send = (friend: Friend, type: string, payload: unknown) =>
    sim.enqueue({ type, actor: friend.entity, payload });
  const setOff = (friend: Friend) => {
    const at = world.require(friend.entity, Position);
    const roll = rng.next();
    friend.trips += 1;
    friend.standsSince = null;
    friend.busyUntil = sim.clock.tick + 3;
    const count = (kind: string) => (kinds[kind] = (kinds[kind] ?? 0) + 1);
    if (roll < 0.08) {
      count('stone');
      const to = stones[rng.int(0, stones.length - 1)];
      sim.enqueue({
        type: TRAVEL_COMMANDS.jump,
        actor: null,
        payload: { entity: friend.entity, to },
      });
    } else if (roll < 0.12) {
      count('arch');
      const { arrive } = arches[rng.int(0, arches.length - 1)]!;
      sim.enqueue({
        type: GM_COMMANDS.teleport,
        actor: null,
        payload: { entity: friend.entity, ...arrive },
      });
    } else if (northOf > 0 && roll < 0.22) {
      // In the middle of the current.
      count('gully');
      let to = somewhere();
      for (let i = 0; i < 5000 && inTheWay(to.x, to.z) === null; i++) to = somewhere();
      sim.enqueue({
        type: GM_COMMANDS.teleport,
        actor: null,
        payload: { entity: friend.entity, ...to },
      });
    } else if (roll < 0.45) {
      // So that nobody spends the test on one road, and every kind of ground gets its turn.
      count('elsewhere');
      sim.enqueue({
        type: GM_COMMANDS.teleport,
        actor: null,
        payload: { entity: friend.entity, ...somewhere() },
      });
    } else if (roll < 0.6) {
      count('keys');
      send(friend, MOVEMENT_COMMANDS.steer, {
        angle: steerAngleOfHeading(rng.float(-3, 3)),
        seq: friend.trips * 1000,
      });
      friend.steersUntil = sim.clock.tick + rng.int(20, 80);
    } else {
      count('click');
      send(
        friend,
        MOVEMENT_COMMANDS.moveTo,
        somewhere(at, regionAt(at.x, at.z) === mainland && at.z > northOf ? 90 : 1500),
      );
    }
  };

  const budget = 40 * TRIPS * 10;
  for (let tick = 0; tick < budget && all.some(({ trips }) => trips < TRIPS / FRIENDS); tick++) {
    for (const friend of all) {
      const { entity, id, steersUntil } = friend;
      if (steersUntil !== null) {
        if (sim.clock.tick >= steersUntil) {
          send(friend, MOVEMENT_COMMANDS.steer, { angle: null, seq: friend.trips * 1000 + 1 });
          friend.steersUntil = null;
        } else if (sim.clock.tick % 3 === 0) {
          send(friend, MOVEMENT_COMMANDS.steer, { angle: 0, seq: friend.trips * 1000 });
        }
        continue;
      }
      if (isMoving(world, entity) || sim.clock.tick < friend.busyUntil) {
        friend.standsSince = null;
        continue;
      }
      const at = world.require(entity, Position);
      // Nobody can stand beside him there.
      const isOut = refused(at.x, at.z, 6) !== null || inTheWay(at.x, at.z) !== null;
      friend.standsSince ??= sim.clock.tick;
      const stood = sim.clock.tick - friend.standsSince;
      if (isOut) {
        // Long enough for a current to take him.
        if (stood > 60) setOff(friend);
        continue;
      }
      const view = companionOf(world, id)!;
      const his = view.entity === null ? undefined : world.get(view.entity, Position);
      const metres = his ? Math.hypot(his.x - at.x, his.z - at.z) : Infinity;
      if (metres <= follow.far_m) {
        waits.push(stood);
        setOff(friend);
      } else if (stood > limitTicks) {
        late.push(
          `${id} at ${at.x.toFixed(1)}, ${at.z.toFixed(1)}: ${view.mood}, ${metres.toFixed(1)} m`,
        );
        setOff(friend);
      }
    }
    sim.step();
    const out = companionsOut(world);
    expect(out.length).toBeLessThanOrEqual(content.balance.companions!.max_in_zone);
    for (const { entity } of out) {
      if (entity === null) continue;
      const { x, z } = world.require(entity, Position);
      const wrong = inTheWay(x, z) ?? refused(x, z, -1);
      if (wrong)
        offences.push(`${wrong} at ${x.toFixed(2)}, ${z.toFixed(2)} in tick ${sim.clock.tick}`);
      for (const def of [Mob, Health, Faction, Loot]) expect(world.has(entity, def)).toBe(false);
      expect(inventoryOf(world, entity)).toBeUndefined();
    }
  }
  const sorted = waits.sort((a, b) => a - b);
  return {
    offences,
    late,
    lost,
    onFoot,
    rides,
    kinds,
    trips: all.reduce((sum, { trips }) => sum + trips, 0),
    waited: sorted.length,
    p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
    hours: sim.clock.nowMs / 3_600_000,
  };
}

describe('a companion on the real map', () => {
  it('1 000 random ways over the whole zone: he is beside his friend within late_s + 10 s, never on ground he does not enter, and owns nothing', () => {
    const period = tidePeriodMs(content.zones[SHOALS_ZONE]!.tide!);
    const walked = strolls({ trips: 1000, worldMs: 40 * period });
    expect(walked).toMatchObject({ offences: [], late: [] });
    expect(walked.trips).toBeGreaterThanOrEqual(1000);
    expect(Object.keys(walked.kinds)).toHaveLength(5);
    // He gets through: hardly ever does he have to turn up anew without a journey.
    expect(walked.lost / walked.trips).toBeLessThan(0.02);
  }, 900_000);

  it('the same on the shoals while the gullies run: never in one of them, and after a ride he is there again', () => {
    const tide = content.zones[SHOALS_ZONE]!.tide!;
    const period = tidePeriodMs(tide);
    // The first minute of the ebb: everything is under water and runs out.
    const ebb = Array.from({ length: 1000 }, (_, i) => 40 * period + (i * period) / 1000).find(
      (ms) => tideAt(tide, ms).flow === -1 && tideAt(tide, ms - period / 1000).flow !== -1,
    )!;
    const walked = strolls({ trips: 400, worldMs: ebb, northOf: 1415 });
    expect(walked).toMatchObject({ offences: [], late: [] });
    expect(walked.rides).toBeGreaterThan(2);
  }, 900_000);
});
