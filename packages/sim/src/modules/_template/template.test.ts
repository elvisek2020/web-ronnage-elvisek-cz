/**
 * Scenario tests: "given <seed + setup>, when <commands/ticks>, then <events/state>".
 * Copy this file with the template; keep tests deterministic (seeded Rng, simulated clock).
 */
import { describe, expect, it } from 'vitest';
import { createTestSimulation, eventLog, runTicks } from '../../testing';
import { PingCounter, templateModule } from './index';

describe('_template module', () => {
  it('given seed 42 and one entity, when it pings twice, then the counter and events follow', () => {
    const sim = createTestSimulation({ modules: [templateModule], seed: 42 });
    const player = sim.world.createEntity();

    sim.enqueue({ type: '_template.ping', actor: player, payload: {} });
    sim.enqueue({ type: '_template.ping', actor: player, payload: {} });
    const reports = runTicks(sim, 3);

    expect(reports[0]?.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
    expect(eventLog(reports)).toEqual([
      { type: 'entity.created', payload: { entity: player } },
      { type: '_template.pinged', payload: { entity: player, count: 1 } },
      { type: '_template.pinged', payload: { entity: player, count: 2 } },
    ]);
    expect(sim.world.get(player, PingCounter)).toEqual({ count: 2 });
  });

  it('given no actor or a destroyed actor, when pinging, then the command is rejected', () => {
    const sim = createTestSimulation({ modules: [templateModule] });
    const gone = sim.world.createEntity();
    sim.world.destroyEntity(gone);

    sim.enqueue({ type: '_template.ping', actor: null, payload: {} });
    sim.enqueue({ type: '_template.ping', actor: gone, payload: {} });
    const report = sim.step();

    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: 'invalid_actor' },
      { ok: false, reason: 'invalid_actor' },
    ]);
    expect(report.events.some((e) => e.type === '_template.pinged')).toBe(false);
  });

  it('given the same seed and commands, then two runs produce identical reports', () => {
    const run = () => {
      const sim = createTestSimulation({ modules: [templateModule], seed: 42 });
      const player = sim.world.createEntity();
      const reports = [];
      for (let tick = 1; tick <= 20; tick++) {
        if (tick % 3 === 0) sim.enqueue({ type: '_template.ping', actor: player, payload: {} });
        reports.push(sim.step());
      }
      return reports;
    };
    expect(run()).toEqual(run());
  });
});
