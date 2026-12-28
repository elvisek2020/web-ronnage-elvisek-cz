/**
 * Scenario tests for `progression` (docs/milestones/M4.md §5.3): "given seed 42 + an open test zone,
 * a test class and passive test mobs, when players spawn with saved progress and kill mobs, then
 * these levels, XP/SP, stats and events follow". Never uses the real game content (test XP table:
 * round(100 * L^2), max_level 10).
 */
import type { ContentBundle, Mob as MobTemplate } from '@ronnage/content-schema';
import { derivePlayerStats } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { EmittedEvent, EntityId, Simulation } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMob,
  createTestSimulation,
  createTestZone,
  TEST_PROGRESSION_RULES,
} from '../../testing';
import { combatModule } from '../combat';
import { movementModule } from '../movement';
import { partyModule } from '../party';
import {
  findPlayerEntity,
  PRESENCE_COMMANDS,
  presenceModule,
  type SpawnPayload,
} from '../presence';
import { spatialModule } from '../spatial';
import { Mob, SPAWN_COMMANDS, spawnModule } from '../spawn';
import {
  applyDamage,
  CombatStats,
  Dead,
  gearBonusOfEntity,
  Health,
  Mana,
  setGearBonus,
  vitalsModule,
} from '../vitals';
import {
  Experience,
  grantXp,
  Level,
  progressionModule,
  progressOf,
  refreshStats,
  setXpFactor,
  StatSheet,
  statSheetOf,
  xpFactorOf,
} from './index';

const MODULES = [
  spatialModule,
  movementModule,
  presenceModule,
  vitalsModule,
  combatModule,
  spawnModule,
  partyModule, // D1: progression asks it
  progressionModule,
];
const MAX_LEVEL = 10;

const ZONE_BASE = createTestZone({
  id: 'zone.test_open',
  spawn: { x: 50, z: 50 },
  size: { width: 200, depth: 200 },
});
const CLASS = createTestClass({
  id: 'class.test_fighter',
  zoneId: ZONE_BASE.id,
  baseHp: 100,
  baseMp: 50,
  combat: { patk: 15, pdef: 10, atk_speed: 1, attack_range: 2 },
  growth: { patk: 2, pdef: 1 },
});

const passive = { type: 'passive' as const, aggro_range: 0 };
/** Level 1, exactly the level-1 requirement (100 XP). */
const PUP = createTestMob({ id: 'mob.test_pup', level: 1, ai: passive, xp: 100, sp: 4 });
/** Level 2, 40 XP / 3 SP (the M4.md §4.3 example). */
const CUB = createTestMob({ id: 'mob.test_cub', level: 2, ai: passive, xp: 40, sp: 3 });
/** Level 1, enough for several levels at once (100 + 400 + 900 + 50). */
const ELDER = createTestMob({ id: 'mob.test_elder', level: 1, ai: passive, xp: 1450, sp: 20 });
const MOBS: MobTemplate[] = [PUP, CUB, ELDER];

function content(overrides: { deathPenalty?: number } = {}): ContentBundle {
  const zone = {
    ...ZONE_BASE,
    spawns: MOBS.map((m, i) => ({
      mob: m.id,
      count: 1,
      center: { x: 80 + i * 10, z: 80 },
      radius: 0,
    })),
  };
  const base = createTestContent();
  return createTestContent({
    zones: { [zone.id]: zone },
    classes: { [CLASS.id]: CLASS },
    mobs: Object.fromEntries(MOBS.map((m) => [m.id, m])),
    balance: {
      ...base.balance,
      progression: {
        ...TEST_PROGRESSION_RULES,
        death_xp_penalty_pct: overrides.deathPenalty ?? 0,
      },
    },
  });
}

interface World {
  sim: Simulation;
  log: EmittedEvent[];
}

function newWorld(seed = 42, deathPenalty?: number): World {
  const sim = createTestSimulation({
    modules: MODULES,
    seed,
    content: content(deathPenalty === undefined ? {} : { deathPenalty }),
  });
  const log: EmittedEvent[] = [];
  sim.bus.onAny((e) => log.push(e));
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_BASE.id } });
  sim.step();
  return { sim, log };
}

function spawnPlayer(
  { sim }: World,
  overrides: Partial<SpawnPayload> = {},
  characterId = 'char-a',
): EntityId {
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId,
      name: 'Bořivoj',
      classId: CLASS.id,
      zoneId: ZONE_BASE.id,
      position: { x: 50, z: 50, heading: 0 },
      ...overrides,
    } satisfies SpawnPayload,
  });
  const report = sim.step();
  expect(report.commands[0]?.result).toEqual({ ok: true });
  const entity = findPlayerEntity(sim.world, characterId);
  if (entity === undefined) throw new Error('player expected');
  return entity;
}

