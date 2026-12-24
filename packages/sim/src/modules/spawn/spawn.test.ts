/**
 * Scenario tests for `spawn` (docs/milestones/M3.md §5.5): "given seed 42 + a hand-made test map
 * with a mob area, when the zone is populated and mobs die, then these mobs, events and timers
 * follow". Deaths are simulated by emitting `vitals.died` directly (spawn does not need combat).
 */
import type { MapArea, Zone, ZoneMap, ZoneSpawn } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  createRng,
  type Command,
  type EmittedEvent,
  type EntityId,
  type Simulation,
} from '../../core';
import {
  contextOf,
  createTestContent,
  createTestMap,
  createTestMob,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
} from '../../testing';
import { MoveSpeed, movementModule } from '../movement';
import { presenceModule } from '../presence';
import { InZone, isWalkable, navGridFor, Position, spatialModule } from '../spatial';
import { CombatClock, CombatStats, Faction, Health, vitalsModule } from '../vitals';
import {
  callRare,
  LOOSE_SLOT,
  Mob,
  mobCount,
  mobTemplateOf,
  removeMob,
  SPAWN_COMMANDS,
  SPAWN_ERRORS,
  spawnMobAt,
  spawnModule,
} from './index';

const MODULES = [spatialModule, presenceModule, movementModule, vitalsModule, spawnModule];

const WOLF = createTestMob({
  id: 'mob.test_wolf',
  stats: { hp: 40, patk: 7, pdef: 3, atk_speed: 1.5, move_speed: 4.5, attack_range: 1.4 },
  respawnS: 3,
});

/** 24 x 24 cells (12 x 12 m); a wall block inside the den area. */
const MAP_ROWS = Array.from({ length: 24 }, (_, row) =>
  Array.from({ length: 24 }, (_, col) =>
    row >= 4 && row < 10 && col >= 4 && col < 10 ? '#' : '.',
  ).join(''),
);

function withAreas(map: ZoneMap, areas: MapArea[]): ZoneMap {
  return { ...map, areas };
}

const DEN: MapArea = { kind: 'mob_area', name: 'den', x: 1, z: 1, width: 6, depth: 6 };

function mapZone(spawns: Zone['spawns'], map: ZoneMap): Zone {
  return { ...createTestZone({ id: 'zone.test_den', spawn: { x: 11, z: 11 }, map }), spawns };
}

function newSim(options: { seed?: number; zone?: Zone; map?: ZoneMap; corpseS?: number } = {}) {
  const map = options.map ?? withAreas(createTestMap('map.test_den', MAP_ROWS), [DEN]);
  const zone = options.zone ?? mapZone([{ mob: WOLF.id, count: 4, area: 'den' }], map);
  const base = createTestContent();
  return createTestSimulation({
    modules: MODULES,
    seed: options.seed ?? 42,
    content: createTestContent({
      maps: { [map.id]: map },
      zones: { [zone.id]: zone },
      mobs: { [WOLF.id]: WOLF },
      balance: {
        ...base.balance,
        spawn: { corpse_s: options.corpseS ?? 1, spawn_attempts: 20 },
      },
    }),
  });
}

const populate = (payload: unknown, actor: EntityId | null = null): Command => ({
  type: SPAWN_COMMANDS.populate,
  actor,
  payload,
});

function ofType<K extends EmittedEvent['type']>(events: EmittedEvent[], type: K) {
  return events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
}

function populated(sim: Simulation, zoneId = 'zone.test_den') {
  sim.enqueue(populate({ zoneId }));
  const report = sim.step();
  expect(report.commands[0]?.result).toEqual({ ok: true });
  return report;
}

function positions(sim: Simulation): { x: number; z: number; heading: number }[] {
  return sim.world.query(Mob).map((e) => sim.world.require(e, Position));
}

function kill(sim: Simulation, entity: EntityId, killer: EntityId | null): void {
  const pos = sim.world.require(entity, Position);
  sim.bus.emit('vitals.died', { entity, killer, x: pos.x, z: pos.z });
}

