/** The sea beyond the zone is the sea in it: same water, no seam, no stripes, on every side and for any depth. */
import { encodeGroundRuns, GROUND_TYPES, type ZoneScene } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { OUTER_SEA_RUN_M, SEA_PERIOD_M } from './atlas-closed';
import { createAtlasPainter } from './atlas-paint';
import { createSeaPainter, outerFog, seaShoreOf, seaWaves, type SeaPiece } from './atlas-sea';

const W = 256;
/** Land down to a waving coast at z ≈ 200, water below it to the end of a zone `depth` m deep. */
function coastScene(depth: number): ZoneScene {
  const palette = [...GROUND_TYPES];
  const [sand, water] = [palette.indexOf('sand'), palette.indexOf('water')];
  const cells = Array.from({ length: W * depth }, (_, i) => {
    const [x, z] = [i % W, Math.floor(i / W)];
    const island = Math.hypot(x - 128, z - 300) < 12;
    return z < 200 + 8 * Math.sin(x / 30) || island ? sand : water;
  });
  return {
    id: 'map.coast',
    source: 'coast.tmj',
    width_m: W,
    depth_m: depth,
    ground: { cell_size_m: 1, cols: W, rows: depth, palette, runs: encodeGroundRuns(cells) },
    spawns: [],
    areas: [],
    props: [],
  };
}

const painted = (depth: number) => {
  const scene = coastScene(depth);
  const sea = createSeaPainter(scene, 1)!;
  sea.step(Number.POSITIVE_INFINITY);
  return { scene, sea };
};

/** The pixel of a piece at whole metres (1 px per metre), null outside of it. */
function pixel(piece: SeaPiece, x: number, z: number): number[] | null {
  const [px, py] = [x - piece.x, z - piece.z];
  if (px < 0 || py < 0 || px >= piece.width || py >= piece.height) return null;
  const at = (py * piece.width + px) * 4;
  return [...piece.data.subarray(at, at + 4)];
}

describe.each([232, 640])('the sea beyond a zone %i m deep', (depth) => {
  it('goes on from the painting of the zone without a seam', () => {
    const { scene, sea } = painted(depth);
    const base = createAtlasPainter(scene, { pxPerM: 1 });
    base.step(Number.POSITIVE_INFINITY);
    const { data, width } = base.raster;
    const inside = (x: number, z: number) => [
      ...data.subarray((z * width + x) * 4, (z * width + x) * 4 + 4),
    ];
    const around = sea.pieces.filter(({ kind }) => kind !== 'open');
    const outside = (x: number, z: number) =>
      around.map((piece) => pixel(piece, x, z)).find((found) => found !== null)!;
    // Averages of 8 m along the edge: the grain of the paper is noise.
    const mean = (points: number[][]) =>
      [0, 1, 2].map((i) => points.reduce((sum, p) => sum + p[i]!, 0) / points.length);
    const compare = (a: number[][], b: number[][], what: string) =>
      mean(a).forEach((value, i) => expect(Math.abs(value - mean(b)[i]!), what).toBeLessThan(9));
    const eight = Array.from({ length: 8 }, (_, i) => i);
    for (let x = 0; x < W; x += 8) {
      compare(
        eight.map((i) => inside(x + i, depth - 1)),
        eight.map((i) => outside(x + i, depth)),
        `south ${x}`,
      );
    }
    for (let z = 228; z + 8 <= depth; z += 8) {
      for (const [edge, next] of [
        [0, -1],
        [W - 1, W],
      ] as const) {
        compare(
          eight.map((i) => inside(edge, z + i)),
          eight.map((i) => outside(next, z + i)),
          `side ${next} ${z}`,
        );
      }
    }
  });

  it('is the same in every piece that shows a place', () => {
    const { sea } = painted(depth);
    let shared = 0;
    for (const a of sea.pieces) {
      for (const b of sea.pieces) {
        if (a === b || a.kind === 'open' || b.kind === 'open') continue;
        for (let z = b.z; z < b.z + b.height; z += 3) {
          for (let x = b.x; x < b.x + b.width; x += 3) {
            const other = pixel(a, x, z);
            if (!other) continue;
            shared += 1;
            const own = pixel(b, x, z)!;
            own.forEach((v, i) =>
              expect(Math.abs(v - other[i]!), `${x} ${z}`).toBeLessThanOrEqual(1),
            );
          }
        }
      }
    }
    expect(shared).toBeGreaterThan(20);
  });

  it('repeats: the coast after its run, the open water in both directions', () => {
    const { sea } = painted(depth);
    const [open] = sea.pieces.filter(({ kind }) => kind === 'open');
    for (const i of [0, 1, 2, 3]) {
      expect(pixel(open!, 5, SEA_PERIOD_M + i)).toEqual(pixel(open!, 5, i));
      expect(pixel(open!, SEA_PERIOD_M + i, 77)).toEqual(pixel(open!, i, 77));
    }
    const west = sea.pieces.find(({ kind, side }) => kind === 'coast' && side === -1)!;
    const near = -OUTER_SEA_RUN_M - 2;
    for (let z = west.z; z < west.z + west.height; z += 5) {
      expect(pixel(west, near - SEA_PERIOD_M, z)).toEqual(pixel(west, near, z));
    }
    // Far from the shore it goes over to the tile.
    const [x, z] = [near, west.z + west.height - 2];
    const wrap = (v: number) => ((v % SEA_PERIOD_M) + SEA_PERIOD_M) % SEA_PERIOD_M;
    expect(pixel(west, x, z)).toEqual(pixel(open!, wrap(x), wrap(z)));
  });

  it('puts the coast beside the sheet on where the one inside ends', () => {
    const { sea } = painted(depth);
    const { coastAt } = sea.shore;
    expect(Math.abs(coastAt(-1) - coastAt(0))).toBeLessThan(2);
    expect(Math.abs(coastAt(W) - coastAt(W - 1))).toBeLessThan(2);
    expect(Math.abs(coastAt(40) - (200 + 8 * Math.sin(40 / 30)))).toBeLessThan(2);
    // Farther out it climbs north, so the peaks behind it do not stand in the water.
    expect(coastAt(-500)).toBeLessThan(coastAt(0) - 25);
  });

  it('has waves in and out of the zone, away from every shore', () => {
    const scene = coastScene(depth);
    const shore = seaShoreOf(scene)!;
    const waves = seaWaves(scene, shore);
    const box = { x0: -400, z0: 0, x1: W + 400, z1: depth + 400 };
    const found: [number, number][] = [];
    waves(box, 2, false, (x, z) => found.push([x, z]));
    const outside = found.length;
    expect(outside).toBeGreaterThan(100);
    waves(box, 2, true, (x, z) => found.push([x, z]));
    if (depth > 300) expect(found.length).toBeGreaterThan(outside + 20);
    for (const [x, z] of found) {
      expect(z).toBeGreaterThan(shore.coastAt(x) + 20);
      if (depth > 300) expect(Math.hypot(x - 128, z - 300)).toBeGreaterThan(30);
    }
  });
});

