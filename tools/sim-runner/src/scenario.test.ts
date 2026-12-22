import type { GameModule } from '@ronnage/sim';
import {
  Dead,
  findPlayerEntity,
  GAME_MODULES,
  Health,
  MovePath,
  SPAWN_COMMANDS,
  VITALS_COMMANDS,
} from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import { DEFAULT_INVARIANTS, runSimulation, type RunResult } from './index';
import { createScenario } from './create-scenario';
import { ScenarioError } from './nav';
import {
  createIdleScenario,
  createWalkersScenario,
  evaluateMoves,
  formatMoveStats,
  evaluateSits,
  formatSitStats,
  isSitter,
  pickScenarioZone,
  type MoveStats,
  type ScenarioName,
  type ScenarioSummary,
} from './scenario';
import {
  FAKE_MAX_DISTANCE_M,
  MAZE_ZONE,
  OPEN_ZONE,
  modulesWithFakeMovement,
  modulesWithSkeletonMovement,
  testContent,
} from './testing';

interface Run {
  result: RunResult;
  summary: ScenarioSummary;
}

function run(
  modules: readonly GameModule[],
  options: {
    name?: ScenarioName;
    walkers?: number;
    seed?: number;
    ticks?: number;
    withMap?: boolean;
  } = {},
): Run {
  const content = testContent(options.withMap ?? false);
  const seed = options.seed ?? 42;
  const scenario = createScenario(options.name ?? 'walkers', {
    content,
    seed,
    walkers: options.walkers ?? 12,
  });
  const result = runSimulation({
    ticks: options.ticks ?? 300,
    seed,
    tickMs: 100,
    content,
    modules,
    invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
    beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
    afterTick: (sim, report) => scenario.afterTick(sim, report),
  });
  return { result, summary: scenario.summary() };
}

const stats = (issued: number, accepted: number, rejected: Record<string, number>): MoveStats => ({
  issued,
  accepted,
  rejected,
  noTarget: 0,
});

describe('evaluateMoves', () => {
  it('passes with at least half accepted, fails below', () => {
    expect(evaluateMoves(stats(10, 5, { too_far: 5 }))).toEqual({
      status: 'ok',
      accepted: 5,
      considered: 10,
    });
    expect(evaluateMoves(stats(10, 4, { too_far: 6 })).status).toBe('fail');
  });

  it('ignores not_implemented answers and skips when nothing else is left', () => {
    expect(evaluateMoves(stats(10, 3, { not_implemented: 5, busy: 2 })).status).toBe('ok');
    expect(evaluateMoves(stats(10, 0, { not_implemented: 10 }))).toMatchObject({
      status: 'skipped',
    });
    expect(evaluateMoves(stats(0, 0, {}))).toMatchObject({ status: 'skipped' });
  });
});

describe('formatMoveStats', () => {
  it('lists rejection reasons sorted', () => {
    expect(formatMoveStats({ ...stats(9, 5, { unreachable: 1, busy: 3 }), noTarget: 2 })).toBe(
      'moves 9: accepted 5, rejected 4 (busy 3, unreachable 1), no target 2',
    );
  });
});

describe('pickScenarioZone', () => {
  it('prefers the first zone with a map, else the first zone', () => {
    expect(pickScenarioZone(testContent(true))).toBe(MAZE_ZONE.id);
    expect(pickScenarioZone(testContent())).toBe(OPEN_ZONE.id);
    expect(() => pickScenarioZone({ ...testContent(), zones: {} })).toThrow(ScenarioError);
  });
});

