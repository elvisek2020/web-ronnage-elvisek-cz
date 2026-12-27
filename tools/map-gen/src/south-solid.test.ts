/**
 * M6.3 stage 2, walkability audit of the coast (docs/milestones/M6.3.md §17.3): what looks walkable is
 * walkable and what is blocked looks blocked. Here the ground and the goods of the generator; the drawn
 * geometry is compared by apps/client/src/render/town/solid-collision.test.ts.
 */
import { GROUND_TYPES } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  COLS,
  floodFrom,
  generateGreenhollow,
  RIVER_BRIDGE,
  SOUTH_NPC_POINTS,
  SOUTH_QUEST_POINTS,
  SOUTH_Z0,
  TOWN_HOUSES,
  TOWN_SPECIAL,
  ZONE_ROWS,
  type GeneratedMap,
} from './index';
import { doorOf } from './south-dressing';
import { standingCells, tideProps } from './solid-testing';
import { SOLID_RADII, solidCells, solidFootprint } from './south-solid';

let generated: GeneratedMap;
beforeAll(() => {
  generated = generateGreenhollow();
});

const groundAt = (index: number) => GROUND_TYPES[generated.canvas.ground[index] as number];
const at = (index: number) => ({
  x: ((index % COLS) + 0.5) / 2,
  z: (Math.floor(index / COLS) + 0.5) / 2,
});

describe('walkability audit: the ground of the coast', () => {
  it('has no invisible wall: open land ends at water, rock or something that stands there', () => {
    const { canvas, south, world, totems, ashCamps } = generated;
    const stands = standingCells(
      canvas,
      [...world.scatter, ...south.scatter],
      [...world.props, ...south.props, ...tideProps(generated), ...totems, ...ashCamps],
    );
    const visible = new Set(['water', 'rock']);
    const walls: string[] = [];
    let border = 0;
    // The rows on both sides of z 1024 as well: ./north-solid.test.ts ends one row before them.
    for (let row = SOUTH_Z0 * 2 - 2; row < ZONE_ROWS - 1; row++) {
      for (let col = 1; col < COLS - 1; col++) {
        const index = row * COLS + col;
        if (!canvas.blocked[index]) continue;
        const steps = [1, -1, COLS, -COLS];
        if (!steps.some((step) => canvas.blocked[index + step] === 0)) continue;
        border++;
        // The scene shows the ground on a 1 m grid, so a neighbour may give the look.
        if ([0, ...steps].some((step) => visible.has(groundAt(index + step) as string))) continue;
        if (stands[index]) continue;
        const { x, z } = at(index);
        walls.push(`${x},${z} ${groundAt(index)}`);
      }
    }
    expect(border).toBeGreaterThan(5000);
    // A few cells may close as tiny pockets between trunks and stones.
    expect(walls.length, walls.slice(0, 12).join(' | ')).toBeLessThanOrEqual(24);
  });

  it('opens the river banks down to the water', () => {
    const { canvas } = generated;
    let bank = 0;
    let open = 0;
    for (let z = 1100; z < 1400; z += 0.5) {
      if (z > RIVER_BRIDGE.z0 - 2 && z < RIVER_BRIDGE.z1 + 2) continue;
      for (const side of [-1, 1]) {
        // Outwards from the middle of the stream: the first cell of land.
        let x = 645;
        for (let probe = 630; probe < 660; probe += 0.5) {
          if (groundAt(canvas.indexAt(probe, z)) === 'water') x = probe;
        }
        while (groundAt(canvas.indexAt(x, z)) === 'water') x += side * 0.5;
        bank++;
        if (canvas.blocked[canvas.indexAt(x + side * 0.5, z)] === 0) open++;
      }
    }
    expect(open / bank).toBeGreaterThan(0.85);
  });

  it('keeps woods open enough to see and to fight in', () => {
    const { canvas, south } = generated;
    const trees = [
      ...south.scatter.filter((tree) => tree.blocks === 'trunk'),
      ...south.props.filter((prop) => prop.model.startsWith('tree_')),
    ].filter(({ x, z }) => z < 1232 || x < 430 || x > 660);
    for (let z = 1050; z < 1440; z += 10) {
      for (let x = 30; x < 1000; x += 10) {
        const near = trees.filter((t) => Math.abs(t.x - x) < 10 && Math.abs(t.z - z) < 10);
        if (canvas.blocked[canvas.indexAt(x, z)]) continue;
        expect(near.length, `trees within 20 × 20 m of (${x}, ${z})`).toBeLessThanOrEqual(14);
      }
    }
  });
});

describe('walkability audit: the goods of the town', () => {
  it('blocks what looks solid, except where it would shut in a yard, a door or a person', () => {
    const { canvas, south } = generated;
    const spots = [...Object.values(SOUTH_NPC_POINTS), ...Object.values(SOUTH_QUEST_POINTS).flat()];
    const doors = [...TOWN_SPECIAL, ...TOWN_HOUSES].map(doorOf);
    let solid = 0;
    let open = 0;
    for (const prop of [...south.props, ...south.tideProps]) {
      if (!solidFootprint(prop) && SOLID_RADII[prop.model] === undefined) continue;
      for (const index of solidCells({ canvas }, prop)) {
        const p = at(index);
        if (groundAt(index) === 'boardwalk') continue;
        if ([...spots, ...doors].some((s) => Math.hypot(s.x - p.x, s.z - p.z) < 1.7)) continue;
        solid++;
        if (!canvas.blocked[index]) open++;
      }
    }
    expect(solid).toBeGreaterThan(1500);
    expect(open / solid).toBeLessThan(0.05);
  });

  it('lets one walk into the porch of the smithy, the loggia of the town hall and beside the apse', () => {
    const reached = floodFrom(generated.canvas, generated.canvas.indexAt(60, 140));
    const open = (x: number, z: number) => reached[generated.canvas.indexAt(x, z)] === 1;
    for (const [x, z] of [
      [495.75, 1316.75],
      [495.75, 1322.75],
      [505.75, 1287.75],
      [510.75, 1288.75],
      [449.25, 1280.75],
      [449.25, 1293.25],
    ] as const) {
      expect(open(x, z), `${x}, ${z}`).toBe(true);
    }
    // The forge, a pillar of the arcade and the apse itself stay solid.
    for (const [x, z] of [
      [493.75, 1320.75],
      [507, 1288.75],
      [450.75, 1287.25],
    ] as const) {
      expect(open(x, z), `${x}, ${z}`).toBe(false);
    }
  });
});