describe('spawn.populate', () => {
  it('spawns every slot in order with all mob components', () => {
    const sim = newSim();
    const report = populated(sim);
    const spawned = ofType(report.events, 'spawn.mob_spawned');
    expect(spawned.map((e) => e.payload.slot)).toEqual([0, 1, 2, 3]);
    expect(mobCount(sim.world)).toBe(4);

    for (const { payload } of spawned) {
      const e = payload.entity;
      expect(sim.world.get(e, Mob)).toEqual({
        templateId: WOLF.id,
        slot: payload.slot,
        homeX: payload.x,
        homeZ: payload.z,
      });
      expect(sim.world.get(e, Position)).toEqual({
        x: payload.x,
        z: payload.z,
        heading: payload.heading,
      });
      expect(sim.world.get(e, InZone)).toEqual({ zoneId: 'zone.test_den' });
      expect(sim.world.get(e, Health)).toEqual({ hp: 40, maxHp: 40 });
      expect(sim.world.get(e, CombatStats)).toEqual({
        patk: 7,
        pdef: 3,
        atkSpeed: 1.5,
        attackRange: 1.4,
        // M7: magic attack / defence from the template (test mob: 0).
        matk: 0,
        mdef: 0,
      });
      expect(sim.world.get(e, Faction)).toEqual({ id: 'monster' });
      expect(sim.world.get(e, CombatClock)).toEqual({ lastMs: Number.NEGATIVE_INFINITY });
      expect(sim.world.get(e, MoveSpeed)).toEqual({ mps: 4.5 });
      expect(mobTemplateOf(sim.world, sim.content, e)).toBe(sim.content.mobs[WOLF.id]);
      expect(payload.heading).toBeGreaterThanOrEqual(0);
      expect(payload.heading).toBeLessThan(2 * Math.PI);
    }
  });

  it('places mobs inside the area on walkable cells only', () => {
    for (const seed of [1, 2, 3, 42, 99]) {
      const sim = newSim({ seed });
      populated(sim);
      const grid = navGridFor(sim.content, 'zone.test_den');
      for (const p of positions(sim)) {
        expect(isWalkable(grid, p.x, p.z)).toBe(true);
        expect(p.x).toBeGreaterThanOrEqual(DEN.x);
        expect(p.x).toBeLessThanOrEqual(DEN.x + DEN.width);
        expect(p.z).toBeGreaterThanOrEqual(DEN.z);
        expect(p.z).toBeLessThanOrEqual(DEN.z + DEN.depth);
      }
    }
  });

  it('is deterministic for a seed', () => {
    const a = newSim({ seed: 7 });
    const b = newSim({ seed: 7 });
    const c = newSim({ seed: 8 });
    populated(a);
    populated(b);
    populated(c);
    expect(positions(a)).toEqual(positions(b));
    expect(positions(a)).not.toEqual(positions(c));
  });

  it('supports the circle form in a zone without a map', () => {
    const zone: Zone = {
      ...createTestZone({ id: 'zone.test_open', spawn: { x: 50, z: 50 } }),
      spawns: [{ mob: WOLF.id, count: 10, center: { x: 30, z: 40 }, radius: 5 }],
    };
    const sim = newSim({ zone });
    populated(sim, zone.id);
    const all = positions(sim);
    expect(all).toHaveLength(10);
    for (const p of all) {
      expect(Math.sqrt((p.x - 30) ** 2 + (p.z - 40) ** 2)).toBeLessThanOrEqual(5);
    }
  });

  it('builds slots across spawn entries in content order', () => {
    const BOAR = createTestMob({ id: 'mob.test_boar' });
    const map = withAreas(createTestMap('map.test_den', MAP_ROWS), [DEN]);
    const zone = mapZone(
      [
        { mob: BOAR.id, count: 2, area: 'den' },
        { mob: WOLF.id, count: 1, area: 'den' },
      ],
      map,
    );
    const base = createTestContent();
    const sim = createTestSimulation({
      modules: MODULES,
      content: createTestContent({
        maps: { [map.id]: map },
        zones: { [zone.id]: zone },
        mobs: { [WOLF.id]: WOLF, [BOAR.id]: BOAR },
        balance: base.balance,
      }),
    });
    const spawned = ofType(populated(sim).events, 'spawn.mob_spawned');
    expect(spawned.map((e) => [e.payload.slot, e.payload.templateId])).toEqual([
      [0, BOAR.id],
      [1, BOAR.id],
      [2, WOLF.id],
    ]);
  });

  it('rejects a non-null actor, bad payloads, unknown zones and a second populate', () => {
    const sim = newSim();
    sim.enqueue(populate({ zoneId: 'zone.test_den' }, 1));
    sim.enqueue(populate({}));
    sim.enqueue(populate({ zoneId: '' }));
    sim.enqueue(populate(null));
    sim.enqueue(populate({ zoneId: 'zone.nowhere' }));
    sim.enqueue(populate({ zoneId: 'zone.test_den' }));
    sim.enqueue(populate({ zoneId: 'zone.test_den' }));
    const results = sim.step().commands.map((c) => c.result);
    expect(results).toEqual([
      { ok: false, reason: SPAWN_ERRORS.forbidden },
      { ok: false, reason: SPAWN_ERRORS.invalid_payload },
      { ok: false, reason: SPAWN_ERRORS.invalid_payload },
      { ok: false, reason: SPAWN_ERRORS.invalid_payload },
      { ok: false, reason: SPAWN_ERRORS.unknown_zone },
      { ok: true },
      { ok: false, reason: SPAWN_ERRORS.already_populated },
    ]);
    expect(mobCount(sim.world)).toBe(4);
  });

  it('falls back to the only walkable cell of an otherwise blocked area', () => {
    // 12 x 12 cells, all blocked except cell (col 3, row 2).
    const rows = Array.from({ length: 12 }, (_, row) =>
      Array.from({ length: 12 }, (_, col) => (row === 2 && col === 3 ? '.' : '#')).join(''),
    );
    const area: MapArea = { kind: 'mob_area', name: 'den', x: 0, z: 0, width: 6, depth: 6 };
    const map = withAreas(createTestMap('map.test_den', rows), [area]);
    const zone = {
      ...mapZone([{ mob: WOLF.id, count: 2, area: 'den' }], map),
      spawn_point: { x: 1.75, z: 1.25 },
    };
    const sim = newSim({ map, zone });
    populated(sim);
    for (const p of positions(sim)) {
      expect(Math.floor(p.x / 0.5)).toBe(3);
      expect(Math.floor(p.z / 0.5)).toBe(2);
    }
    expect(mobCount(sim.world)).toBe(2);
  });

  it('retries a slot after 5 s when no walkable spot exists', () => {
    const rows = Array.from({ length: 40 }, (_, row) =>
      Array.from({ length: 40 }, (_, col) => (row === 39 && col === 39 ? '.' : '#')).join(''),
    );
    const area: MapArea = { kind: 'mob_area', name: 'den', x: 0, z: 0, width: 2, depth: 2 };
    const map = withAreas(createTestMap('map.test_den', rows), [area]);
    const zone = {
      ...mapZone([{ mob: WOLF.id, count: 1, area: 'den' }], map),
      spawn_point: { x: 19.75, z: 19.75 },
    };
    const sim = newSim({ map, zone });
    populated(sim);
    expect(mobCount(sim.world)).toBe(0);
    // Each retry consumes draws but still finds nothing; it never throws.
    const log = eventLog(runTicks(sim, 60));
    expect(ofType(log, 'spawn.mob_spawned')).toHaveLength(0);
  });
});