function mobOf({ sim }: World, templateId: string): EntityId {
  const entity = sim.world.query(Mob).find((e) => sim.world.get(e, Mob)?.templateId === templateId);
  if (entity === undefined) throw new Error(`mob ${templateId} expected`);
  return entity;
}

/** Kills the mob with a single blow credited to `killer`; returns the events of the kill. */
function kill(world: World, templateId: string, killer: EntityId | null): EmittedEvent[] {
  const mob = mobOf(world, templateId);
  const from = world.log.length;
  applyDamage(contextOf(world.sim), mob, 1_000_000, killer);
  return world.log.slice(from);
}

const progressEvents = (events: EmittedEvent[]) =>
  events.filter((e) => e.type.startsWith('progression.'));

describe('progression on presence.player_entered', () => {
  it('given no saved progress, starts at level 1 with 0 XP/SP and the level-1 sheet', () => {
    const world = newWorld();
    const e = spawnPlayer(world);
    const { sim } = world;
    expect(sim.world.get(e, Level)).toEqual({ level: 1 });
    expect(sim.world.get(e, Experience)).toEqual({ xp: 0, sp: 0 });
    expect(progressOf(sim.world, sim.content, e)).toEqual({
      level: 1,
      xp: 0,
      xpToNext: 100,
      sp: 0,
    });
    expect(statSheetOf(sim.world, e)).toEqual({
      attributes: CLASS.attributes,
      stats: derivePlayerStats(CLASS, 1, sim.content.balance),
    });
    expect(statSheetOf(sim.world, e)?.stats).toMatchObject({ maxHp: 100, patk: 15, pdef: 10 });
    expect(progressEvents(world.log)).toEqual([]);
  });

  it.each([
    ['level above the cap', { level: 99, xp: 500, sp: 2 }, { level: MAX_LEVEL, xp: 0, sp: 2 }],
    ['xp over the requirement', { level: 2, xp: 9999, sp: 0 }, { level: 2, xp: 399, sp: 0 }],
    ['negative values', { level: -3, xp: -50, sp: -5 }, { level: 1, xp: 0, sp: 0 }],
    ['fractions', { level: 3.9, xp: 12.7, sp: 3.7 }, { level: 3, xp: 12, sp: 3 }],
  ])('given %s, clamps the saved progress', (_, progress, expected) => {
    const world = newWorld();
    const e = spawnPlayer(world, { progress });
    expect(world.sim.world.get(e, Level)).toEqual({ level: expected.level });
    expect(world.sim.world.get(e, Experience)).toEqual({ xp: expected.xp, sp: expected.sp });
  });

  it('at the cap reports xpToNext 0, and vitals/StatSheet use the same level', () => {
    const world = newWorld();
    const e = spawnPlayer(world, { progress: { level: MAX_LEVEL, xp: 0, sp: 0 } });
    const { sim } = world;
    expect(progressOf(sim.world, sim.content, e)).toEqual({
      level: MAX_LEVEL,
      xp: 0,
      xpToNext: 0,
      sp: 0,
    });
    // base 100 + 9 * hp_per_level 10; patk 15 + 9 * 2.
    expect(sim.world.get(e, Health)).toEqual({ hp: 190, maxHp: 190 });
    expect(statSheetOf(sim.world, e)?.stats).toMatchObject({ maxHp: 190, patk: 33, pdef: 19 });
    expect(sim.world.get(e, CombatStats)).toMatchObject({ patk: 33, pdef: 19 });
  });

  it('a character saved dead keeps its level (respawned alive at full HP of that level)', () => {
    const world = newWorld();
    const e = spawnPlayer(world, {
      vitals: { hp: 0, mp: 0 },
      progress: { level: 4, xp: 10, sp: 1 },
    });
    expect(world.sim.world.get(e, Level)).toEqual({ level: 4 });
    expect(world.sim.world.get(e, Health)).toEqual({ hp: 130, maxHp: 130 });
  });
});