describe('the sea nobody has seen', () => {
  const shore = seaShoreOf(coastScene(232))!;
  const grid = { cols: 32, rows: 29, cellM: 8 };
  const paper = (hidden: (col: number) => boolean) =>
    Uint8Array.from({ length: 32 * 29 }, (_, i) => (hidden(i % 32) ? 255 : 0));
  const alphaAt = (fog: ReturnType<typeof outerFog>, x: number, z: number) => {
    const [c, r] = [Math.floor((x - fog.x) / 16), Math.floor((z - fog.z) / 16)];
    return fog.data[(r * fog.cols + c) * 4 + 3]! / 255;
  };

  it('needs no paper when all of the shore is known', () => {
    expect(
      outerFog(
        shore,
        paper(() => false),
        grid,
      ).hides,
    ).toBe(false);
  });

  it('opens before a known stretch and stays paper before the others', () => {
    const fog = outerFog(
      shore,
      paper((col) => col >= 16),
      grid,
    );
    expect(fog.hides).toBe(true);
    expect(alphaAt(fog, 40, 250)).toBeLessThan(0.05);
    expect(alphaAt(fog, 40, 320)).toBeLessThan(0.3);
    expect(alphaAt(fog, 220, 250)).toBeGreaterThan(0.9);
    // Nobody looks as far as the last cells.
    expect(alphaAt(fog, 40, 232 + 380)).toBe(1);
    expect(alphaAt(fog, -380, 230)).toBe(1);
  });

  it('opens a round bay before a short stretch, not a strip', () => {
    const fog = outerFog(
      shore,
      paper((col) => col < 12 || col >= 20),
      grid,
    );
    // 64 m of the shore are known, from x 96 to 160.
    expect(alphaAt(fog, 128, 240)).toBeLessThan(0.1);
    expect(alphaAt(fog, 128, 232 + 80)).toBeGreaterThan(0.9);
    expect(alphaAt(fog, 200, 240)).toBeGreaterThan(0.9);
    // Beside a shore known to its end the water is seen round the cape too.
    const west = outerFog(
      shore,
      paper((col) => col >= 16),
      grid,
    );
    expect(alphaAt(west, -60, 250)).toBeLessThan(0.1);
    // … but no farther than it is known up to that end: 56 m round the corner open no sea far in the west.
    const corner = outerFog(
      shore,
      paper((col) => col >= 3),
      grid,
    );
    expect(alphaAt(corner, -140, 250)).toBeGreaterThan(0.9);
  });

  it('is all paper on a coast nobody knows', () => {
    const fog = outerFog(
      shore,
      paper(() => true),
      grid,
    );
    expect(alphaAt(fog, 128, 260)).toBeGreaterThan(0.9);
  });
});

it('is nothing for a zone no sea leaves', () => {
  const scene = coastScene(232);
  const dry = scene.ground.palette.map((type) => (type === 'water' ? 'sand' : type));
  expect(createSeaPainter({ ...scene, ground: { ...scene.ground, palette: dry } })).toBeNull();
});
