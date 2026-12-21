import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createTestContent, createTestSimulation, eventLog, runTicks } from '../testing';
import type { CommandHandler } from './commands';
import { profiled, type SimProfiler } from './context';
import type { EntityId } from './types';
import type { GameModule } from './module';
import { ModuleRegistryError } from './registry';
import { createSimulation, SimConfigError } from './simulation';
import { defineComponent } from './types';

declare module './events' {
  interface SimEvents {
    'dice.rolled': { entity: EntityId; value: number; tick: number };
    'dice.spawned': { entity: EntityId };
  }
}

/** Test-only module: spawns dice entities on command, rolls each one every tick with the Rng. */
const Die = defineComponent<{ sides: number; last: number }>('dice.die');

const spawnCommand: CommandHandler<{ sides: number }> = {
  type: 'dice.spawn',
  handle({ payload }, { world, bus }) {
    if (!Number.isInteger(payload.sides) || payload.sides < 2) {
      return { ok: false, reason: 'invalid_sides' };
    }
    const entity = world.createEntity();
    world.add(entity, Die, { sides: payload.sides, last: 0 });
    bus.emit('dice.spawned', { entity });
    return { ok: true };
  },
};

const diceModule: GameModule = {
  id: 'dice',
  components: [Die],
  commands: [spawnCommand],
  systems: [
    {
      id: 'dice.roll',
      phase: 'update',
      run({ world, rng, bus, clock }) {
        for (const entity of world.query(Die)) {
          const die = world.require(entity, Die);
          die.last = rng.int(1, die.sides);
          bus.emit('dice.rolled', { entity, value: die.last, tick: clock.tick });
        }
      },
    },
  ],
};

/** Scenario: two dice spawned up front, one more at tick 10, run for `ticks`. */
function scenario(seed: number, ticks: number) {
  const sim = createTestSimulation({ modules: [diceModule], seed });
  sim.enqueue({ type: 'dice.spawn', actor: null, payload: { sides: 6 } });
  sim.enqueue({ type: 'dice.spawn', actor: null, payload: { sides: 20 } });
  const reports = runTicks(sim, 10);
  sim.enqueue({ type: 'dice.spawn', actor: null, payload: { sides: 100 } });
  reports.push(...runTicks(sim, ticks - 10));
  return { sim, reports };
}