describe('spawn death bookkeeping', () => {
  it('emits mob_killed, removes the corpse after corpse_s and respawns after respawn_s', () => {
    const sim = newSim({ corpseS: 1 });
    populated(sim); // t = 100
    const initial = sim.world.query(Mob);
    const victim = initial[0] as EntityId;
    const killer = 999;
    runTicks(sim, 4); // t = 500
    const victimPos = sim.world.require(victim, Position);
    kill(sim, victim, killer);
    const deathMs = sim.clock.nowMs;

    const reports = runTicks(sim, 40); // up to t = 4500
    const log = eventLog(reports);
    const killed = ofType(log, 'spawn.mob_killed');
    expect(killed.map((e) => e.payload)).toEqual([
      {
        entity: victim,
        templateId: WOLF.id,
        killer,
        x: victimPos.x,
        z: victimPos.z,
        xp: WOLF.xp,
        sp: WOLF.sp,
      },
    ]);

    const removedAt = reports.find((r) =>
      r.events.some((e) => e.type === 'spawn.mob_removed' && e.payload.entity === victim),
    )?.nowMs;
    expect(removedAt).toBe(deathMs + 1000);
    expect(sim.world.exists(victim)).toBe(false);

    const respawnReport = reports.find((r) => r.events.some((e) => e.type === 'spawn.mob_spawned'));
    expect(respawnReport?.nowMs).toBe(deathMs + 3000);
    const respawned = ofType(respawnReport?.events ?? [], 'spawn.mob_spawned')[0]?.payload;
    expect(respawned?.slot).toBe(0);
    expect(respawned?.entity).toBeGreaterThan(Math.max(...initial));
    expect(mobCount(sim.world)).toBe(4);

    // removal: mob_removed right before entity.destroyed
    const removalIndex = log.findIndex((e) => e.type === 'spawn.mob_removed');
    expect(log[removalIndex + 1]).toEqual({
      type: 'entity.destroyed',
      payload: { entity: victim },
    });
  });

  it('removes the corpse and respawns in the same tick when the times coincide', () => {
    const sim = newSim({ corpseS: 3 });
    populated(sim);
    const victim = sim.world.query(Mob)[1] as EntityId;
    kill(sim, victim, null);
    const reports = runTicks(sim, 30);
    const same = reports.find((r) => r.events.some((e) => e.type === 'spawn.mob_removed'));
    expect(same?.events.map((e) => e.type)).toEqual([
      'spawn.mob_removed',
      'entity.destroyed',
      'entity.created',
      'spawn.mob_spawned',
    ]);
  });

  it('ignores deaths of non-mob entities and of unknown entities', () => {
    const sim = newSim();
    populated(sim);
    const log = eventLog([sim.step()]);
    sim.bus.emit('vitals.died', { entity: 12345, killer: null, x: 0, z: 0 });
    expect(ofType(eventLog(runTicks(sim, 50)), 'spawn.mob_killed')).toHaveLength(0);
    expect(log).toEqual([]);
    expect(mobCount(sim.world)).toBe(4);
  });

  it('respawns a slot whose mob was destroyed by someone else', () => {
    const sim = newSim();
    populated(sim);
    const victim = sim.world.query(Mob)[2] as EntityId;
    sim.world.destroyEntity(victim);
    const at = sim.clock.nowMs;
    const reports = runTicks(sim, 40);
    const spawned = reports.find((r) => r.events.some((e) => e.type === 'spawn.mob_spawned'));
    expect(spawned?.nowMs).toBe(at + 3000);
    expect(mobCount(sim.world)).toBe(4);
  });
});

