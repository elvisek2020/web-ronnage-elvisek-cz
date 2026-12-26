/**
 * M4.18 (docs/milestones/M4.18.md §2.5): the fights on the floor of Popelný kotel stay fair although its cracks burn. Both
 * classes at the level of the quest, in the gear of the shop, against the foreman and the ash lord at their real place;
 * the player starts on any side and steps off a crack within a second. R2.1: he leaves four of five marks on the ground.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { rareGroundsOf, type ContentBundle } from '@ronnage/content-schema';
import {
  applyDamage,
  callRare,
  cellAt,
  findPath,
  GAME_MODULES,
  hazardAt,
  hazardGridFor,
  livingMobOf,
  navGridFor,
  navRegions,
  pathCostBound,
  smoothPath,
  SPAWN_COMMANDS,
  STEP_COST,
  type Point2,
} from '@ronnage/sim';
import { contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { duel, HANDS, type Duel } from './duel';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const AREA = 'ash_boss';
const LEVEL = 19;
const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
}, 900_000);

const wins = (duels: Duel[]) => duels.filter(({ won }) => won).length;
const mean = (duels: Duel[], of: (d: Duel) => number) =>
  duels.reduce((sum, d) => sum + of(d), 0) / duels.length;

describe('fights in the crater (M4.18)', () => {
  it.each(
    Object.keys(HANDS).flatMap((classId) =>
      (['mob.ash_foreman', 'mob.ash_lord'] as const).map((mob) => [classId, mob] as const),
    ),
  )('%s against %s: the cracks decide no fight', (classId, mobId) => {
    const fight = (hazards: boolean) =>
      SEEDS.map((seed) => {
        const balance = { ...content.balance };
        if (!hazards) delete balance.hazards;
        return duel({
          content: { ...content, balance },
          classId,
          mob: content.mobs[mobId]!,
          level: LEVEL,
          gear: 'beacon',
          area: AREA,
          draughts: 3,
          anySide: true,
          stepsOffAfterMs: 800,
          dodge: 0.8,
          seed,
        });
      });
    const cold = fight(false);
    const hot = fight(true);
    const line = `${classId} ${mobId}: ${wins(hot)} (cold ${wins(cold)}) of 50, ${mean(hot, (d) => d.burns).toFixed(1)} burns, ${mean(hot, (d) => d.seconds).toFixed(0)} s (${mean(cold, (d) => d.seconds).toFixed(0)}), left ${mean(hot, (d) => d.hpLeft).toFixed(2)} (${mean(cold, (d) => d.hpLeft).toFixed(2)})`;
    // The foreman is no danger at this level. The lord is a named rare („nechoď na něj bez pomoci“): alone the rune mage
    // mostly loses to him on cold ground too.
    if (mobId === 'mob.ash_foreman') expect(wins(hot), line).toBeGreaterThanOrEqual(45);
    expect(wins(hot), line).toBeGreaterThanOrEqual(wins(cold) - 5);
  });
});

describe('the crawlers of the crater (M4.18 §2.2)', () => {
  // Their web holds for 2.5 s. Nobody burns while held, so it never doubles a mistake: the fight on a crack ends like
  // the same fight on cold ground.
  it.each(Object.keys(HANDS))('%s caught on a crack by two of them', (classId) => {
    const fight = (hazards: boolean) =>
      SEEDS.map((seed) => {
        const balance = { ...content.balance };
        if (!hazards) delete balance.hazards;
        return duel({
          content: { ...content, balance },
          classId,
          mob: content.mobs['mob.ash_crawler']!,
          count: 2,
          level: LEVEL,
          gear: 'beacon',
          area: AREA,
          draughts: 3,
          anySide: true,
          stepsOffAfterMs: 800,
          // The place comes from the ground itself, so both runs start on the same spot.
          onHurtingGround: hazards,
          seed,
        });
      });
    const cold = fight(false);
    const hot = fight(true);
    const line = `${classId}: ${wins(hot)} (cold ${wins(cold)}) of 50, ${mean(hot, (d) => d.burns).toFixed(1)} burns, most ${Math.max(...hot.map((d) => d.burns))}, left ${mean(hot, (d) => d.hpLeft).toFixed(2)} (${mean(cold, (d) => d.hpLeft).toFixed(2)})`;
    expect(wins(hot), line).toBeGreaterThanOrEqual(wins(cold) - 5);
    expect(
      mean(hot, (d) => d.burns),
      line,
    ).toBeLessThan(5);
  });
});

describe('the ash lord and his foreman (M4.18 §4)', () => {
  it('the lord comes only in the place of the foreman, whoever of the ground died last', () => {
    const zone = Object.values(content.zones).find(({ spawns }) =>
      spawns.some((spawn) => 'area' in spawn && spawn.area === AREA),
    )!;
    const spawns = zone.spawns.filter((spawn) => 'area' in spawn && spawn.area === AREA);
    const ground = rareGroundsOf({ spawns }).get('mob.ash_lord')!.spawns;
    for (const seed of [1, 2, 3, 4, 5]) {
      const sim = createTestSimulation({
        modules: GAME_MODULES,
        seed,
        content: { ...content, zones: { ...content.zones, [zone.id]: { ...zone, spawns } } },
      });
      sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: zone.id } });
      sim.step();
      const ctx = contextOf(sim);
      const living = (id: string) => livingMobOf(sim.world, zone.id, id);
      const kill = (id: string) => {
        const mob = living(id)!;
        applyDamage(ctx, mob, 1_000_000, null);
        return callRare(ctx, mob, 'mob.ash_lord', ground);
      };
      const strong = () => ['mob.ash_foreman', 'mob.ash_lord'].filter((id) => living(id) !== null);
      if (living('mob.ash_foreman') === null) continue; // the lord came by chance
      expect(kill('mob.ash_crawler')).toBe(false);
      for (let i = 0; i < 80; i++) sim.step();
      expect(strong()).toEqual(['mob.ash_foreman']);
      expect(kill('mob.ash_foreman')).toBe(true);
      for (let i = 0; i < 400; i++) {
        sim.step();
        expect(strong().length).toBeLessThanOrEqual(1);
      }
      expect(strong()).toEqual(['mob.ash_lord']);
    }
  });
});

describe('clicks over the cracks of the real map (M4.18 §2.4)', () => {
  const ZONE_ID = 'zone.greenhollow';

  /** Metres of a line on ground that hurts. */
  function burningMetres(points: readonly Point2[]): number {
    const hazards = hazardGridFor(content, ZONE_ID)!;
    let on = 0;
    points.slice(1).forEach((b, i) => {
      const a = points[i]!;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.ceil(length / 0.1));
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        if (hazardAt(hazards, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) on += length / steps;
      }
    });
    return on;
  }

  /** The way somebody who minds the cracks walks, and the one of a hound; null = no way. */
  function ways(from: Point2, to: Point2): { careful: Point2[]; plain: Point2[] } | null {
    const grid = navGridFor(content, ZONE_ID);
    const [start, goal] = [cellAt(grid, from.x, from.z)!, cellAt(grid, to.x, to.z)!];
    const regions = navRegions(grid);
    const region = regions[start.row * grid.cols + start.col];
    if (region === 0 || region !== regions[goal.row * grid.cols + goal.col]) return null;
    const { cells } = hazardGridFor(content, ZONE_ID)!;
    const cost = content.balance.hazards!.grounds.ember!.path_cost_m * STEP_COST.straight;
    const line = (avoid?: { cells: Uint8Array; extra: number[] }) => {
      const maxCost = pathCostBound(160, grid.cellSize);
      const found = findPath(grid, start, goal, {
        maxNodes: 40_000,
        maxCost,
        ...(avoid && { avoid }),
      });
      if (!found.ok) throw new Error(`${from.x}, ${from.z}: ${found.reason}`);
      return smoothPath(grid, from, found.cells, to, avoid);
    };
    return { careful: line({ cells, extra: [0, cost] }), plain: line() };
  }

  it('walk round short cracks and cross the long ones on the short way', () => {
    let careful = 0;
    let plain = 0;
    let pairs = 0;
    for (let i = 0; i < 400; i++) {
      // A fixed lattice over the waste, 10 to 50 m a walk.
      const from = { x: 770.25 + ((i * 37) % 220), z: 670.25 + ((i * 61) % 310) };
      const angle = i * 2.4;
      const length = 10 + (i % 41);
      const to = { x: from.x + length * Math.sin(angle), z: from.z + length * Math.cos(angle) };
      if (to.x > 995 || to.z > 995) continue;
      const both = ways(from, to);
      if (!both) continue;
      pairs++;
      careful += burningMetres(both.careful);
      plain += burningMetres(both.plain);
    }
    expect(pairs).toBeGreaterThan(200);
    expect(plain).toBeGreaterThan(80);
    expect(careful).toBeLessThan(plain / 5);
  });

  it('from the ramp of the crater to its far wall no line is walked along', () => {
    const both = ways({ x: 886, z: 872 }, { x: 915, z: 928 })!;
    // The net closes its plates, so some lines have to be crossed: one metre each.
    expect(burningMetres(both.careful)).toBeLessThan(8);
    expect(burningMetres(both.careful)).toBeLessThanOrEqual(burningMetres(both.plain));
  });
});
