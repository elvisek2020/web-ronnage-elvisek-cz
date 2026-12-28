/**
 * The volcano around Popelný kotel (./volcano, docs/maps.md „Sopka“): a mountain over the land of release 20261226.1700 that
 * moves nobody. Which cells are open is asked on the land before it (`HeightResult.walked`; ./north-frozen.test.ts holds ground and
 * collision to their old hashes), here is what the new shape owes to them.
 */
import { MAX_WALKABLE_SLOPE } from '@ronnage/content-schema';
import { VOLCANO_LOOK, volcanoLook } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { nearestOnPolyline } from './canvas';
import { HEIGHT_SPACING_M, quadSlope } from './heights';
import {
  BLACK_WATCH,
  CAULDRON,
  floodFrom,
  generateGreenhollow,
  ROADS,
  TRAILS,
  type GeneratedMap,
} from './index';
import { VOLCANO } from './volcano';

let map: GeneratedMap;
beforeAll(() => {
  map = generateGreenhollow();
});

const { x: CX, z: CZ, gap } = CAULDRON;
/** Point `r` metres from the middle, `deg` degrees from the back (as in `volcanoLook`). */
const at = (deg: number, r: number) => {
  const angle = Math.atan2(-gap.z, -gap.x) + (deg * Math.PI) / 180;
  return { x: CX + Math.cos(angle) * r, z: CZ + Math.sin(angle) * r };
};
const height = (deg: number, r: number): number => {
  const p = at(deg, r);
  return map.heights.grid.at(p.x, p.z);
};
const floorY = () => map.heights.grid.at(CX, CZ);
const open = (x: number, z: number) => map.canvas.blocked[map.canvas.indexAt(x, z)] === 0;
/** Every cell of 0.5 m around the volcano. */
function eachCell(reach: number, fn: (x: number, z: number, isOpen: boolean) => void): void {
  for (let z = CZ - reach + 0.25; z < CZ + reach; z += 0.5) {
    for (let x = CX - reach + 0.25; x < CX + reach; x += 0.5) fn(x, z, open(x, z));
  }
}

describe('the volcano moves nobody', () => {
  it('raises only its own ground: nothing beyond it, not the floor, not the way in, no road', () => {
    // The castle was built later and far away (./castle.test.ts).
    const { bare: grid, walked } = map.heights;
    const ways = [...ROADS, ...TRAILS];
    let raised = 0;
    grid.forAll((i, j, x, z) => {
      const by = Math.abs(grid.get(i, j) - walked.get(i, j));
      if (by < 1e-9) return;
      raised++;
      const r = Math.hypot(x - CX, z - CZ);
      expect(r, `${x}, ${z}`).toBeLessThan(VOLCANO.reach);
      expect(r, `${x}, ${z}`).toBeGreaterThan(CAULDRON.floorRadius);
      const way = Math.min(...ways.map(({ points }) => nearestOnPolyline(points, x, z).distance));
      expect(way, `road at ${x}, ${z}`).toBeGreaterThan(9);
    });
    expect(raised).toBeGreaterThan(1000);
  });

  it('keeps every quad gentle in which somebody can stand', () => {
    const { grid, walked } = map.heights;
    const cells = HEIGHT_SPACING_M * 2;
    let quads = 0;
    let steepest = 0;
    grid.forBox(CX - 116, CZ - 116, CX + 112, CZ + 116, (i, j, x, z) => {
      let stands = false;
      for (let k = 0; k < cells * cells && !stands; k++)
        stands = open(x + (k % cells) / 2 + 0.25, z + Math.floor(k / cells) / 2 + 0.25);
      if (!stands) return;
      quads++;
      const slope = quadSlope(grid, i, j);
      // Steep before is steep now, but nothing gets there because of the mountain.
      if (slope > quadSlope(walked, i, j) + 1e-6) steepest = Math.max(steepest, slope);
    });
    expect(quads).toBeGreaterThan(2000);
    expect(steepest).toBeLessThan(0.45);
    expect(steepest).toBeLessThan(MAX_WALKABLE_SLOPE);
  });

  it('nobody climbs in: over the floor and beyond the gap there is no open cell on the wall', () => {
    const top = floorY() + 24;
    const climbed: string[] = [];
    eachCell(66, (x, z, isOpen) => {
      if (isOpen && map.heights.grid.at(x, z) > top) climbed.push(`${x}, ${z}`);
    });
    expect(climbed).toEqual([]);
    // With the gap closed the floor is a world of its own.
    const { canvas } = map;
    const shut = Object.assign(Object.create(canvas) as typeof canvas, {
      blocked: canvas.blocked.slice(),
    });
    canvas.forCircle(CX + gap.x * 56, CZ + gap.z * 56, 21, (index, x, z) => {
      const ahead = (x - CX) * gap.x + (z - CZ) * gap.z;
      if (Math.abs(ahead - 56) < 1.5) shut.blocked[index] = 1;
    });
    const inside = floodFrom(shut, canvas.indexAt(CX, CZ + 2));
    expect(inside[canvas.indexAt(870, 826)]).toBe(0);
    expect(inside[canvas.indexAt(CX, CZ - 20)]).toBe(1);
  });

  it('what glows burns: no vein within 1.2 m of a cell where somebody can stand', () => {
    const look = { basalt: 0, stream: 0, vein: 0 };
    let nearest = Infinity;
    let glowing = 0;
    eachCell(VOLCANO_LOOK.reach, (x, z, isOpen) => {
      const { vein } = volcanoLook(x, z, look);
      if (isOpen) nearest = Math.min(nearest, vein);
      else if (vein < 0.5) glowing++;
    });
    expect(nearest).toBeGreaterThan(1.2);
    expect(glowing / 4).toBeGreaterThan(60); // m²
  });

  it('the tongue of old lava over the heart glows on closed rock only', () => {
    const { heart, crest } = VOLCANO_LOOK;
    const axis = Math.atan2(-gap.z, -gap.x) + (heart.deg * Math.PI) / 180;
    const [cos, sin] = [Math.cos(axis), Math.sin(axis)];
    let wall = 0;
    const open: string[] = [];
    eachCell(crest + 3, (x, z, isOpen) => {
      const [dx, dz] = [x - CX, z - CZ];
      const r = Math.hypot(dx, dz);
      // Where `heartFallGlsl` of the client can draw, and a step around it.
      if (dx * cos + dz * sin < 0 || r < heart.from - 2 || Math.abs(dz * cos - dx * sin) > 12)
        return;
      if (map.heights.grid.at(x, z) < floorY() + 1.5) return;
      wall++;
      if (isOpen) open.push(`${x}, ${z}`);
    });
    expect(wall).toBeGreaterThan(500);
    expect(open).toEqual([]);
    // The rock goes on over the place where it comes out.
    const p = at(heart.deg, crest - 1);
    expect(map.heights.grid.at(p.x, p.z) - floorY()).toBeGreaterThan(heart.fall.top);
  });
});

