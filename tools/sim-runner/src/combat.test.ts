import {
  AutoAttack,
  COMBAT_COMMANDS,
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  Health,
  InZone,
  LOCOMOTION_COMMANDS,
  Mob,
  Position,
  VITALS_COMMANDS,
  type EntityId,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import {
  COMBAT_DEFAULTS,
  createCombatScenario,
  formatCombatStats,
  nearestLivingMob,
  type CombatStats,
} from './combat-scenario';
import { runSimulation, type Invariant } from './index';
import { createCombatInvariants, createMovementInvariants, slotCount } from './invariants';
import { MAZE_ZONE, OPEN_ZONE, modulesWithFakeMovement, testContent } from './testing';

const REPORT: TickReport = { tick: 1, nowMs: 100, commands: [], events: [] };

function content(spawns = 0, withMap = true) {
  const base = testContent(withMap);
  const zones = {
    ...base.zones,
    [OPEN_ZONE.id]: {
      ...OPEN_ZONE,
      spawns:
        spawns > 0
          ? [{ mob: 'mob.test_wolf' as const, count: spawns, center: { x: 50, z: 50 }, radius: 5 }]
          : [],
    },
  };
  return { ...base, zones };
}

function setup(spawns = 0): { sim: Simulation; invariant: (id: string) => Invariant } {
  const bundle = content(spawns);
  const sim = createTestSimulation({ modules: GAME_MODULES, content: bundle });
  const invariants = createCombatInvariants(bundle);
  const invariant = (id: string): Invariant => {
    const found = invariants.find((i) => i.id === id);
    if (!found) throw new Error(`no invariant ${id}`);
    return found;
  };
  return { sim, invariant };
}

function mob(sim: Simulation, x: number, z: number, hp = 10, zoneId = OPEN_ZONE.id): EntityId {
  const entity = sim.world.createEntity();
  sim.world.add(entity, Position, { x, z, heading: 0 });
  sim.world.add(entity, InZone, { zoneId });
  sim.world.add(entity, Health, { hp, maxHp: 10 });
  sim.world.add(entity, Mob, { templateId: 'mob.test_wolf', slot: 0, homeX: x, homeZ: z });
  return entity;
}

describe('createCombatInvariants', () => {
  it('returns the four M3 invariants as fresh instances', () => {
    const bundle = content();
    expect(createCombatInvariants(bundle).map((i) => i.id)).toEqual([
      'hp_valid',
      'mob_count_bounded',
      'mobs_in_zone',
      'no_dead_attacker',
    ]);
    expect(createCombatInvariants(bundle)[0]).not.toBe(createCombatInvariants(bundle)[0]);
  });

  it('slotCount sums the spawn counts of every zone', () => {
    expect(slotCount(content())).toBe(0);
    expect(slotCount(content(3))).toBe(3);
  });
});

describe('hp_valid', () => {
  it('accepts integer hp in range with Dead exactly at 0', () => {
    const { sim, invariant } = setup(2);
    mob(sim, 50, 50, 10);
    const dead = mob(sim, 51, 50, 0);
    sim.world.add(dead, Dead, { atMs: 0, killer: null });
    expect(invariant('hp_valid').check(sim, REPORT)).toBeNull();
  });

  it('reports fractions, out-of-range hp and Dead mismatches', () => {
    const { sim, invariant } = setup(5);
    const fraction = mob(sim, 50, 50, 2.5);
    const above = mob(sim, 50, 51, 11);
    const zeroAlive = mob(sim, 50, 52, 0);
    const deadAlive = mob(sim, 50, 53, 5);
    sim.world.add(deadAlive, Dead, { atMs: 0, killer: null });
    const message = invariant('hp_valid').check(sim, REPORT);
    expect(message).toContain(`#${fraction} hp 2.500 of 10`);
    expect(message).toContain(`#${above} hp 11.000 of 10`);
    expect(message).toContain(`#${zeroAlive} hp 0 but not Dead`);
    expect(message).toContain(`#${deadAlive} hp 5 but Dead`);
  });
});

describe('mob_count_bounded', () => {
  it('counts living mobs against the spawn slots (corpses excluded)', () => {
    const { sim, invariant } = setup(1);
    mob(sim, 50, 50);
    expect(invariant('mob_count_bounded').check(sim, REPORT)).toBeNull();
    const corpse = mob(sim, 51, 50, 0);
    sim.world.add(corpse, Dead, { atMs: 0, killer: null });
    expect(invariant('mob_count_bounded').check(sim, REPORT)).toBeNull();
    mob(sim, 52, 50);
    expect(invariant('mob_count_bounded').check(sim, REPORT)).toBe('2 living mobs > 1 spawn slots');
  });
});

describe('mobs_in_zone', () => {
  it('reports mobs on blocked cells and mobs without InZone', () => {
    const { sim, invariant } = setup(3);
    mob(sim, 2, 2, 10, MAZE_ZONE.id);
    expect(invariant('mobs_in_zone').check(sim, REPORT)).toBeNull();
    const wall = mob(sim, 5.2, 5, 10, MAZE_ZONE.id);
    const lost = mob(sim, 50, 50);
    sim.world.remove(lost, InZone);
    const message = invariant('mobs_in_zone').check(sim, REPORT);
    expect(message).toContain(`#${wall} at (5.200, 5.000)`);
    expect(message).toContain(`#${lost} lacks Position/InZone/Health`);
  });
});

describe('no_dead_attacker', () => {
  it('reports a dead entity that keeps its AutoAttack', () => {
    const { sim, invariant } = setup(2);
    const target = mob(sim, 50, 50);
    const attacker = mob(sim, 51, 50, 0);
    sim.world.add(attacker, Dead, { atMs: 0, killer: null });
    expect(invariant('no_dead_attacker').check(sim, REPORT)).toBeNull();
    sim.world.add(attacker, AutoAttack, { target, seq: 0, repathAtMs: 0, goal: null });
    expect(invariant('no_dead_attacker').check(sim, REPORT)).toBe(
      `dead entities still attacking: #${attacker}`,
    );
  });
});

describe('speed_bounded with respawn', () => {
  it('exempts an entity teleported by vitals.respawn in this tick', () => {
    const bundle = content();
    const sim = createTestSimulation({ modules: GAME_MODULES, content: bundle });
    const check = createMovementInvariants(bundle).find((i) => i.id === 'speed_bounded');
    if (!check) throw new Error('no speed_bounded');
    const entity = mob(sim, 10, 10);
    check.check(sim, REPORT);
    sim.world.add(entity, Position, { x: 100, z: 100, heading: 0 });
    const respawned: TickReport = {
      ...REPORT,
      events: [{ type: 'vitals.respawned', payload: { entity, x: 100, z: 100, heading: 0 } }],
    };
    expect(check.check(sim, respawned)).toBeNull();
    sim.world.add(entity, Position, { x: 10, z: 10, heading: 0 });
    expect(check.check(sim, REPORT)).toContain('too fast');
  });
});

describe('nearestLivingMob', () => {
  it('skips dead mobs and other zones, ties go to the lower id', () => {
    const { sim } = setup(5);
    const a = mob(sim, 10, 0);
    mob(sim, -10, 0); // same distance, higher id
    const dead = mob(sim, 1, 0, 0);
    sim.world.add(dead, Dead, { atMs: 0, killer: null });
    mob(sim, 2, 2, 10, MAZE_ZONE.id);
    expect(nearestLivingMob(sim.world, OPEN_ZONE.id, 0, 0)).toMatchObject({
      entity: a,
      distance: 10,
    });
    expect(nearestLivingMob(sim.world, 'zone.none', 0, 0)).toBeNull();
  });
});

describe('combat scenario', () => {
  function runCombat(ticks: number, setupMobs?: (sim: Simulation) => void, walkers = 4) {
    const bundle = content(0, false);
    const scenario = createCombatScenario({ content: bundle, seed: 42, walkers });
    const commands: TickReport['commands'] = [];
    const result = runSimulation({
      ticks,
      seed: 42,
      tickMs: 100,
      content: bundle,
      modules: modulesWithFakeMovement(),
      invariants: [],
      beforeTick: (sim, tick) => {
        if (tick === 1) setupMobs?.(sim);
        scenario.beforeTick(sim, tick);
      },
      afterTick: (sim, report) => {
        commands.push(...report.commands);
        scenario.afterTick(sim, report);
      },
    });
    return { result, summary: scenario.summary(), commands };
  }

  it('makes every 2nd walker a fighter that attacks the nearest mob every 2 s', () => {
    const { result, summary, commands } = runCombat(100, (sim) => {
      mob(sim, 100, 100); // next to the open zone's spawn
    });
    expect(result.violations).toEqual([]);
    expect(summary.scenario).toBe('combat');
    expect(summary.spawned).toBe(4);
    const stats = summary.combat as CombatStats;
    expect(stats.fighters).toBe(2);
    const attacks = commands.filter((c) => c.command.type === COMBAT_COMMANDS.attack);
    expect(attacks.length).toBe(stats.attacks.issued);
    // 2 fighters, one decision per 20 ticks over ~98 ticks: 4-5 attacks each (or approaches).
    expect(stats.attacks.issued + stats.approaches).toBeGreaterThanOrEqual(8);
    expect(stats.attacks.issued + stats.approaches).toBeLessThanOrEqual(10);
    expect(
      stats.attacks.accepted + Object.values(stats.attacks.rejected).reduce((a, b) => a + b, 0),
    ).toBe(stats.attacks.issued);
    // Attacks always name a living mob and carry a seq.
    for (const { command } of attacks) {
      const payload = command.payload as { entityId: unknown; seq: unknown };
      expect(typeof payload.entityId).toBe('number');
      expect(typeof payload.seq).toBe('number');
    }
  });

  it('M4.5: the fighters run too, next to the even-index walkers', () => {
    const { summary, commands } = runCombat(10, undefined, 6);
    const setRuns = commands.filter((c) => c.command.type === LOCOMOTION_COMMANDS.setRun);
    expect(setRuns.map((c) => c.result)).toEqual(Array.from({ length: 6 }, () => ({ ok: true })));
    expect(summary.running).toBe(6);
  });

  it('sends vitals.respawn for dead fighters instead of attacking', () => {
    const bundle = content(0, false);
    const scenario = createCombatScenario({ content: bundle, seed: 1, walkers: 2 });
    const respawns: unknown[] = [];
    const order: string[] = [];
    runSimulation({
      ticks: 40,
      seed: 1,
      tickMs: 100,
      content: bundle,
      modules: modulesWithFakeMovement(),
      invariants: [],
      beforeTick: (sim, tick) => {
        if (tick === 1) mob(sim, 100, 100);
        // walker-1 is the fighter: kill it directly once it exists.
        const fighter = findPlayerEntity(sim.world, 'walker-1');
        if (tick === 2 && fighter !== undefined) {
          sim.world.add(fighter, Health, { hp: 0, maxHp: 10 });
          sim.world.add(fighter, Dead, { atMs: 0, killer: null });
        }
        scenario.beforeTick(sim, tick);
      },
      afterTick: (sim, report) => {
        for (const { command } of report.commands) {
          if (command.type === VITALS_COMMANDS.respawn) respawns.push(command.payload);
          if (command.type === VITALS_COMMANDS.respawn || command.type === COMBAT_COMMANDS.attack) {
            order.push(command.type);
          }
        }
        scenario.afterTick(sim, report);
      },
    });
    // One decision per 2 s over 4 s: 1-2 respawn intents.
    expect(respawns.length).toBeGreaterThanOrEqual(1);
    expect(respawns[0]).toEqual({});
    expect(scenario.summary().combat?.respawns.issued).toBe(respawns.length);
    // The first intent after the death is the respawn (an attack may follow once alive again).
    expect(order[0]).toBe(VITALS_COMMANDS.respawn);
  });

  it('walks towards mobs out of reach and is deterministic', () => {
    const far = (sim: Simulation) => {
      mob(sim, 190, 190);
    };
    const a = runCombat(60, far);
    const b = runCombat(60, far);
    expect(a.result.digest).toBe(b.result.digest);
    expect(a.summary.combat?.approaches ?? 0).toBeGreaterThan(0);
  });

  it('formats the statistics on one line', () => {
    const stats: CombatStats = {
      fighters: 2,
      attacks: { issued: 5, accepted: 4, rejected: { out_of_range: 1 } },
      respawns: { issued: 1, accepted: 1, rejected: {} },
      approaches: 3,
      kills: 2,
      killsByFighters: 1,
      playerDeaths: 1,
      mobDeaths: 2,
      swings: 20,
      respawned: 1,
      xpGained: 120,
      spGained: 9,
      levelUps: 1,
      highestLevel: 2,
    };
    expect(formatCombatStats(stats)).toBe(
      'fighters 2: attacks 5 (accepted 4 (out_of_range 1)), approaches 3, swings 20, kills 2 ' +
        '(by fighters 1), deaths: players 1, mobs 2; respawns 1 (accepted 1), respawned 1; ' +
        'xp 120, sp 9, level-ups 1 (highest level 2)',
    );
    expect(COMBAT_DEFAULTS.decisionIntervalMs).toBe(2_000);
  });
});