describe('progression on spawn.mob_killed', () => {
  it('gives the killer the mob XP/SP (xp_gained with the mob as source)', () => {
    const world = newWorld();
    const e = spawnPlayer(world);
    const cub = mobOf(world, CUB.id);
    const events = kill(world, CUB.id, e);
    expect(progressEvents(events)).toEqual([
      {
        type: 'progression.xp_gained',
        payload: { entity: e, xp: 40, sp: 3, source: cub, level: 1, totalXpInLevel: 40 },
      },
    ]);
    const { sim } = world;
    expect(progressOf(sim.world, sim.content, e)).toEqual({
      level: 1,
      xp: 40,
      xpToNext: 100,
      sp: 3,
    });
  });

  it('reaching the threshold exactly levels up: xp 0, leveled_up before xp_gained, refill, new stats', () => {
    const world = newWorld();
    const e = spawnPlayer(world, { vitals: { hp: 30, mp: 5 } });
    const { sim } = world;
    const events = kill(world, PUP.id, e);
    expect(progressEvents(events).map((ev) => ev.type)).toEqual([
      'progression.leveled_up',
      'progression.xp_gained',
    ]);
    expect(progressEvents(events)[0]?.payload).toEqual({ entity: e, level: 2, previousLevel: 1 });
    expect(progressEvents(events)[1]?.payload).toMatchObject({ xp: 100, sp: 4, level: 2 });
    expect(progressOf(sim.world, sim.content, e)).toEqual({
      level: 2,
      xp: 0,
      xpToNext: 400,
      sp: 4,
    });
    expect(sim.world.get(e, Health)).toEqual({ hp: 110, maxHp: 110 });
    expect(sim.world.get(e, Mana)).toEqual({ mp: 55, maxMp: 55 });
    expect(sim.world.get(e, CombatStats)).toMatchObject({ patk: 17, pdef: 11, critChance: 0.08 });
    expect(sim.world.get(e, StatSheet)?.stats).toEqual(
      derivePlayerStats(CLASS, 2, sim.content.balance),
    );
  });

  it('one grant over several levels emits a single leveled_up with previousLevel 1', () => {
    const world = newWorld();
    const e = spawnPlayer(world);
    const events = progressEvents(kill(world, ELDER.id, e));
    expect(events.map((ev) => ev.type)).toEqual([
      'progression.leveled_up',
      'progression.xp_gained',
    ]);
    expect(events[0]?.payload).toEqual({ entity: e, level: 4, previousLevel: 1 });
    const { sim } = world;
    expect(progressOf(sim.world, sim.content, e)).toEqual({
      level: 4,
      xp: 50,
      xpToNext: 1600,
      sp: 20,
    });
    expect(sim.world.get(e, Health)).toEqual({ hp: 130, maxHp: 130 });
  });

  it('caps at max_level: xp 0, further XP dropped, SP still added', () => {
    const world = newWorld();
    const e = spawnPlayer(world, { progress: { level: MAX_LEVEL - 1, xp: 8000, sp: 0 } });
    const { sim } = world;
    const ctx = contextOf(sim);
    expect(grantXp(ctx, e, 500, 1, null)).toEqual({ level: MAX_LEVEL, xp: 0, sp: 1, gained: 1 });
    const from = world.log.length;
    expect(grantXp(ctx, e, 1000, 5, null)).toEqual({ level: MAX_LEVEL, xp: 0, sp: 6, gained: 0 });
    expect(progressEvents(world.log.slice(from))).toEqual([
      {
        type: 'progression.xp_gained',
        payload: { entity: e, xp: 1000, sp: 5, source: null, level: MAX_LEVEL, totalXpInLevel: 0 },
      },
    ]);
    expect(progressOf(sim.world, sim.content, e)).toEqual({
      level: MAX_LEVEL,
      xp: 0,
      xpToNext: 0,
      sp: 6,
    });
  });

  it('a mob 3+ levels below gives reduced XP/SP, never below min_factor', () => {
    // Player 5 vs mob 2: one level over the 2 free ones -> x0.75 -> 30 XP / 2 SP.
    const world = newWorld();
    const e = spawnPlayer(world, { progress: { level: 5, xp: 0, sp: 0 } });
    expect(progressEvents(kill(world, CUB.id, e))[0]?.payload).toMatchObject({ xp: 30, sp: 2 });
    // Player 9 vs mob 2: factor max(0.1, 1 - 0.25 * 5) = 0.1 -> 4 XP / 0 SP.
    const low = newWorld();
    const p = spawnPlayer(low, { progress: { level: 9, xp: 0, sp: 0 } });
    expect(progressEvents(kill(low, CUB.id, p))[0]?.payload).toMatchObject({ xp: 4, sp: 0 });
    expect(low.sim.world.get(p, Experience)).toEqual({ xp: 4, sp: 0 });
  });

  it('a mob within free levels (or higher) gives the full reward', () => {
    const world = newWorld();
    const e = spawnPlayer(world, { progress: { level: 4, xp: 0, sp: 0 } });
    expect(progressEvents(kill(world, CUB.id, e))[0]?.payload).toMatchObject({ xp: 40, sp: 3 });
  });

  it('a killer that is dead at kill time still gets XP but stays dead at hp 0', () => {
    const world = newWorld();
    const e = spawnPlayer(world);
    const { sim } = world;
    applyDamage(contextOf(sim), e, 1_000_000, null);
    expect(sim.world.has(e, Dead)).toBe(true);
    const events = progressEvents(kill(world, PUP.id, e));
    expect(events.map((ev) => ev.type)).toEqual([
      'progression.leveled_up',
      'progression.xp_gained',
    ]);
    expect(sim.world.get(e, Level)).toEqual({ level: 2 });
    expect(sim.world.get(e, Health)).toEqual({ hp: 0, maxHp: 110 });
    expect(sim.world.has(e, Dead)).toBe(true);
  });

  it('ignores kills without a killer or by an entity without Level', () => {
    const world = newWorld();
    const e = spawnPlayer(world);
    expect(progressEvents(kill(world, CUB.id, null))).toEqual([]);
    const other = mobOf(world, ELDER.id);
    expect(progressEvents(kill(world, PUP.id, other))).toEqual([]);
    expect(world.sim.world.get(e, Experience)).toEqual({ xp: 0, sp: 0 });
  });

  it('is deterministic: the same seed and kills give the same event log', () => {
    const run = () => {
      const world = newWorld(42);
      const a = spawnPlayer(world);
      const b = spawnPlayer(world, { progress: { level: 6, xp: 0, sp: 0 } }, 'char-b');
      kill(world, CUB.id, a);
      kill(world, PUP.id, b);
      kill(world, ELDER.id, a);
      for (let i = 0; i < 50; i++) world.sim.step();
      return world.log;
    };
    expect(run()).toEqual(run());
  });
});