describe('walkers scenario', () => {
  it('spawns the walkers and keeps them walking without violations', () => {
    const { result, summary } = run(modulesWithFakeMovement());
    expect(result.violations).toEqual([]);
    expect(summary).toMatchObject({
      scenario: 'walkers',
      zoneId: OPEN_ZONE.id,
      walkers: 12,
      spawned: 12,
      spawnFailures: {},
    });
    const moves = summary.moves as MoveStats;
    expect(moves.issued).toBeGreaterThan(12);
    expect(moves.accepted + Object.values(moves.rejected).reduce((a, b) => a + b, 0)).toBe(
      moves.issued,
    );
    // Targets lie within 60 m; the stand-in refuses > 40 m, so some are rejected.
    expect(FAKE_MAX_DISTANCE_M).toBeLessThan(60);
    expect(moves.rejected.too_far).toBeGreaterThan(0);
    expect(evaluateMoves(moves).status).toBe('ok');
  });

  it('M4.5: even-index walkers switch running on once in tick 2 with the real modules', () => {
    const { result, summary } = run(GAME_MODULES, { ticks: 120, withMap: true });
    expect(result.violations).toEqual([]);
    expect(summary.running).toBe(6);
    const moves = summary.moves as MoveStats;
    expect(evaluateMoves(moves).status).toBe('ok');
  });

  it('M4.8/M4.9: every 10th walker sits down at its idle pauses and stands up itself before its next walk', () => {
    const { result, summary } = run(GAME_MODULES, { walkers: 20, ticks: 400, withMap: true });
    expect(result.violations).toEqual([]);
    const sits = summary.sits;
    if (!sits) throw new Error('sit statistics expected');
    expect(sits.issued).toBeGreaterThan(0);
    expect(sits.accepted).toBeGreaterThan(0);
    expect(sits.accepted + Object.values(sits.rejected).reduce((a, b) => a + b, 0)).toBe(
      sits.issued,
    );
    // M4.9: the walker's own `sit: false` (command); a move never stands it up (held = 0).
    expect(sits.stoodUp.command ?? 0).toBeGreaterThan(0);
    expect(sits.stoodUp.action ?? 0).toBe(0);
    expect(sits.moveHeld).toBe(0);
    expect(evaluateSits(sits)).toEqual({ ok: true });
    const stood = Object.values(sits.stoodUp).reduce((a, b) => a + b, 0);
    expect(stood).toBeLessThanOrEqual(sits.accepted);
    expect(evaluateMoves(summary.moves as MoveStats).status).toBe('ok');
  });

  it('M4.8: isSitter picks a deterministic 10 %; formatSitStats prints one line', () => {
    const picked = Array.from({ length: 50 }, (_, i) => i).filter(isSitter);
    expect(picked).toEqual([5, 15, 25, 35, 45]);
    expect(
      formatSitStats({
        issued: 7,
        accepted: 5,
        rejected: { in_combat: 2 },
        stoodUp: { attacked: 1, command: 3 },
        moveHeld: 0,
      }),
    ).toBe(
      'sits 7: accepted 5, rejected (in_combat 2), stood up (attacked 1, command 3), moveHeld 0',
    );
    expect(formatSitStats({ issued: 0, accepted: 0, rejected: {}, stoodUp: {}, moveHeld: 0 })).toBe(
      'sits 0: accepted 0, moveHeld 0',
    );
    // M4.9: a held walker move fails the run.
    expect(
      evaluateSits({ issued: 1, accepted: 1, rejected: {}, stoodUp: {}, moveHeld: 2 }),
    ).toEqual({ ok: false, reason: '2 walker moves refused as held (still seated)' });
  });

  it('is deterministic per seed and independent of the sim Rng stream', () => {
    const a = run(modulesWithFakeMovement());
    expect(run(modulesWithFakeMovement()).result.digest).toBe(a.result.digest);
    expect(run(modulesWithFakeMovement(), { seed: 7 }).result.digest).not.toBe(a.result.digest);
  });

  it('walks only on reachable cells of a mapped zone', () => {
    const { result, summary } = run(modulesWithFakeMovement(), { withMap: true, walkers: 6 });
    expect(summary.zoneId).toBe(MAZE_ZONE.id);
    expect(summary.spawned).toBe(6);
    // Straight lines may cross the wall with the stand-in: positions_walkable would flag that,
    // so the stand-in's violations are filtered to the AOI/speed ones here.
    expect(result.violations.filter((v) => v.invariant !== 'positions_walkable')).toEqual([]);
    expect(summary.moves?.issued).toBeGreaterThan(0);
  });

  it('skips the acceptance check while movement is the skeleton', () => {
    const { result, summary } = run(modulesWithSkeletonMovement(), { ticks: 100 });
    expect(result.violations).toEqual([]);
    const moves = summary.moves as MoveStats;
    expect(moves.accepted).toBe(0);
    expect(moves.rejected).toEqual({ not_implemented: moves.issued });
    expect(evaluateMoves(moves).status).toBe('skipped');
  });

  it('reports failed spawns', () => {
    const content = testContent();
    const scenario = createWalkersScenario({ content, seed: 1, walkers: 2 });
    // Spawn twice: the second batch fails with already_present.
    runSimulation({
      ticks: 2,
      seed: 1,
      tickMs: 100,
      content,
      modules: modulesWithFakeMovement(),
      invariants: [],
      beforeTick: (sim) => scenario.beforeTick(sim, 1),
      afterTick: (sim, report) => scenario.afterTick(sim, report),
    });
    expect(scenario.summary()).toMatchObject({ spawned: 2, spawnFailures: { already_present: 2 } });
  });

  it('rejects a bad walker count and content without classes', () => {
    expect(() => createWalkersScenario({ content: testContent(), seed: 1, walkers: -1 })).toThrow(
      ScenarioError,
    );
    expect(() =>
      createWalkersScenario({ content: { ...testContent(), classes: {} }, seed: 1 }),
    ).toThrow(/no classes/);
  });

  // Real modules: green on the movement skeleton (not_implemented) and with the real module.
  it('runs with the registered game modules without violations', () => {
    const { result, summary } = run(GAME_MODULES, { walkers: 20 });
    expect(result.violations).toEqual([]);
    expect(summary.spawned).toBe(20);
    expect(evaluateMoves(summary.moves as MoveStats).status).not.toBe('fail');
  });
});