describe('Simulation', () => {
  it('given seed 42, the same scenario produces an identical event log over 500 ticks', () => {
    const a = scenario(42, 500);
    const b = scenario(42, 500);
    expect(eventLog(a.reports)).toEqual(eventLog(b.reports));
    expect(a.reports).toEqual(b.reports);
    expect(eventLog(a.reports).filter((e) => e.type === 'dice.rolled')).toHaveLength(2 * 500 + 490);
  });

  it('a different seed produces a different log', () => {
    expect(eventLog(scenario(42, 50).reports)).not.toEqual(eventLog(scenario(43, 50).reports));
  });

  it('advances the clock by tickMs and reports tick/nowMs', () => {
    const sim = createTestSimulation({ modules: [], tickMs: 50 });
    const [first, second] = runTicks(sim, 2);
    expect(first).toMatchObject({ tick: 1, nowMs: 50, commands: [], events: [] });
    expect(second).toMatchObject({ tick: 2, nowMs: 100 });
    expect(sim.clock).toMatchObject({ tick: 2, nowMs: 100 });
  });

  it('derives nowMs from the tick count, so fractional tick lengths do not drift', () => {
    const tickMs = 1000 / 30;
    const sim = createTestSimulation({ modules: [], tickMs });
    const reports = runTicks(sim, 3000);
    reports.forEach((report, i) => expect(report.nowMs).toBe((i + 1) * tickMs));
    expect(sim.clock.nowMs).toBe(100_000);
  });

  it('dispatches commands FIFO before systems and reports each outcome', () => {
    const sim = createTestSimulation({ modules: [diceModule] });
    const commands = [
      { type: 'dice.spawn', actor: null, payload: { sides: 6 } },
      { type: 'dice.spawn', actor: null, payload: { sides: 1 } },
      { type: 'nope.unknown', actor: 3, payload: {} },
    ];
    for (const c of commands) sim.enqueue(c);
    const report = sim.step();
    expect(report.commands).toEqual([
      { command: commands[0], result: { ok: true } },
      { command: commands[1], result: { ok: false, reason: 'invalid_sides' } },
      { command: commands[2], result: { ok: false, reason: 'unknown_command' } },
    ]);
    expect(report.events.map((e) => e.type)).toEqual([
      'entity.created',
      'dice.spawned',
      'dice.rolled',
    ]);
    expect(sim.step().commands).toEqual([]);
  });

  it('commands enqueued during a step run in the next step', () => {
    const sim = createTestSimulation({ modules: [diceModule] });
    let enqueued = false;
    sim.bus.on('dice.spawned', () => {
      if (enqueued) return;
      enqueued = true;
      sim.enqueue({ type: 'dice.spawn', actor: null, payload: { sides: 4 } });
    });
    sim.enqueue({ type: 'dice.spawn', actor: null, payload: { sides: 4 } });
    expect(sim.step().commands).toHaveLength(1);
    expect(sim.step().commands).toHaveLength(1);
    expect(sim.world.query(Die)).toEqual([1, 2]);
  });

  it('events emitted between steps land in the next report', () => {
    const sim = createTestSimulation({ modules: [] });
    sim.step();
    const entity = sim.world.createEntity();
    expect(sim.step().events).toEqual([{ type: 'entity.created', payload: { entity } }]);
    expect(sim.step().events).toEqual([]);
  });

  it('calls subscribe once per module in dependency order, with the shared context', () => {
    const calls: string[] = [];
    const tracking = (id: string, dependsOn: string[] = []): GameModule => ({
      id,
      dependsOn,
      subscribe(bus, ctx) {
        expect(ctx.bus).toBe(bus);
        calls.push(id);
      },
    });
    const sim = createTestSimulation({
      modules: [tracking('loot', ['inventory']), tracking('inventory')],
    });
    expect(calls).toEqual(['inventory', 'loot']);
    expect(sim.modules.map((m) => m.id)).toEqual(['inventory', 'loot']);
  });

  it('rejects re-entrant step()', () => {
    const sim = createTestSimulation({
      modules: [
        {
          id: 'evil',
          systems: [{ id: 'evil.recurse', phase: 'update', run: () => void sim.step() }],
        },
      ],
    });
    expect(() => sim.step()).toThrow(/re-entrantly/);
    // The guard is released after the failed step.
    expect(() => sim.step()).toThrow(/re-entrantly/);
  });

  it('validates module content requirements', () => {
    const needsBalance: GameModule = {
      id: 'progression',
      contentSchemas: { balance: z.object({ xp_curve: z.object({ base: z.number().min(500) }) }) },
    };
    expect(() => createTestSimulation({ modules: [needsBalance] })).toThrow(SimConfigError);
    expect(() => createTestSimulation({ modules: [needsBalance] })).toThrow(
      /progression.*"balance" is invalid/s,
    );
    const { balance } = createTestContent();
    const content = createTestContent({
      balance: { ...balance, xp_curve: { ...balance.xp_curve, base: 500 } },
    });
    expect(() => createTestSimulation({ modules: [needsBalance], content })).not.toThrow();

    const needsQuests: GameModule = { id: 'quest', contentSchemas: { quests: z.object({}) } };
    expect(() => createTestSimulation({ modules: [needsQuests] })).toThrow(
      /needs content section "quests"/,
    );
  });

  it('rejects invalid options and module graphs', () => {
    const base = { modules: [], content: createTestContent(), seed: 1, tickMs: 100 };
    expect(() => createSimulation({ ...base, tickMs: 0 })).toThrow(SimConfigError);
    expect(() => createSimulation({ ...base, seed: 0.5 })).toThrow(SimConfigError);
    expect(() =>
      createSimulation({ ...base, modules: [{ id: 'loot', dependsOn: ['inventory'] }] }),
    ).toThrow(ModuleRegistryError);
  });
});

describe('profiler hook', () => {
  const timed: GameModule = {
    id: 'timed',
    systems: [
      {
        id: 'timed.work',
        phase: 'update',
        run: (ctx) => {
          const value = profiled(ctx, 'timed.section', () => ctx.rng.int(1, 6));
          ctx.bus.emit('dice.rolled', { entity: 0, value, tick: ctx.clock.tick });
        },
      },
    ],
  };

  it('measures sections without changing results', () => {
    const sections: string[] = [];
    const profiler: SimProfiler = {
      measure(section, fn) {
        sections.push(section);
        return fn();
      },
    };
    const base = { modules: [timed], seed: 42, tickMs: 100, content: createTestContent() };
    const withProfiler = createSimulation({ ...base, profiler });
    const without = createSimulation(base);
    expect(runTicks(withProfiler, 3)).toEqual(runTicks(without, 3));
    expect(sections).toEqual(['timed.section', 'timed.section', 'timed.section']);
  });
});