describe('rare spawns (M5)', () => {
  const ELDER = createTestMob({
    id: 'mob.test_elder',
    rank: 'rare',
    stats: { hp: 90, patk: 12, pdef: 6, atk_speed: 1.2, move_speed: 4, attack_range: 1.6 },
    respawnS: 7,
  });

  /** A corner of its own away from the den. */
  const LAIR = { center: { x: 9.5, z: 9.5 }, radius: 1 };

  function rareSim(
    chance: number | null,
    seed = 42,
    lair?: typeof LAIR,
    neighbours: ZoneSpawn[] = [],
  ) {
    const map = withAreas(createTestMap('map.test_den', MAP_ROWS), [DEN]);
    const spawn =
      chance === null
        ? { mob: WOLF.id, count: 4, area: 'den' }
        : { mob: WOLF.id, count: 4, area: 'den', rare: { mob: ELDER.id, chance, lair } };
    const zone = mapZone([spawn, ...neighbours], map);
    const base = createTestContent();
    return createTestSimulation({
      modules: MODULES,
      seed,
      content: createTestContent({
        maps: { [map.id]: map },
        zones: { [zone.id]: zone },
        mobs: { [WOLF.id]: WOLF, [ELDER.id]: ELDER },
        balance: {
          ...base.balance,
          spawn: { corpse_s: 1, spawn_attempts: 20, rare_arrival_s: 2 },
        },
      }),
    });
  }

  const templates = (sim: Simulation) =>
    sim.world.query(Mob).map((e) => sim.world.require(e, Mob).templateId);

  it('chance 1 always spawns the rare template, chance 0 never', () => {
    const always = rareSim(1);
    const report = populated(always);
    expect(templates(always)).toEqual([ELDER.id, ELDER.id, ELDER.id, ELDER.id]);
    expect(ofType(report.events, 'spawn.mob_spawned').map((e) => e.payload.templateId)).toEqual([
      ELDER.id,
      ELDER.id,
      ELDER.id,
      ELDER.id,
    ]);
    expect(always.world.require(always.world.query(Mob)[0] as EntityId, Health)).toEqual({
      hp: 90,
      maxHp: 90,
    });
    const never = rareSim(0);
    populated(never);
    expect(templates(never)).toEqual([WOLF.id, WOLF.id, WOLF.id, WOLF.id]);
  });

  it('a rare mob with a lair lives there, one at a time, and its ground keeps every ordinary mob', () => {
    const sim = rareSim(1, 42, LAIR);
    populated(sim);
    const inLair = () =>
      sim.world.query(Mob).filter((entity) => {
        const { homeX, homeZ } = sim.world.require(entity, Mob);
        return Math.hypot(homeX - LAIR.center.x, homeZ - LAIR.center.z) <= LAIR.radius;
      });
    expect(templates(sim)).toEqual([ELDER.id, WOLF.id, WOLF.id, WOLF.id, WOLF.id]);
    expect(inLair()).toEqual([sim.world.query(Mob)[0]]);
    // The wolves come back to the den, however often they fall.
    for (let round = 0; round < 3; round++) {
      for (const entity of sim.world.query(Mob).slice(1)) kill(sim, entity, null);
      runTicks(sim, 40);
      expect(templates(sim).filter((id) => id === ELDER.id)).toHaveLength(1);
      expect(templates(sim).filter((id) => id === WOLF.id)).toHaveLength(4);
      expect(inLair()).toHaveLength(1);
    }
    // The elder itself has no slot: its corpse goes and the next one comes only with a wolf.
    kill(sim, inLair()[0]!, null);
    runTicks(sim, 100);
    expect(templates(sim)).toEqual([WOLF.id, WOLF.id, WOLF.id, WOLF.id]);
    kill(sim, sim.world.query(Mob)[0]!, null);
    runTicks(sim, 40);
    expect(templates(sim).filter((id) => id === ELDER.id)).toHaveLength(1);
    expect(templates(sim).filter((id) => id === WOLF.id)).toHaveLength(4);
  });

  it('no second rare mob comes by chance into the lair while a called one is on its way', () => {
    const sim = rareSim(1, 42, LAIR);
    populated(sim);
    const [elder, first, second] = sim.world.query(Mob) as [EntityId, EntityId, EntityId];
    kill(sim, elder, null);
    // `second` respawns by itself before the called one comes in the slot of `first`.
    kill(sim, second, null);
    runTicks(sim, 25);
    kill(sim, first, null);
    expect(callRare(contextOf(sim), first, ELDER.id, [0])).toBe(true);
    let most = 0;
    for (let i = 0; i < 80; i++) {
      sim.step();
      most = Math.max(most, templates(sim).filter((id) => id === ELDER.id).length);
    }
    expect(most).toBe(1);
    expect(templates(sim).filter((id) => id === WOLF.id)).toHaveLength(4);
  });

  it('a neighbour calls the rare mob into its lair too, and comes back in its own time', () => {
    const sim = rareSim(0, 42, LAIR, [{ mob: WOLF.id, count: 1, area: 'den' }]);
    populated(sim);
    const neighbour = sim.world.query(Mob).at(-1)!;
    kill(sim, neighbour, null);
    expect(callRare(contextOf(sim), neighbour, ELDER.id, [0, 1])).toBe(true);
    runTicks(sim, 25);
    expect(templates(sim)).toEqual([WOLF.id, WOLF.id, WOLF.id, WOLF.id, ELDER.id]);
    const { homeX, homeZ, slot } = sim.world.require(sim.world.query(Mob).at(-1)!, Mob);
    expect(Math.hypot(homeX - LAIR.center.x, homeZ - LAIR.center.z)).toBeLessThanOrEqual(1);
    expect(slot).toBe(LOOSE_SLOT);
    runTicks(sim, 30);
    expect(templates(sim).filter((id) => id === WOLF.id)).toHaveLength(5);
  });

  it('rolls once per (re)spawn of a slot with rare: deterministic per seed', () => {
    const picks = (seed: number) => {
      const sim = rareSim(0.5, seed);
      populated(sim);
      const first = templates(sim);
      for (const mob of sim.world.query(Mob)) kill(sim, mob, null);
      runTicks(sim, 100);
      return [...first, ...templates(sim)];
    };
    const a = picks(42);
    expect(a).toEqual(picks(42));
    expect(a).toHaveLength(8);
    expect(a).toContain(ELDER.id);
    expect(a).toContain(WOLF.id);
  });

  it('slots without rare draw nothing extra: chance 0 changes the stream, no rare keeps it', () => {
    // Same positions as the pre-M5 behaviour without `rare` (one draw fewer per spawn).
    const plain = rareSim(null);
    populated(plain);
    const reference = newSim();
    populated(reference);
    expect(positions(plain)).toEqual(positions(reference));
    const zero = rareSim(0);
    populated(zero);
    expect(positions(zero)).not.toEqual(positions(reference));
  });

  it('a dead rare mob respawns after its own respawn_s; its corpse removal names its template', () => {
    const sim = rareSim(1);
    populated(sim);
    const victim = sim.world.query(Mob)[0] as EntityId;
    const at = sim.clock.nowMs;
    kill(sim, victim, null);
    const reports = runTicks(sim, 80);
    const removed = ofType(eventLog(reports), 'spawn.mob_removed');
    expect(removed[0]?.payload).toEqual({ entity: victim, templateId: ELDER.id });
    const respawned = reports.find((r) => r.events.some((e) => e.type === 'spawn.mob_spawned'));
    expect(respawned?.nowMs).toBe(at + 7000);
  });

  it('a rare mob destroyed by someone else respawns after its own respawn_s', () => {
    const sim = rareSim(1);
    populated(sim);
    const victim = sim.world.query(Mob)[1] as EntityId;
    sim.world.destroyEntity(victim);
    const at = sim.clock.nowMs;
    const reports = runTicks(sim, 80);
    const respawned = reports.find((r) => r.events.some((e) => e.type === 'spawn.mob_spawned'));
    expect(respawned?.nowMs).toBe(at + 7000);
  });

  it('refuses a rare spawn that references an unknown mob', () => {
    const map = withAreas(createTestMap('map.test_den', MAP_ROWS), [DEN]);
    const zone = mapZone(
      [{ mob: WOLF.id, count: 1, area: 'den', rare: { mob: 'mob.test_ghost', chance: 0.5 } }],
      map,
    );
    const sim = createTestSimulation({
      modules: MODULES,
      content: createTestContent({
        maps: { [map.id]: map },
        zones: { [zone.id]: zone },
        mobs: { [WOLF.id]: WOLF },
      }),
    });
    sim.enqueue(populate({ zoneId: zone.id }));
    expect(() => sim.step()).toThrow(/unknown rare mob/);
  });
});