describe('idle scenario', () => {
  it('issues no commands and still runs the M2 invariants', () => {
    const content = testContent();
    const scenario = createIdleScenario(content);
    expect(scenario.invariants.map((i) => i.id)).toContain('aoi_symmetric');
    expect(scenario.invariants.map((i) => i.id)).toContain('hp_valid');
    const { result, summary } = run(GAME_MODULES, { name: 'idle', ticks: 50 });
    expect(result.violations).toEqual([]);
    expect(result.eventCount).toBe(0);
    expect(summary).toMatchObject({ scenario: 'idle', zoneId: OPEN_ZONE.id });
  });
});

describe('spawn.populate', () => {
  it('every scenario enqueues it once in tick 1 with actor null and records the outcome', () => {
    for (const name of ['idle', 'walkers', 'combat'] as const) {
      const content = testContent();
      const scenario = createScenario(name, { content, seed: 3, walkers: 2 });
      const seen: unknown[] = [];
      runSimulation({
        ticks: 3,
        seed: 3,
        tickMs: 100,
        content,
        modules: modulesWithFakeMovement(),
        invariants: [],
        beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
        afterTick: (sim, report) => {
          for (const { command } of report.commands) {
            if (command.type === SPAWN_COMMANDS.populate) seen.push([report.tick, command]);
          }
          scenario.afterTick(sim, report);
        },
      });
      expect(seen).toEqual([
        [1, { type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: OPEN_ZONE.id } }],
      ]);
      expect(typeof scenario.summary().populate).toBe('string');
    }
  });
});

describe('walkers killed by mobs', () => {
  it('ask for vitals.respawn instead of walking while dead', () => {
    const content = testContent();
    const scenario = createWalkersScenario({ content, seed: 5, walkers: 1, idleMaxTicks: 3 });
    const intents: string[] = [];
    runSimulation({
      ticks: 40,
      seed: 5,
      tickMs: 100,
      content,
      modules: modulesWithFakeMovement(),
      invariants: [],
      beforeTick: (sim, tick) => {
        const entity = findPlayerEntity(sim.world, 'walker-0');
        if (tick === 2 && entity !== undefined) {
          sim.world.remove(entity, MovePath);
          sim.world.add(entity, Health, { hp: 0, maxHp: 10 });
          sim.world.add(entity, Dead, { atMs: 0, killer: null });
        }
        scenario.beforeTick(sim, tick);
      },
      afterTick: (sim, report) => {
        for (const { command } of report.commands) {
          if (command.type === VITALS_COMMANDS.respawn || command.type === 'movement.move_to') {
            intents.push(command.type);
          }
        }
        scenario.afterTick(sim, report);
      },
    });
    expect(intents[0]).toBe(VITALS_COMMANDS.respawn);
  });
});
