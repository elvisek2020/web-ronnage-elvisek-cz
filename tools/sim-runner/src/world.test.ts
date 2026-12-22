/**
 * M6.2 (docs/milestones/M6.2.md §13.1): the `world` scenario on the sim's world test fixture (an
 * open 200 m zone with three waystones, two respawn points and discoverable areas) with the real
 * GAME_MODULES, and its invariants on hand-made violations. Never the real content.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  Discoveries,
  GAME_MODULES,
  Mob,
  Position,
  TravelChannel,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import {
  createTestSimulation,
  createWorldTestContent,
  spawnWorldPlayer,
} from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import { DEFAULT_INVARIANTS, runSimulation } from './index';
import { createWorldInvariants, createWorldScenario, formatWorldStats } from './world-scenario';

/** The fixture with a far mob and `balance.ai.dormancy` (radius 2 AOI cells). */
function content(): ContentBundle {
  const c = createWorldTestContent({ mobAt: { x: 185, z: 185 } });
  return {
    ...c,
    balance: {
      ...c.balance,
      ai: { ...c.balance.ai, dormancy: { radius_m: 64, think_interval_ms: 2000 } },
    },
  };
}

function run(ticks: number, seed = 42) {
  const c = content();
  // Roads along the north and west edges (home → east, home → south), far from the brute.
  const routes = [
    {
      id: 'north',
      points: [
        { x: 24, z: 24 },
        { x: 85, z: 22 },
        { x: 146, z: 22 },
      ],
    },
    {
      id: 'west',
      points: [
        { x: 24, z: 24 },
        { x: 22, z: 85 },
        { x: 22, z: 146 },
      ],
    },
  ];
  const scenario = createWorldScenario({ content: c, seed, walkers: 12, routes });
  const result = runSimulation({
    ticks,
    seed,
    tickMs: 100,
    content: c,
    modules: GAME_MODULES,
    invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
    beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
    afterTick: (sim, report) => scenario.afterTick(sim, report),
  });
  return { result, summary: scenario.summary() };
}

describe('sim-runner world scenario (M6.2)', () => {
  it('walkers discover waystones and travellers jump between them without violations', () => {
    const { result, summary } = run(1500);
    expect(result.violations).toEqual([]);
    expect(summary.spawned).toBe(12);
    expect(summary.populate).toBe('ok');
    const world = summary.world;
    expect(world).toBeDefined();
    if (!world) return;
    expect(world.travellers).toBe(4);
    expect(world.discoveries.waystone).toBeGreaterThan(0);
    expect(world.travels.accepted).toBeGreaterThan(0);
    expect(world.ended.arrived ?? 0).toBeGreaterThan(0);
    // The brute far in the corner sleeps most of the time.
    expect(world.dormantShare).toBeGreaterThan(0.3);
    expect(formatWorldStats(world)).toContain('travellers');
  });

  it('is deterministic: same seed, same digest', () => {
    expect(run(400, 7).result.digest).toBe(run(400, 7).result.digest);
  });

  it('refuses a zone without waystones', () => {
    const c = content();
    const zone = Object.values(c.zones)[0];
    if (!zone) throw new Error('fixture');
    const { waystones: _drop, ...plain } = zone;
    void _drop;
    expect(() =>
      createWorldScenario({ content: { ...c, zones: { [zone.id]: plain } }, seed: 1 }),
    ).toThrow(/waystones/);
  });
});

describe('world invariants (M6.2)', () => {
  const REPORT = (events: TickReport['events'] = []): TickReport => ({
    tick: 1,
    nowMs: 100,
    commands: [],
    events,
  });

  function setup(): { sim: Simulation; checks: ReturnType<typeof createWorldInvariants> } {
    const c = content();
    const sim = createTestSimulation({ modules: GAME_MODULES, content: c });
    return { sim, checks: createWorldInvariants(c, 'zone.test_world') };
  }
  const byId = (checks: ReturnType<typeof createWorldInvariants>, id: string) => {
    const invariant = checks.find((i) => i.id === id);
    if (!invariant) throw new Error(id);
    return invariant;
  };

  it('discovery_monotonic reports a lost discovery', () => {
    const { sim, checks } = setup();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 21, z: 21 });
    const invariant = byId(checks, 'discovery_monotonic');
    sim.world.add(hero, Discoveries, { waystones: ['east'], landmarks: ['hidden'] });
    expect(invariant.check(sim, REPORT())).toBeNull();
    sim.world.add(hero, Discoveries, { waystones: [], landmarks: ['hidden'] });
    expect(invariant.check(sim, REPORT())).toContain('lost w:east');
  });

  it('travel_consistent reports a seated channel and a landing outside the ring', () => {
    const { sim, checks } = setup();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 21, z: 21 });
    const invariant = byId(checks, 'travel_consistent');
    expect(invariant.check(sim, REPORT())).toBeNull();
    const landing = (x: number, z: number) =>
      REPORT([
        {
          type: 'movement.teleported',
          payload: { entity: hero, x, z, heading: 0, reason: 'travel' },
        },
        {
          type: 'travel.ended',
          payload: { entity: hero, to: 'east', reason: 'arrived', cooldownUntilMs: 1 },
        },
      ]);
    expect(invariant.check(sim, landing(153, 20))).toBeNull();
    expect(invariant.check(sim, landing(160, 20))).toContain('landed 10.00 m from east');
    sim.world.add(hero, TravelChannel, { from: 'home', to: 'east', startedMs: 0, endsMs: 1 });
    sim.world.add(hero, Position, { x: 21, z: 21, heading: 0 });
    sim.enqueue({ type: 'rest.sit', actor: hero, payload: { sit: true } });
    sim.world.remove(hero, TravelChannel);
    sim.step();
    sim.world.add(hero, TravelChannel, { from: 'home', to: 'east', startedMs: 0, endsMs: 1e9 });
    expect(invariant.check(sim, REPORT())).toContain('seated');
  });

  it('dormant_mob_idle holds for a mob that sleeps', () => {
    const { sim, checks } = setup();
    sim.enqueue({ type: 'spawn.populate', actor: null, payload: { zoneId: 'zone.test_world' } });
    for (let i = 0; i < 40; i++) sim.step();
    expect(sim.world.query(Mob)).toHaveLength(1);
    expect(byId(checks, 'dormant_mob_idle').check(sim, REPORT())).toBeNull();
  });
});
