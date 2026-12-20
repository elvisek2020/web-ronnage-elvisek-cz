import type { GameModule } from '@ronnage/sim';
import { GAME_MODULES } from '@ronnage/sim';
import { createTestContent } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INVARIANTS,
  runSimulation,
  SIM_ERROR,
  type Invariant,
  type RunOptions,
} from './index';

const base: RunOptions = {
  ticks: 200,
  seed: 42,
  tickMs: 100,
  content: createTestContent(),
  modules: GAME_MODULES,
  invariants: DEFAULT_INVARIANTS,
};

/** Spawns an entity every tick and despawns a random one with the seeded Rng. */
const churn: GameModule = {
  id: 'churn',
  systems: [
    {
      id: 'churn.tick',
      phase: 'update',
      run({ world, rng }) {
        world.createEntity();
        if (rng.chance(0.5)) world.destroyEntity(rng.pick(world.entities()));
      },
    },
  ],
};

describe('runSimulation', () => {
  it('runs the registered modules with the default invariants and no violations', () => {
    const result = runSimulation(base);
    expect(result).toMatchObject({ ticks: 200, violations: [] });
    expect(result.digest).toMatch(/^[0-9a-f]{8}$/);
  });

  it.each([30, 60])('holds clock_consistent at %i Hz (fractional tick length)', (hz) => {
    const result = runSimulation({ ...base, ticks: 1000, tickMs: 1000 / hz });
    expect(result).toMatchObject({ ticks: 1000, violations: [] });
  });

  it('same seed -> same digest; different seed -> different digest', () => {
    const run = (seed: number) => runSimulation({ ...base, seed, modules: [churn] });
    const a = run(42);
    expect(a.violations).toEqual([]);
    expect(a.eventCount).toBeGreaterThan(200);
    expect(run(42).digest).toBe(a.digest);
    expect(run(7).digest).not.toBe(a.digest);
  });

  it('reports violations of custom invariants with tick and id', () => {
    const maxEntities = (limit: number): Invariant => ({
      id: 'max_entities',
      check: ({ world }) =>
        world.entityCount > limit ? `${world.entityCount} entities > ${limit}` : null,
    });
    const result = runSimulation({
      ...base,
      ticks: 10,
      invariants: [...DEFAULT_INVARIANTS, maxEntities(3)],
      beforeTick: (sim) => void sim.world.createEntity(),
    });
    expect(result.violations.map((v) => v.tick)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(result.violations[0]).toEqual({
      tick: 4,
      invariant: 'max_entities',
      message: '4 entities > 3',
    });
  });

  it('stops after maxViolations', () => {
    const always: Invariant = { id: 'always', check: () => 'broken' };
    const result = runSimulation({ ...base, ticks: 1000, invariants: [always], maxViolations: 5 });
    expect(result.violations).toHaveLength(5);
    expect(result.ticks).toBe(5);
  });

  it('turns a throwing check into a violation', () => {
    const throwing: Invariant = {
      id: 'throwing',
      check: () => {
        throw new Error('bad check');
      },
    };
    const result = runSimulation({ ...base, ticks: 1, invariants: [throwing] });
    expect(result.violations).toEqual([
      { tick: 1, invariant: 'throwing', message: 'check threw Error: bad check' },
    ]);
  });

  it('records a sim error as a violation and stops', () => {
    const crashing: GameModule = {
      id: 'crash',
      systems: [
        {
          id: 'crash.tick',
          phase: 'update',
          run: ({ clock }) => {
            if (clock.tick === 3) throw new Error('system blew up');
          },
        },
      ],
    };
    const result = runSimulation({ ...base, modules: [crashing] });
    expect(result.ticks).toBe(2);
    expect(result.violations).toEqual([
      { tick: 3, invariant: SIM_ERROR, message: 'Error: system blew up' },
    ]);
  });

  it('rejects an invalid tick count', () => {
    expect(() => runSimulation({ ...base, ticks: -1 })).toThrow(RangeError);
  });
});
