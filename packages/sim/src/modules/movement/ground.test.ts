/**
 * M4.18 (docs/milestones/M4.18.md §2.4): paths and ground that hurts. A crack one metre wide is walked round when the way
 * round is not much longer, else crossed on the shortest line; who is at home on it does not care.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMap,
  createTestMob,
  createTestSimulation,
  createTestZone,
  runTicks,
} from '../../testing';
import { startAutoAttack } from '../combat';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import {
  hazardAt,
  hazardGridFor,
  navGridFor,
  Position,
  routeGraph,
  type HazardGrid,
} from '../spatial';
import { spawnMobAt } from '../spawn';
import { GroundProof, MovePath, planMove } from './index';
import { pathLength } from './pathfinding';

const ZONE = 'zone.field';

/** 60 × 40 m, a crack one metre wide (x 30–31 m) from the north edge down to `endZ` metres. */
function field(endZ: number, change: (content: ContentBundle) => ContentBundle = (c) => c) {
  const rows = Array.from({ length: 80 }, (_, row) =>
    row < endZ * 2 ? `${'.'.repeat(60)}~~${'.'.repeat(58)}` : '.'.repeat(120),
  );
  const map = createTestMap('map.field', rows);
  const base = createTestContent({
    maps: { [map.id]: map },
    zones: { [ZONE]: createTestZone({ id: ZONE, spawn: { x: 5, z: 20 }, map }) },
    classes: { 'class.t': createTestClass({ id: 'class.t', zoneId: ZONE }) },
    mobs: { 'mob.t': createTestMob({ id: 'mob.t' }) },
  });
  const content = change({
    ...base,
    balance: {
      ...base.balance,
      hazards: {
        interval_ms: 500,
        release_ms: 900,
        regen_pause_s: 3,
        grace_s: 30,
        grounds: { ember: { hp_pct_per_s: 0.1, path_cost_m: 6 } },
      },
    },
  });
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'c1',
      name: 'Test',
      classId: 'class.t',
      zoneId: ZONE,
      position: { x: 25, z: 20, heading: 0 },
    },
  });
  runTicks(sim, 1);
  const entity = findPlayerEntity(sim.world, 'c1') as EntityId;
  const place = (x: number, z: number) => sim.world.add(entity, Position, { x, z, heading: 0 });
  /** Plans from (x, z) and returns the whole line. */
  const walk = (from: [number, number], to: [number, number]) => {
    place(...from);
    expect(planMove(contextOf(sim), entity, { x: to[0], z: to[1] })).toEqual({ ok: true });
    return [{ x: from[0], z: from[1] }, ...sim.world.require(entity, MovePath).waypoints];
  };
  const grid = hazardGridFor(content, ZONE) as HazardGrid;
  return { sim, content, entity, place, walk, grid };
}

/** Metres of a line on ground that hurts. */
function metresOn(grid: HazardGrid, line: readonly { x: number; z: number }[]): number {
  let on = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as { x: number; z: number };
    const b = line[i] as { x: number; z: number };
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.01));
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.5) / steps;
      if (hazardAt(grid, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) {
        on += Math.hypot(b.x - a.x, b.z - a.z) / steps;
      }
    }
  }
  return on;
}

