import { Experience, GAME_MODULES, Level, type Simulation, type TickReport } from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import { createProgressionInvariants } from './invariants';
import { testContent } from './testing';

const REPORT: TickReport = { tick: 1, nowMs: 100, commands: [], events: [] };

function setup(): { sim: Simulation; check: () => string | null; max: number; table: number[] } {
  const content = testContent();
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const [invariant] = createProgressionInvariants(content);
  if (!invariant) throw new Error('no progression invariant');
  return {
    sim,
    check: () => invariant.check(sim, REPORT),
    max: content.balance.xp_curve.max_level,
    table: [...content.balance.progression.xp_to_next],
  };
}

function player(sim: Simulation, level: number, xp?: number, sp = 0): number {
  const entity = sim.world.createEntity();
  sim.world.add(entity, Level, { level });
  if (xp !== undefined) sim.world.add(entity, Experience, { xp, sp });
  return entity;
}

describe('progression_valid', () => {
  it('is a fresh instance with the M4 id', () => {
    const content = testContent();
    const [a] = createProgressionInvariants(content);
    const [b] = createProgressionInvariants(content);
    expect(a?.id).toBe('progression_valid');
    expect(a).not.toBe(b);
  });

  it('accepts levels in range with xp below the requirement and xp 0 at the cap', () => {
    const { sim, check, max, table } = setup();
    expect(check()).toBeNull();
    player(sim, 1, 0, 0);
    player(sim, 2, (table[1] ?? 1) - 1, 7);
    player(sim, max, 0, 100);
    expect(check()).toBeNull();
  });

  it('reports levels outside 1..max_level and xp at or over the requirement', () => {
    const { sim, check, max, table } = setup();
    const zero = player(sim, 0, 0);
    const over = player(sim, max + 1, 0);
    const fraction = player(sim, 1.5, 0);
    const full = player(sim, 1, table[0] ?? 0);
    const negative = player(sim, 1, -1);
    const message = check();
    expect(message).toContain(`#${zero} level 0.000 outside 1..${max}`);
    expect(message).toContain(`#${over} level ${max + 1}.000 outside`);
    expect(message).toContain(`#${fraction} level 1.500`);
    expect(message).toContain(`#${full} xp ${table[0]}.000 of ${table[0]} at level 1`);
    expect(message).toContain(`#${negative} xp -1.000`);
  });

  it('reports xp at the cap, negative sp and Level without Experience', () => {
    const { sim, check, max } = setup();
    const capped = player(sim, max, 5);
    const sp = player(sim, 1, 0, -2);
    const missing = player(sim, 1);
    const message = check();
    expect(message).toContain(`#${capped} xp 5.000 of 0 at level ${max}`);
    expect(message).toContain(`#${sp} sp -2.000`);
    expect(message).toContain(`#${missing} Level without Experience`);
  });
});