describe('grantXp / progressOf / statSheetOf', () => {
  it('returns null / undefined for entities without Level/Experience', () => {
    const world = newWorld();
    const { sim } = world;
    const mob = mobOf(world, CUB.id);
    expect(grantXp(contextOf(sim), mob, 100, 1, null)).toBeNull();
    expect(grantXp(contextOf(sim), 9999, 100, 1, null)).toBeNull();
    expect(progressOf(sim.world, sim.content, mob)).toBeUndefined();
    expect(statSheetOf(sim.world, mob)).toBeUndefined();
    expect(progressOf(sim.world, sim.content, 9999)).toBeUndefined();
  });

  it('floors amounts, treats negative/non-finite as 0 and emits nothing for an empty grant', () => {
    const world = newWorld();
    const e = spawnPlayer(world);
    const ctx = contextOf(world.sim);
    const from = world.log.length;
    expect(grantXp(ctx, e, Number.NaN, -3, null)).toEqual({ level: 1, xp: 0, sp: 0, gained: 0 });
    expect(grantXp(ctx, e, Number.POSITIVE_INFINITY, 0.9, null)).toEqual({
      level: 1,
      xp: 0,
      sp: 0,
      gained: 0,
    });
    expect(progressEvents(world.log.slice(from))).toEqual([]);
    expect(grantXp(ctx, e, 12.9, 1.5, null)).toEqual({ level: 1, xp: 12, sp: 1, gained: 0 });
  });
});

describe('death XP penalty', () => {
  it('is 0 in M4: dying keeps level and XP', () => {
    const world = newWorld();
    const e = spawnPlayer(world, { progress: { level: 3, xp: 500, sp: 2 } });
    applyDamage(contextOf(world.sim), e, 1_000_000, null);
    expect(world.sim.world.get(e, Experience)).toEqual({ xp: 500, sp: 2 });
    expect(world.sim.world.get(e, Level)).toEqual({ level: 3 });
  });

  it('when configured, takes a share of the level requirement (never below 0, no level loss)', () => {
    const world = newWorld(42, 0.1);
    const e = spawnPlayer(world, { progress: { level: 3, xp: 500, sp: 2 } });
    applyDamage(contextOf(world.sim), e, 1_000_000, null);
    // 10 % of 900 = 90.
    expect(world.sim.world.get(e, Experience)).toEqual({ xp: 410, sp: 2 });
    const low = newWorld(42, 0.1);
    const p = spawnPlayer(low, { progress: { level: 3, xp: 20, sp: 0 } });
    applyDamage(contextOf(low.sim), p, 1_000_000, null);
    expect(low.sim.world.get(p, Experience)).toEqual({ xp: 0, sp: 0 });
    expect(low.sim.world.get(p, Level)).toEqual({ level: 3 });
  });
});

