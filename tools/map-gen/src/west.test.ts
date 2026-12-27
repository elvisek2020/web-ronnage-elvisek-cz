/**
 * M6.4 (docs/milestones/M6.4.md §6): Slaniska. The dykes of the salt works are ways, the wreck closes what it covers and
 * nothing beside it, the creeks are mud one walks through and the inlets are the sea.
 */
import { GROUND_TYPES } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { distanceToRect } from './canvas';
import { inPropFrame } from './decks';
import { DEFAULT_SEED, floodFrom, generateGreenhollow, type GeneratedMap } from './index';
import { SALT_HUT, SALT_PANS, WEST_QUEST_POINTS, WRECK, WRECK_HULL } from './west-layout';
import { creekDistance, inletDistance } from './west-tides';

let generated: GeneratedMap;
let reached: Uint8Array;
beforeAll(() => {
  generated = generateGreenhollow();
  reached = floodFrom(generated.canvas, generated.canvas.indexAt(60, 140));
});

const index = (x: number, z: number) => generated.canvas.indexAt(x, z);
const ground = (x: number, z: number) =>
  GROUND_TYPES[generated.canvas.ground[index(x, z)] as number];

describe('the salt works', () => {
  it('has dykes one walks from end to end, 24 basins of water, and a way all round', () => {
    const { origin, pitch, size, columns, rows, area } = SALT_PANS;
    const open = (x: number, z: number) =>
      expect(reached[index(x, z)], `(${x}, ${z}) ${ground(x, z)}`).toBe(1);
    for (let c = 0; c + 1 < columns; c++) {
      const x = origin.x + c * pitch.x + (size.x + pitch.x) / 2;
      for (let z = area.z0 + 1; z < area.z1 - 1; z += 0.5) open(x, z);
    }
    for (let r = 0; r + 1 < rows; r++) {
      const z = origin.z + r * pitch.z + (size.z + pitch.z) / 2;
      for (let x = area.x0 + 1; x < area.x1 - 1; x += 0.5) open(x, z);
    }
    let basins = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        const [x, z] = [origin.x + c * pitch.x + size.x / 2, origin.z + r * pitch.z + size.z / 2];
        expect(ground(x, z)).toBe('water');
        expect(reached[index(x, z)]).toBe(0);
        basins++;
      }
    }
    expect(basins).toBe(generated.south.props.filter((p) => p.model === 'salt_pan').length);
    expect(distanceToRect(area, SALT_HUT.area.x0, SALT_HUT.area.z0)).toBeGreaterThan(2);
    for (const point of WEST_QUEST_POINTS.salt_marks ?? []) open(point.x, point.z);
  });
});

describe('the wreck', () => {
  it('closes her hull and leaves the sand beside it open', () => {
    const { canvas } = generated;
    let hull = 0;
    canvas.forCircle(WRECK.x, WRECK.z, 13, (cell, x, z) => {
      const { u, v } = inPropFrame(WRECK, x, z);
      const k = WRECK_HULL.findIndex(([at], i) => v >= at && v <= (WRECK_HULL[i + 1]?.[0] ?? -99));
      const half = k < 0 ? 0 : Math.max(WRECK_HULL[k]![1], WRECK_HULL[k + 1]![1]);
      const inner = k < 0 ? 0 : Math.min(WRECK_HULL[k]![1], WRECK_HULL[k + 1]![1]);
      if (k >= 0 && Math.abs(u) < inner - 0.1) {
        hull++;
        expect(canvas.blocked[cell], `hull (${x}, ${z})`).toBe(1);
      } else if (Math.abs(u) > half + 0.4 && ground(x, z) === 'sand') {
        const thing = generated.south.props.some(
          (p) => p.model !== 'shipwreck' && Math.hypot(p.x - x, p.z - z) < 2.4,
        );
        if (!thing) expect(canvas.blocked[cell], `sand (${x}, ${z})`).toBe(0);
      }
    });
    expect(hull / 4).toBeGreaterThan(70); // m²
    const log = WEST_QUEST_POINTS.ships_log?.[0];
    expect(log && reached[index(log.x, log.z)]).toBe(1);
  });
});

describe('the tideways', () => {
  it('wind to the sea: mud one can wade through, water only in the western inlet, wet sand in the middle one (P1)', () => {
    let mud = 0;
    let waded = 0;
    const inlet = { water: 0, sand: 0 };
    for (let z = 1110; z < 1500; z += 1) {
      for (let x = 36; x < 316; x += 1) {
        if (distanceToRect(SALT_PANS.area, x, z) === 0) continue;
        const creek = creekDistance(x, z, DEFAULT_SEED);
        if (z < 1440 && creek < -0.8 && ground(x, z) === 'mud') {
          mud++;
          if (reached[index(x, z)]) waded++;
        }
        if (inletDistance(x, z, DEFAULT_SEED) < -0.8) {
          // The sea behind the middle one falls dry with the tide (./tide-shape): no water stands in it any more.
          const west = x < 220;
          expect(ground(x, z) === 'water', `(${x}, ${z})`).toBe(west);
          inlet[west ? 'water' : 'sand']++;
        }
      }
    }
    expect(mud).toBeGreaterThan(1200);
    expect(waded / mud).toBeGreaterThan(0.97);
    expect(inlet.water).toBeGreaterThan(20);
    expect(inlet.sand).toBeGreaterThan(20);
  });
});
