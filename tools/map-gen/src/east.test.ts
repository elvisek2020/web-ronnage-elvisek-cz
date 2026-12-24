/**
 * M6.4 (docs/milestones/M6.4.md §7): Vraní útesy. Cliffs fall to the sea and show rock, the basalt steps have a side one climbs,
 * the ring and the ground of Bouřný tur are clear.
 */
import { GROUND_TYPES } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASALT_STEPS,
  CLIFF_CAMP,
  EAST_NPC_POINTS,
  EAST_ROADS,
  EAST_WAYSTONES,
  RAVEN_RING,
  STORM_GROUND,
} from './east-layout';
import { eastSteps } from './east';
import { nearestOnPolyline } from './canvas';
import { DEFAULT_SEED, floodFrom, generateGreenhollow, type GeneratedMap } from './index';
import { coastZ } from './south-layout';

let generated: GeneratedMap;
let reached: Uint8Array;
beforeAll(() => {
  generated = generateGreenhollow();
  reached = floodFrom(generated.canvas, generated.canvas.indexAt(60, 140));
}, 120_000);

const index = (x: number, z: number) => generated.canvas.indexAt(x, z);
const ground = (x: number, z: number) =>
  GROUND_TYPES[generated.canvas.ground[index(x, z)] as number];

describe('the cliffs', () => {
  it('close the whole way along the sea, as rock', () => {
    const { field } = generated.south;
    for (let x = 800; x < 985; x += 1) {
      const shore = coastZ(x);
      // From the land to the sea one meets a closed cell of rock before the water.
      let rock = false;
      let wet = false;
      for (let z = shore - 30; z < shore + 14 && !wet; z += 0.5) {
        if (ground(x, z) === 'water') wet = true;
        else if (ground(x, z) === 'rock' && !reached[index(x, z)]) rock = true;
        else if (rock) expect(reached[index(x, z)], `foot of the cliff (${x}, ${z})`).toBe(0);
      }
      expect(wet && rock, `x ${x}`).toBe(true);
      expect(field.at(x, shore - 34), `height at x ${x}`).toBeGreaterThan(4);
    }
  });
});

describe('the basalt steps', () => {
  it('stand off the roads and are climbed from behind', () => {
    for (const { points } of EAST_ROADS) {
      for (let z = 1180; z < 1420; z += 4) {
        for (let x = 770; x < 960; x += 4) {
          if (nearestOnPolyline(points, x, z).distance > 4) continue;
          expect(eastSteps(x, z, DEFAULT_SEED), `(${x}, ${z})`).toBe(0);
        }
      }
    }
    for (const { name, crest, height } of BASALT_STEPS) {
      let open = false;
      let rock = 0;
      for (const point of crest) {
        generated.canvas.forCircle(point.x, point.z, 20, (cell, x, z) => {
          if (reached[cell] && eastSteps(x, z, DEFAULT_SEED) > height * 0.55) open = true;
          if (!reached[cell] && ground(x, z) === 'rock') rock++;
        });
      }
      expect(open, name).toBe(true);
      expect(rock, name).toBeGreaterThan(60);
    }
  });
});

describe('places', () => {
  it('gives the fight with Bouřný tur a clear ground of 18 m', () => {
    const { x, z, clear, radius } = STORM_GROUND;
    let closed = 0;
    let ash = 0;
    let cells = 0;
    generated.canvas.forCircle(x, z, clear - 1, (cell, cx, cz) => {
      if (!reached[cell]) closed++;
      if (Math.hypot(cx - x, cz - z) > radius * 0.7) return;
      cells++;
      if (ground(cx, cz) === 'ash') ash++;
    });
    expect(closed).toBe(0);
    expect(ash / cells).toBeGreaterThan(0.95);
  });

  it('keeps the middle of Vraní kruh open and lets one in between the stones', () => {
    const { x, z, radius, stones } = RAVEN_RING;
    generated.canvas.forCircle(x, z, radius - 2, (cell) => expect(reached[cell]).toBe(1));
    expect(
      generated.south.props.filter(
        (p) =>
          p.model === 'standing_stone' && Math.abs(Math.hypot(p.x - x, p.z - z) - radius) < 0.1,
      ),
    ).toHaveLength(stones);
  });

  it('puts the camp of Libuše beside her stone', () => {
    const stone = EAST_WAYSTONES.find(({ id }) => id === 'utesy')!;
    const libuse = EAST_NPC_POINTS.trader_libuse!;
    expect(Math.hypot(CLIFF_CAMP.fire.x - stone.x, CLIFF_CAMP.fire.z - stone.z)).toBeLessThan(14);
    expect(Math.hypot(CLIFF_CAMP.fire.x - libuse.x, CLIFF_CAMP.fire.z - libuse.z)).toBeGreaterThan(
      2,
    );
    expect(reached[index(libuse.x, libuse.z)]).toBe(1);
  });
});