describe('the volcano looks like one', () => {
  it('has one summit at the back and falls to low shoulders beside the gap', () => {
    const crest = (deg: number) =>
      Math.max(...Array.from({ length: 20 }, (_, k) => height(deg, 46 + k * 0.5))) - floorY();
    expect(crest(VOLCANO.summit)).toBeGreaterThan(58);
    for (const deg of [-125, 125]) {
      expect(crest(deg), `${deg}°`).toBeLessThan(42);
      expect(crest(deg), `${deg}°`).toBeGreaterThan(18);
    }
    for (const side of [-1, 1]) {
      const way = [20, 55, 90, 125].map((deg) => crest(VOLCANO.summit + side * deg));
      // Teeth, but all in all always down.
      for (let k = 2; k < way.length; k++) expect(way[k]).toBeLessThan(way[k - 2] as number);
    }
  });

  it('falls outwards all the way: wall, foot, and an apron of ash one walks up on', () => {
    for (let deg = -120; deg <= 120; deg += 15) {
      const [top, face, foot] = [height(deg, 54), height(deg, 61), height(deg, 68)];
      expect(top, `${deg}°`).toBeGreaterThan(face);
      expect(face, `${deg}°`).toBeGreaterThan(foot);
    }
    const { walked } = map.heights;
    const rise = Array.from({ length: 49 }, (_, k) => {
      const [deg, r] = [k * 5 - 120, 74];
      const p = at(deg, r);
      return height(deg, r) - walked.at(p.x, p.z);
    }).sort((a, b) => a - b);
    expect(rise[24]).toBeGreaterThan(6);
  });

  it('gives the camera of somebody on the floor the room it had', () => {
    const { grid, walked } = map.heights;
    for (let deg = -140; deg <= 140; deg += 5) {
      for (let r = CAULDRON.floorRadius; r <= VOLCANO.innerKept - 4; r += 1) {
        const p = at(deg, r);
        expect(grid.at(p.x, p.z), `${deg}°, ${r} m`).toBeLessThanOrEqual(walked.at(p.x, p.z) + 0.3);
      }
    }
  });

  it('shows its heart to the camp U Hlásky and to the top of Černá Hláska', () => {
    const { heart } = VOLCANO_LOOK;
    const p = at(heart.deg, (heart.from + heart.to) / 2 + 1);
    const target = map.heights.grid.at(p.x, p.z) + 7;
    const sees = (x: number, z: number) => {
      const eye = map.heights.grid.at(x, z) + 6; // the camera behind the shoulder
      for (let k = 1; k < 194; k++) {
        const t = k / 200;
        const ground = map.heights.grid.at(x + (p.x - x) * t, z + (p.z - z) * t);
        if (ground > eye + (target - eye) * t) return false;
      }
      return true;
    };
    expect(sees(843, 778)).toBe(true); // the road before the southern gate
    expect(sees(BLACK_WATCH.x + 4, BLACK_WATCH.z + 14)).toBe(true);
  });
});
