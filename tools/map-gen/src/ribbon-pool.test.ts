/**
 * The pool of Bílá stužka lies where its water lands: at the foot of the cliff (the owner found the fall beside its pool, 30 December 2026).
 * That the picture of the fall ends in it: `cliff-fall.test.ts` of the client.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { COLS, GROUND_INDEX } from './canvas';
import { generateGreenhollow, type GeneratedMap } from './index';
import { putGlenBack, RIBBON_LAND } from './ribbon-testing';
import { RIBBON_POOL, RIVER_FORDS } from './world-layout';

let generated: GeneratedMap;
beforeAll(() => {
  generated = generateGreenhollow();
});

describe('the pool of Bílá stužka', () => {
  it('reaches from its outlet to the foot of the cliff on one level', () => {
    const { canvas, heights } = generated;
    const level = heights.grid.at(966, 470);
    const edge = RIBBON_POOL.x + RIBBON_POOL.rx;
    for (let x = 962.25; x < edge; x += 0.5) {
      const ground = canvas.ground[canvas.indexAt(x, 470)];
      expect([GROUND_INDEX.water, GROUND_INDEX.ford], `${x}`).toContain(ground);
      expect(heights.grid.at(x, 470), `${x}`).toBeCloseTo(level, 1);
    }
    // Right behind it the wall rises.
    expect(heights.grid.at(edge + 5, 470) - level).toBeGreaterThan(10);
  });

  it('closes open ground only under water, a stone of the ford or at the foot of the rock', () => {
    const { canvas } = generated;
    const before = canvas.blocked.slice();
    putGlenBack(canvas, { blocked: before }, true);
    const { rock, water } = GROUND_INDEX;
    const ends = RIVER_FORDS.find(({ id }) => id === 'ribbon_ford')!.points;
    const wrong: string[] = [];
    canvas.forRect(RIBBON_LAND, (index, x, z) => {
      if (before[index] || !canvas.blocked[index]) return;
      const ground = canvas.ground[index];
      if (ground === water) return;
      if (ends.some((end) => Math.hypot(end.x - x, end.z - z) < 3.5)) return;
      if (ground === rock) return; // steeper than one walks, and it looks like it
      wrong.push(`${x}, ${z}`);
    });
    expect(wrong).toEqual([]);
  });

  it('is crossed by a ford at its outlet, so one still comes from bank to bank without leaving the glen', () => {
    const { canvas } = generated;
    const inGlen = new Set<number>();
    canvas.forRect(RIBBON_LAND, (index) => canvas.blocked[index] || inGlen.add(index));
    const queue = [canvas.indexAt(970, 455)];
    const steps = new Map([[queue[0]!, 0]]);
    for (const index of queue)
      for (const next of [index - 1, index + 1, index - COLS, index + COLS]) {
        if (!inGlen.has(next) || steps.has(next)) continue;
        steps.set(next, steps.get(index)! + 1);
        queue.push(next);
      }
    // Half a metre a step, without diagonals.
    expect(steps.get(canvas.indexAt(965, 483))! / 2).toBeLessThan(45);
  });
});