describe('M5: equipment bonuses', () => {
  it('refreshStats applies the gear bonus without refilling and emits stats_changed once', () => {
    const world = newWorld();
    const a = spawnPlayer(world);
    const { sim } = world;
    const ctx = contextOf(sim);
    const base = statSheetOf(sim.world, a)?.stats;
    applyDamage(ctx, a, 30, null);
    setGearBonus(sim.world, a, {
      ...gearBonusOfEntity(sim.world, a),
      patk: 5,
      maxHp: 20,
      atkSpeedPct: 50,
    });
    world.log.length = 0;
    refreshStats(ctx, a);
    const stats = statSheetOf(sim.world, a)?.stats;
    expect(stats?.patk).toBe((base?.patk ?? 0) + 5);
    expect(stats?.maxHp).toBe((base?.maxHp ?? 0) + 20);
    expect(stats?.atkSpeed).toBe(1.5);
    expect(sim.world.require(a, CombatStats).patk).toBe(stats?.patk);
    expect(sim.world.require(a, Health)).toEqual({ hp: 70, maxHp: 120 });
    expect(world.log.filter((e) => e.type === 'progression.stats_changed')).toHaveLength(1);
    refreshStats(ctx, a);
    expect(world.log.filter((e) => e.type === 'progression.stats_changed')).toHaveLength(1);
    refreshStats(ctx, 9999); // unknown entity: no-op
  });

  it('a level-up keeps the gear bonus in the derived stats', () => {
    const world = newWorld();
    const a = spawnPlayer(world);
    const { sim } = world;
    setGearBonus(sim.world, a, { ...gearBonusOfEntity(sim.world, a), patk: 7 });
    refreshStats(contextOf(sim), a);
    grantXp(contextOf(sim), a, 100, 0, null);
    const expected = derivePlayerStats(CLASS, 2, sim.content.balance, {
      ...gearBonusOfEntity(sim.world, a),
    });
    expect(statSheetOf(sim.world, a)?.stats).toEqual(expected);
    expect(expected.patk).toBe(derivePlayerStats(CLASS, 2, sim.content.balance).patk + 7);
  });
});

describe('M5.1: XP boost factor', () => {
  const boosted = (maxFactor: number | null): World => {
    const base = content();
    const sim = createTestSimulation({
      modules: MODULES,
      content:
        maxFactor === null
          ? base
          : {
              ...base,
              events: {
                timezone: 'Europe/Prague',
                invasions: [],
                xp_boost: { max_factor: maxFactor, manual_max_hours: 1, windows: [] },
                schedule: { invasions: [] },
              },
            },
    });
    const log: EmittedEvent[] = [];
    sim.bus.onAny((e) => log.push(e));
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_BASE.id } });
    sim.step();
    return { sim, log };
  };

  it('setXpFactor clamps to the content max_factor (1 without an events part)', () => {
    const world = boosted(2);
    const ctx = contextOf(world.sim);
    expect(xpFactorOf(world.sim.world)).toBe(1);
    expect(setXpFactor(ctx, 1.55)).toBe(1.6);
    expect(setXpFactor(ctx, 5)).toBe(2);
    expect(xpFactorOf(world.sim.world)).toBe(2);
    expect(setXpFactor(ctx, 0.5)).toBe(1);
    expect(xpFactorOf(world.sim.world)).toBe(1);
    const plain = boosted(null);
    expect(setXpFactor(contextOf(plain.sim), 2)).toBe(1);
  });

  it('multiplies the kill XP only: SP and grantXp stay exact', () => {
    const world = boosted(3);
    const e = spawnPlayer(world);
    setXpFactor(contextOf(world.sim), 2);
    const events = kill(world, CUB.id, e);
    expect(progressEvents(events).map((ev) => ev.payload)).toMatchObject([{ xp: 80, sp: 3 }]);
    grantXp(contextOf(world.sim), e, 5, 1, null);
    expect(progressOf(world.sim.world, world.sim.content, e)).toMatchObject({ xp: 85, sp: 4 });
  });
});