describe('spawnMobAt and removeMob (M5.1)', () => {
  const at = (sim: Simulation, x: number, z: number, heading?: number) =>
    spawnMobAt(contextOf(sim), {
      templateId: WOLF.id,
      zoneId: 'zone.test_den',
      x,
      z,
      ...(heading === undefined ? {} : { heading }),
    });

  it('spawns one slot-less mob with every component, snapped to a walkable cell, without rng', () => {
    const sim = newSim();
    const rngBefore = createRng(42);
    const entity = at(sim, 1.1, 1.2, 1.5);
    expect(entity).not.toBeNull();
    const e = entity as EntityId;
    expect(sim.world.get(e, Mob)).toEqual({
      templateId: WOLF.id,
      slot: -1,
      homeX: 1.1,
      homeZ: 1.2,
    });
    expect(sim.world.get(e, Position)).toEqual({ x: 1.1, z: 1.2, heading: 1.5 });
    expect(sim.world.get(e, InZone)).toEqual({ zoneId: 'zone.test_den' });
    expect(sim.world.get(e, Health)).toEqual({ hp: 40, maxHp: 40 });
    expect(sim.world.has(e, CombatStats)).toBe(true);
    expect(sim.world.get(e, Faction)).toEqual({ id: 'monster' });
    expect(sim.world.has(e, CombatClock)).toBe(true);
    expect(sim.world.get(e, MoveSpeed)).toEqual({ mps: 4.5 });
    const report = sim.step();
    expect(ofType(report.events, 'spawn.mob_spawned').map((x) => x.payload)).toEqual([
      { entity: e, templateId: WOLF.id, slot: -1, x: 1.1, z: 1.2, heading: 1.5 },
    ]);
    // The simulation's stream did not move (no spawn module draw).
    expect(sim.rng.next()).toBe(rngBefore.next());
    // Inside the wall block (2..5 m): snapped to the nearest walkable cell within snap_radius_m.
    const snapped = at(sim, 3.5, 3.5) as EntityId;
    const p = sim.world.require(snapped, Position);
    expect(isWalkable(navGridFor(sim.content, 'zone.test_den'), p.x, p.z)).toBe(true);
    expect(Math.hypot(p.x - 3.5, p.z - 3.5)).toBeLessThanOrEqual(2);
  });

  it('returns null without a walkable cell near and throws for unknown templates', () => {
    const sim = newSim({
      map: createTestMap(
        'map.test_den',
        Array.from({ length: 24 }, (_, row) => (row < 20 ? '#'.repeat(24) : '.'.repeat(24))),
      ),
      zone: mapZone(
        [],
        createTestMap(
          'map.test_den',
          Array.from({ length: 24 }, (_, row) => (row < 20 ? '#'.repeat(24) : '.'.repeat(24))),
        ),
      ),
    });
    expect(at(sim, 3, 3)).toBeNull();
    expect(() =>
      spawnMobAt(contextOf(sim), { templateId: 'mob.ghost', zoneId: 'zone.test_den', x: 1, z: 11 }),
    ).toThrow(/unknown mob/);
  });

  it('a dead slot-less mob never respawns; its corpse goes after corpse_s', () => {
    const sim = newSim({ corpseS: 1 });
    const e = at(sim, 11, 11) as EntityId;
    sim.step();
    kill(sim, e, null);
    const reports = runTicks(sim, 30);
    const events = eventLog(reports);
    expect(ofType(events, 'spawn.mob_removed').map((r) => r.payload)).toEqual([
      { entity: e, templateId: WOLF.id },
    ]);
    expect(ofType(events, 'spawn.mob_spawned')).toEqual([]);
    expect(sim.world.exists(e)).toBe(false);
  });

  it('removeMob removes a mob now (slot mobs respawn as usual, loose corpses are forgotten)', () => {
    const sim = newSim({ corpseS: 5 });
    populated(sim);
    const slotMob = sim.world.query(Mob)[0] as EntityId;
    const loose = at(sim, 11, 11) as EntityId;
    kill(sim, loose, null);
    expect(removeMob(contextOf(sim), loose)).toBe(true);
    expect(removeMob(contextOf(sim), slotMob)).toBe(true);
    expect(removeMob(contextOf(sim), loose)).toBe(false);
    expect(removeMob(contextOf(sim), 9999)).toBe(false);
    const events = eventLog(runTicks(sim, 40));
    // The loose spawn (reported in the next step), then the slot's respawn (respawn_s 3); the loose
    // corpse was not removed a second time.
    expect(ofType(events, 'spawn.mob_spawned').map((s) => s.payload.slot)).toEqual([-1, 0]);
    expect(ofType(events, 'spawn.mob_removed').map((r) => r.payload.entity)).toEqual([
      loose,
      slotMob,
    ]);
  });
});