describe('paths and ground that hurts', () => {
  it('goes round a crack that ends near and never touches it', () => {
    const { walk, grid } = field(24);
    const line = walk([25, 20], [36, 20]);
    expect(metresOn(grid, line)).toBe(0);
    expect(pathLength(line)).toBeLessThan(11 + 6);
  });

  it('crosses a long crack once, on the short way', () => {
    const { walk, grid } = field(38);
    const line = walk([25, 10], [36, 12]);
    expect(metresOn(grid, line)).toBeGreaterThan(0.9);
    expect(metresOn(grid, line)).toBeLessThan(1.5);
    expect(pathLength(line)).toBeLessThan(12);
  });

  it('a click into the crack goes into it, out of it the walk leaves on the nearest side', () => {
    const { walk, grid } = field(40);
    const into = walk([25, 20], [30.25, 20.25]);
    expect(into.at(-1)).toEqual({ x: 30.25, z: 20.25 });
    const out = walk([30.75, 20.25], [36, 26]);
    expect(metresOn(grid, out)).toBeLessThan(0.6);
  });

  it('who is at home on it walks as if it were grass', () => {
    const { sim, entity, walk } = field(24);
    sim.world.add(entity, GroundProof, { ids: ['ember'] });
    expect(walk([25, 20], [36, 20])).toEqual([
      { x: 25, z: 20 },
      { x: 36, z: 20 },
    ]);
  });

  it('the length limits count metres: when the way round is too long it goes through', () => {
    const { sim, entity, place, grid } = field(24);
    place(25, 20);
    const target = { x: 36, z: 20 };
    expect(planMove(contextOf(sim), entity, target, { maxPathLengthM: 12 })).toEqual({ ok: true });
    const line = [{ x: 25, z: 20 }, ...sim.world.require(entity, MovePath).waypoints];
    expect(metresOn(grid, line)).toBeCloseTo(1, 1);
  });

  it('a busy tick leaves everything to the plain search: the click works, straight through', () => {
    const { walk, grid } = field(24, (content) => {
      const { movement } = content.balance;
      const busy = { ...movement, search_budget_per_tick: 1, search_nodes_when_busy: 30 };
      return { ...content, balance: { ...content.balance, movement: busy } };
    });
    // Uses the budget of the tick up; the next one needs 23 of its 30 nodes.
    walk([10, 20], [15, 20]);
    expect(metresOn(grid, walk([25, 20], [36, 20]))).toBeCloseTo(1, 1);
  });

  it('spawn gives creatures of such ground their proof, others go round', () => {
    const { sim } = field(24, (content) => ({
      ...content,
      mobs: {
        ...content.mobs,
        'mob.hound': { ...createTestMob({ id: 'mob.hound' }), hazard_proof: ['ember'] },
      },
    }));
    const ctx = contextOf(sim);
    const hound = spawnMobAt(ctx, {
      zoneId: ZONE,
      templateId: 'mob.hound',
      x: 25,
      z: 20,
    }) as EntityId;
    const other = spawnMobAt(ctx, { zoneId: ZONE, templateId: 'mob.t', x: 25, z: 20 }) as EntityId;
    const cornersOf = (mob: EntityId) => {
      expect(planMove(ctx, mob, { x: 36, z: 20 })).toEqual({ ok: true });
      return sim.world.require(mob, MovePath).waypoints.length;
    };
    expect(cornersOf(hound)).toBe(1);
    expect(cornersOf(other)).toBeGreaterThan(1);
  });

  it('a fight does not start on a crack when a step further is in reach too', () => {
    const { sim, entity, place, grid } = field(40);
    const ctx = contextOf(sim);
    // Stand-off point and first point in reach lie on the crack (30–31), the target behind it.
    const mob = spawnMobAt(ctx, {
      zoneId: ZONE,
      templateId: 'mob.t',
      x: 32.4,
      z: 20.25,
    }) as EntityId;
    place(26, 20.25);
    expect(startAutoAttack(ctx, entity, mob).ok).toBe(true);
    let swings = 0;
    sim.bus.on('combat.attack_resolved', ({ src }) => {
      if (src !== entity) return;
      swings += 1;
      const { x, z } = sim.world.require(entity, Position);
      expect(hazardAt(grid, x, z)).toBeNull();
    });
    runTicks(sim, 40);
    expect(swings).toBeGreaterThan(0);
  });

  it('the ends of the legs of a long walk are harmless cells', () => {
    const { content, grid } = field(40);
    const nav = navGridFor(content, ZONE);
    const graph = routeGraph(nav, 16, grid.cells);
    for (let node = 0; node < graph.size; node++) {
      expect(hazardAt(grid, graph.x[node] as number, graph.z[node] as number)).toBeNull();
    }
    expect(routeGraph(nav, 16)).not.toBe(graph);
    expect(routeGraph(nav, 16, grid.cells)).toBe(graph);
  });
});
