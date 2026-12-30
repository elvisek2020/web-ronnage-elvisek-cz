import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import {
  checkSlopes,
  checkZoneAgainstMap,
  decodeGrey16Png,
  decodeNav,
  floodFill,
  cellIndexAt,
  importTiledMap,
  groundTypeAt,
  TiledMapSchema,
  type DecodedNav,
  type TiledObject,
} from '@ronnage/content-build';
import {
  createFloorField,
  BIOMES,
  decodeHeightField,
  GROUND_TYPES,
  heightFieldAt,
  I18nKey,
  MAP_CELL_SIZE_M,
  MAX_WALKABLE_SLOPE,
  type GroundType,
  type ZoneMap,
} from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { CASTLE_WAYSTONE, SCATTER_SEED } from '@ronnage/shared';
import {
  BIOME_IMAGE,
  BRIDGE,
  CLEARING,
  DEFAULT_SEED,
  FORD,
  FOREST,
  GATE_Z0,
  GATE_Z1,
  generateGreenhollow,
  HEIGHT_IMAGE,
  HOUSES,
  KEEP_FREE_POINTS,
  KEEP_FREE_SEGMENTS,
  MAP_FILE,
  MOB_AREAS,
  PATHS,
  PLAYER_SPAWN,
  REGIONS,
  RESPAWN_POINTS,
  ROAD_GRADE,
  ROAD_HALF_WIDTH_M,
  ROADS,
  ROCKY_SLOPE,
  RUIN_TOWER,
  RUIN_TOWER_BLOCK_RADIUS_M,
  scatterFootprint,
  SETTLEMENTS,
  SIGNPOSTS,
  SOUTH_MOB_AREAS,
  SOUTH_RESPAWN_POINTS,
  SOUTH_SIGNPOSTS,
  SOUTH_WAYSTONES,
  STALLS,
  TOWN,
  VALLEY_BORDER_OPENINGS,
  VALLEY_ROAD_EXTENSIONS,
  VALLEY_SIGNPOSTS,
  WAYSTONES,
  WORLD_MOB_AREAS,
  WORLD_SIGNPOSTS,
  ZONE_DEPTH_M,
  ZONE_HEIGHT_ROWS,
  ZONE_ROWS,
  ZONE_WIDTH_M,
  type GeneratedMap,
  type Point,
  type Rect,
} from './index';
import { TIDE_SIGNPOSTS } from './tide-layout';
import { hashInts } from './random';
import { slopeAt, WALK_SLOPE } from './slope-rule';

const repoRoot = resolve(import.meta.dirname, '../../..');
const N = 2048; // nav columns, and the rows of the frozen north block (1024 m / 0.5 m)
const ROWS_ALL = ZONE_ROWS; // nav rows of the whole zone (P1: 2048 m)
const W = 512; // cells of the old valley window per axis

function compile(generated: GeneratedMap): ZoneMap {
  const tmj = generated.files.find((file) => file.path === MAP_FILE);
  if (!tmj) throw new Error('no .tmj written');
  const height = generated.files.find((file) => file.path === HEIGHT_IMAGE);
  if (!height) throw new Error('no height PNG written');
  const decoded = decodeGrey16Png(height.contents);
  const le = new Uint8Array(decoded.samples.length * 2);
  decoded.samples.forEach((value, i) => {
    le[2 * i] = value & 0xff;
    le[2 * i + 1] = value >>> 8;
  });
  const result = importTiledMap(
    JSON.parse(new TextDecoder().decode(tmj.contents)),
    `maps/${MAP_FILE}`,
    'map.greenhollow',
    {
      height: {
        spacing_m: 4,
        cols: decoded.width,
        rows: decoded.height,
        offset_m: 100,
        scale: 100,
        data: Buffer.from(le).toString('base64'),
      },
    },
  );
  if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 2));
  return result.map;
}

function layerGids(generated: GeneratedMap, name: string): Uint32Array {
  const layer = generated.map.layers.find((l) => l.name === name);
  if (layer?.type !== 'tilelayer') throw new Error(`no ${name} layer`);
  const raw = inflateSync(Buffer.from(layer.data as string, 'base64'));
  const out = new Uint32Array(raw.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = raw.readUInt32LE(i * 4);
  return out;
}

const walkable = (nav: DecodedNav, x: number, z: number) => {
  const index = cellIndexAt(nav, x, z);
  return index >= 0 && nav.blocked[index] === 0;
};

/** Reference of the sim's `nearestWalkable` (M2.md §5.1): cell centre, ties by smaller index. */
function nearestWalkable(nav: DecodedNav, x: number, z: number, radius: number): Point | null {
  if (walkable(nav, x, z)) return { x, z };
  let best: Point | null = null;
  let bestDistance = Infinity;
  const cell = nav.cellSize;
  for (let r = Math.floor((z - radius) / cell); r <= Math.floor((z + radius) / cell); r++) {
    for (let c = Math.floor((x - radius) / cell); c <= Math.floor((x + radius) / cell); c++) {
      if (c < 0 || r < 0 || c >= nav.cols || r >= nav.rows || nav.blocked[r * nav.cols + c])
        continue;
      const cx = (c + 0.5) * cell;
      const cz = (r + 0.5) * cell;
      const distance = Math.sqrt((cx - x) ** 2 + (cz - z) ** 2);
      if (distance <= radius && distance < bestDistance) {
        best = { x: cx, z: cz };
        bestDistance = distance;
      }
    }
  }
  return best;
}

/** Every cell a segment touches is walkable (dense sampling plus a tiny sideways offset for corners). */
function segmentFree(nav: DecodedNav, a: Point, b: Point): boolean {
  const length = Math.sqrt((b.x - a.x) ** 2 + (b.z - a.z) ** 2);
  const steps = Math.ceil(length / 0.01);
  const nx = (-(b.z - a.z) / length) * 1e-4;
  const nz = ((b.x - a.x) / length) * 1e-4;
  for (let i = 0; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps;
    const z = a.z + ((b.z - a.z) * i) / steps;
    if (!walkable(nav, x, z) || !walkable(nav, x + nx, z + nz) || !walkable(nav, x - nx, z - nz)) {
      return false;
    }
  }
  return true;
}

function cellsIn(nav: DecodedNav, area: Rect): number[] {
  const cells: number[] = [];
  const c0 = Math.max(0, Math.ceil(area.x0 / nav.cellSize - 0.5));
  const c1 = Math.min(nav.cols - 1, Math.ceil(area.x1 / nav.cellSize - 0.5) - 1);
  const r0 = Math.max(0, Math.ceil(area.z0 / nav.cellSize - 0.5));
  const r1 = Math.min(nav.rows - 1, Math.ceil(area.z1 / nav.cellSize - 0.5) - 1);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push(r * nav.cols + c);
  return cells;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.sqrt((a.x + t * dx - p.x) ** 2 + (a.z + t * dz - p.z) ** 2);
}

function distanceToPolyline(points: readonly Point[], p: Point): number {
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    best = Math.min(best, distanceToSegment(p, points[i] as Point, points[i + 1] as Point));
  }
  return best;
}

const GREENHOLLOW_ZONE = {
  size: { width: ZONE_WIDTH_M, depth: ZONE_DEPTH_M },
  spawn_point: PLAYER_SPAWN,
  spawns: [{ center: { x: 190, z: 62 } }],
  npcs: [{ x: 52, z: 128 }],
};

// One generation for the whole file (≈10 s): every test reads this result.
let generated: GeneratedMap;
let map: ZoneMap;
let nav: DecodedNav;
let groundAt: (x: number, z: number) => GroundType | undefined;
beforeAll(() => {
  generated = generateGreenhollow();
  map = compile(generated);
  nav = decodeNav(map);
  const gids = layerGids(generated, 'ground');
  groundAt = (x, z) =>
    GROUND_TYPES[(gids[Math.floor(z / 0.5) * N + Math.floor(x / 0.5)] as number) - 1];
});

describe('generateGreenhollow: files', () => {
  it('matches the committed content/maps byte for byte (deterministic, up to date)', () => {
    expect(generated.files.map((file) => file.path)).toEqual([
      MAP_FILE,
      'terrain.png',
      'collision.png',
      BIOME_IMAGE,
      HEIGHT_IMAGE,
    ]);
    for (const file of generated.files) {
      const committed = readFileSync(resolve(repoRoot, 'content/maps', file.path));
      expect(Buffer.from(file.contents).equals(committed), file.path).toBe(true);
    }
  });

  it('writes a valid Tiled document with zlib tile layers of 2048 x 3072 cells (M6.3)', () => {
    expect(TiledMapSchema.safeParse(generated.map).success).toBe(true);
    const text = new TextDecoder().decode(generated.files[0]?.contents);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.length).toBeLessThan(3_000_000); // M6.2 §3.2
    expect(generated.map.layers.map((layer) => layer.name)).toEqual([
      'ground',
      'collision',
      'biome',
      'spawns',
      'areas',
      'props',
      'floors', // H1
    ]);
    for (const layer of generated.map.layers) {
      if (layer.type !== 'tilelayer') continue;
      expect(layer.encoding).toBe('base64');
      expect(layer.compression).toBe('zlib');
      const raw = inflateSync(Buffer.from(layer.data as string, 'base64'));
      expect(raw.length).toBe(N * ROWS_ALL * 4);
    }
  });

  it('writes decodable PNG tileset images and the 16-bit height field', () => {
    for (const [path, width] of [
      ['terrain.png', 16 * GROUND_TYPES.length],
      ['collision.png', 16],
      [BIOME_IMAGE, 16 * BIOMES.length],
    ] as const) {
      const png = Buffer.from(generated.files.find((file) => file.path === path)?.contents ?? []);
      expect(png.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      expect(png.readUInt32BE(16)).toBe(width);
      expect(png.readUInt32BE(20)).toBe(16);
      const idatLength = png.readUInt32BE(33);
      expect(png.toString('ascii', 37, 41)).toBe('IDAT');
      const raw = inflateSync(png.subarray(41, 41 + idatLength));
      expect(raw.length).toBe(16 * (width * 4 + 1));
    }
    const height = generated.files.find((file) => file.path === HEIGHT_IMAGE)?.contents;
    expect(height?.length).toBeLessThan(200_000); // M6.2 §3.2
    const decoded = decodeGrey16Png(height ?? new Uint8Array());
    expect([decoded.width, decoded.height]).toEqual([257, ZONE_HEIGHT_ROWS]);
    expect(Array.from(decoded.samples)).toEqual(Array.from(generated.south.field.samples));
  });

  it('keeps SCATTER_SEED of @ronnage/shared equal to hashInts(DEFAULT_SEED, 7)', () => {
    expect(SCATTER_SEED).toBe(hashInts(DEFAULT_SEED, 7));
  });
});

describe('M6.2 §3.1: the old valley window', () => {
  interface Fixture {
    cols: number;
    rows: number;
    groundTypes: string[];
    ground: string;
    blocked: string;
    props: Omit<TiledObject, 'id'>[];
  }
  let fixture: Fixture;
  let oldGround: Uint8Array;
  let oldBlocked: Uint8Array;
  beforeAll(() => {
    fixture = JSON.parse(
      readFileSync(resolve(import.meta.dirname, 'fixtures/valley-window.json'), 'utf8'),
    ) as Fixture;
    oldGround = inflateSync(Buffer.from(fixture.ground, 'base64'));
    oldBlocked = inflateSync(Buffer.from(fixture.blocked, 'base64'));
  });

  const nearExtension = (x: number, z: number, margin: number) =>
    VALLEY_ROAD_EXTENSIONS.some((points) => distanceToPolyline(points, { x, z }) <= margin);
  const inOpening = (x: number, z: number) =>
    VALLEY_BORDER_OPENINGS.some((r) => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1);
  const lipovec = WAYSTONES.find((stone) => stone.id === 'lipovec') as Point;

  it('keeps ground and collision except the allowed exceptions', () => {
    expect(fixture.groundTypes).toEqual(GROUND_TYPES.slice(0, fixture.groundTypes.length));
    const ground = layerGids(generated, 'ground');
    const collision = layerGids(generated, 'collision');
    const bad: string[] = [];
    let changedGround = 0;
    for (let r = 0; r < W; r++) {
      for (let c = 0; c < W; c++) {
        const x = (c + 0.5) * 0.5;
        const z = (r + 0.5) * 0.5;
        const g = (ground[r * N + c] as number) - 1;
        const b = collision[r * N + c] ? 1 : 0;
        const og = oldGround[r * W + c] as number;
        const ob = oldBlocked[r * W + c] as number;
        // M6.4: the railings of the bridge.
        const railing =
          x > 116 && x < 129 && (Math.abs(z - 133.25) < 0.1 || Math.abs(z - 138.75) < 0.1);
        // ADR 0065: the four cells of the totem of the hall of fame.
        const totem = Math.abs(x - 74) < 0.5 && Math.abs(z - 143) < 0.5;
        if (b > ob && !railing && !totem && Math.hypot(x - lipovec.x, z - lipovec.z) > 0.6) {
          bad.push(`newly blocked (${x}, ${z})`);
        }
        if (b < ob && !inOpening(x, z) && !nearExtension(x, z, ROAD_HALF_WIDTH_M + 4.5)) {
          bad.push(`unblocked away from the roads (${x}, ${z})`);
        }
        if (g !== og) {
          changedGround++;
          const roadDirt = GROUND_TYPES[g] === 'dirt' && nearExtension(x, z, ROAD_HALF_WIDTH_M);
          if (!roadDirt && !inOpening(x, z)) bad.push(`ground changed at (${x}, ${z})`);
        }
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(changedGround).toBeGreaterThan(1000);
  });

  it('keeps the old props in order; only scatter next to the new roads is removed', () => {
    // Read the written document (sorted keys, like the fixture).
    const written = JSON.parse(new TextDecoder().decode(generated.files[0]?.contents)) as {
      layers: { name: string; type: string; objects?: TiledObject[] }[];
    };
    const props = written.layers.find((layer) => layer.name === 'props');
    if (props?.type !== 'objectgroup' || !props.objects) throw new Error('no props layer');
    const objects = props.objects.map(({ id: _id, ...rest }) => rest);
    let j = 0;
    let removed = 0;
    for (const old of fixture.props) {
      if (JSON.stringify(objects[j]) === JSON.stringify(old)) {
        j++;
        continue;
      }
      // Removed: scatter only, within the clearance of a road extension.
      expect(['tree_pine', 'tree_oak', 'rock_large', 'rock_small', 'bush']).toContain(old.type);
      const model = String(old.type);
      const x = (old.x as number) / 32;
      const z = (old.y as number) / 32;
      expect(nearExtension(x, z, ROAD_HALF_WIDTH_M + 4.5), `${model} at (${x}, ${z})`).toBe(true);
      removed++;
    }
    expect(removed).toBe(generated.removedValleyProps);
    expect(removed).toBeGreaterThan(0);
    // Then the Lipovec waystone and the new valley boards (exception 3).
    expect(objects[j]).toMatchObject({ type: 'waystone', x: 70 * 32, y: 128 * 32 });
    const boards = VALLEY_SIGNPOSTS.reduce((sum, post) => sum + post.boards.length, 0);
    for (let k = 1; k <= boards; k++) expect(objects[j + k]?.type).toBe('signpost');
    // Everything after them lies outside the window (or is a backdrop waterfall, or the totem of Lipovec).
    for (const object of objects.slice(j + boards + 1)) {
      const x = object.x / 32 + object.width / 64;
      const z = object.y / 32 + object.height / 64;
      expect(
        x >= 256 || z >= 256 || /^(?:waterfall|fame_totem)$/.test(object.type ?? ''),
        `${object.type} ${x},${z}`,
      ).toBe(true);
    }
  });

  it('keeps the valley perfectly flat (height 0) and its biome `valley`', () => {
    for (let j = 0; j <= 64; j++) {
      for (let i = 0; i <= 64; i++) expect(generated.heights.grid.get(i, j)).toBe(0);
    }
    expect(map.biome?.palette[0]).toBe('valley');
    const field = decodeHeightField(map.height!);
    expect(heightFieldAt(field, 128, 128)).toBe(0);
  });
});

describe('generateGreenhollow: M4 layout inside the window', () => {
  it('imports cleanly as a 1024 x 2048 m map with 0.5 m cells, a height field and biomes', () => {
    expect(map.width_m).toBe(1024);
    expect(map.depth_m).toBe(ZONE_DEPTH_M);
    expect(map.nav).toMatchObject({ cols: N, rows: ROWS_ALL, cell_size_m: MAP_CELL_SIZE_M });
    expect(map.height).toMatchObject({ cols: 257, rows: ZONE_HEIGHT_ROWS, spacing_m: 4 });
    expect(map.biome).toMatchObject({ cols: 128, rows: ZONE_DEPTH_M / 8, cell_size_m: 8 });
    expect(map.spawns).toEqual([{ kind: 'player_spawn', name: 'market_square', x: 60, z: 140 }]);
    expect(
      map.areas.slice(0, 4).map((area) => [area.name, area.x, area.z, area.width, area.depth]),
    ).toEqual([
      ['honey_meadow', 64, 62, 38, 28],
      ['hollow_meadow', 165, 40, 50, 45],
      ['hollow_edge', 140, 15, 25, 45],
      ['rocky_slope', 170, 175, 65, 60],
    ]);
    expect(map.areas.map((area) => area.name).slice(4)).toEqual(
      [...WORLD_MOB_AREAS, ...SOUTH_MOB_AREAS].map((entry) => entry.name),
    );
  });

  it('passes the zone cross-checks (spawn, NPC, mob spawn, reachable mob areas)', () => {
    expect(checkZoneAgainstMap(GREENHOLLOW_ZONE, map)).toEqual([]);
  });

  it('keeps the E2E points and segments walkable', () => {
    for (const point of KEEP_FREE_POINTS)
      expect(walkable(nav, point.x, point.z), `${point.x},${point.z}`).toBe(true);
    for (const [a, b] of KEEP_FREE_SEGMENTS)
      expect(segmentFree(nav, a, b), `${a.x},${a.z}->${b.x},${b.z}`).toBe(true);
    expect(segmentFree(nav, { x: 104, z: 136 }, { x: 64, z: 140 })).toBe(true);
    expect(segmentFree(nav, { x: 64, z: 140 }, { x: 36.25, z: 116.25 })).toBe(true);
  });

  it('blocks house H1 and snaps (36.1, 115.8) to the cell centre (36.25, 116.25)', () => {
    expect(walkable(nav, 36, 111)).toBe(false);
    expect(nearestWalkable(nav, 36, 111, 2)).toBeNull();
    expect(walkable(nav, 36.1, 115.8)).toBe(false);
    expect(nearestWalkable(nav, 36.1, 115.8, 2)).toEqual({ x: 36.25, z: 116.25 });
  });

  it('blocks every house, stall, wall cell, and the world edge; the valley is open to the east and the south', () => {
    for (const area of [...HOUSES, ...STALLS]) {
      expect(cellsIn(nav, area).every((index) => nav.blocked[index] === 1)).toBe(true);
    }
    const wallCells = cellsIn(nav, { x0: TOWN.x0, z0: TOWN.z0, x1: TOWN.x0 + 1, z1: TOWN.z1 });
    expect(wallCells.every((index) => nav.blocked[index] === 1)).toBe(true);
    const gate = cellsIn(nav, { x0: TOWN.x1 - 1, z0: GATE_Z0, x1: TOWN.x1, z1: GATE_Z1 });
    expect(gate.every((index) => nav.blocked[index] === 0)).toBe(true);
    expect(walkable(nav, 95.5, GATE_Z0 - 0.25)).toBe(false);
    expect(walkable(nav, 95.5, GATE_Z1 + 0.25)).toBe(false);
    // North and west edges of the window are the world edge; east and south the land goes on (./rim-hills).
    for (let i = 0; i < W; i++) {
      for (const index of [i, i + N, i * N, i * N + 1]) expect(nav.blocked[index]).toBe(1);
    }
    for (let i = 2; i < W; i++) {
      const at = (i + 0.5) * 0.5;
      expect(nav.blocked[i * N + W - 1], `east ring z ${at}`).toBe(0);
      const water = groundAt(at, 255.75) === 'water';
      expect(nav.blocked[(W - 1) * N + i], `south ring x ${at}`).toBe(water ? 1 : 0);
    }
    for (let i = 0; i < N; i++) {
      for (const index of [i, (ROWS_ALL - 1) * N + i]) expect(nav.blocked[index]).toBe(1);
    }
    for (let i = 0; i < ROWS_ALL; i++) {
      for (const index of [i * N, i * N + N - 1]) expect(nav.blocked[index]).toBe(1);
    }
    expect(walkable(nav, 60, 132)).toBe(false); // well
  });

  it('blocks all water; inside the window the bridge and the ford are the only crossings', () => {
    let water = 0;
    for (let r = 0; r < ROWS_ALL; r++) {
      for (let c = 0; c < N; c++) {
        if (groundAt((c + 0.5) * 0.5, (r + 0.5) * 0.5) !== 'water') continue;
        water++;
        expect(nav.blocked[r * N + c]).toBe(1);
      }
    }
    expect(water).toBeGreaterThan(100_000); // stream, three rivers, the lake, pools
    const bridge = cellsIn(nav, BRIDGE);
    // Between its railings (M6.4): the outermost row of cells on both sides is closed.
    const inside = cellsIn(nav, { ...BRIDGE, z0: BRIDGE.z0 + 0.5, z1: BRIDGE.z1 - 0.5 });
    expect(inside.every((index) => nav.blocked[index] === 0)).toBe(true);
    expect(bridge.filter((index) => nav.blocked[index] === 0)).toHaveLength(inside.length);
    expect(groundTypeAt(map, 122.5, 136)).toBe('bridge');
    const ford = cellsIn(nav, FORD);
    expect(ford.every((index) => nav.blocked[index] === 0)).toBe(true);
    expect(groundTypeAt(map, 114, 95)).toBe('ford');
    // Only the window: the world outside connects both banks through the passes.
    const windowOnly = (cells: number[]): DecodedNav => {
      const copy: DecodedNav = { ...nav, blocked: nav.blocked.slice() };
      for (let r = 0; r < ROWS_ALL; r++) {
        for (let c = 0; c < N; c++) if (r >= W || c >= W) copy.blocked[r * N + c] = 1;
      }
      for (const index of cells) copy.blocked[index] = 1;
      return copy;
    };
    const east = cellIndexAt(nav, 150, 136);
    const spawn = cellIndexAt(nav, PLAYER_SPAWN.x, PLAYER_SPAWN.z);
    expect(floodFill(windowOnly([]), spawn)[east]).toBe(1);
    expect(floodFill(windowOnly(bridge), spawn)[east]).toBe(1);
    expect(floodFill(windowOnly(ford), spawn)[east]).toBe(1);
    expect(floodFill(windowOnly([...bridge, ...ford]), spawn)[east]).toBe(0);
  });

  it('paints the old ford across the whole stream', () => {
    let fordCells = 0;
    for (let r = 0; r < W; r++) {
      for (let c = 0; c < W; c++) {
        const x = (c + 0.5) * 0.5;
        const z = (r + 0.5) * 0.5;
        if (groundAt(x, z) !== 'ford') continue;
        fordCells++;
        expect(x >= FORD.x0 && x < FORD.x1 && z >= FORD.z0 && z < FORD.z1, `${x},${z}`).toBe(true);
      }
    }
    expect(fordCells).toBe(12 * 12);
    expect(segmentFree(nav, { x: 106, z: 95 }, { x: 120, z: 95 })).toBe(true);
  });

  it('places the signposts S1-S4 first, one board per label, pointing at their targets', () => {
    const signs = map.props.filter((prop) => prop.model === 'signpost');
    let i = 0;
    for (const post of [
      ...SIGNPOSTS,
      ...VALLEY_SIGNPOSTS,
      ...WORLD_SIGNPOSTS,
      ...SOUTH_SIGNPOSTS,
      ...TIDE_SIGNPOSTS, // P1
    ]) {
      for (const board of post.boards) {
        const sign = signs[i++];
        expect(sign).toMatchObject({ x: post.at.x, z: post.at.z, scale: 1 });
        expect(sign?.label_key).toBe(board.labelKey);
        expect(I18nKey.safeParse(sign?.label_key).success).toBe(true);
        const rot = sign?.rot ?? NaN;
        const dx = board.toward.x - post.at.x;
        const dz = board.toward.z - post.at.z;
        const length = Math.hypot(dx, dz);
        expect(Math.sin(rot)).toBeCloseTo(dx / length, 2);
        expect(Math.cos(rot)).toBeCloseTo(dz / length, 2);
      }
      expect(walkable(nav, post.at.x, post.at.z), post.name).toBe(true);
    }
    expect(i).toBe(signs.length);
    expect(map.props.filter((prop) => prop.model !== 'signpost' && prop.label_key)).toEqual([]);
  });

  it('keeps the beginner meadow free of trees and rocks', () => {
    const area = MOB_AREAS.find((entry) => entry.name === 'honey_meadow')?.area as Rect;
    expect(cellsIn(nav, area).every((index) => nav.blocked[index] === 0)).toBe(true);
    const obstacles = map.props.filter(
      (prop) =>
        prop.model !== 'bush' &&
        prop.x >= area.x0 - 1 &&
        prop.x < area.x1 + 1 &&
        prop.z >= area.z0 - 1 &&
        prop.z < area.z1 + 1,
    );
    expect(obstacles).toEqual([]);
  });

  it('keeps the old paths and 2 m around them free (except the stream banks and the railings of the bridge)', () => {
    for (let r = 0; r < W; r++) {
      for (let c = 0; c < W; c++) {
        const p = { x: (c + 0.5) * 0.5, z: (r + 0.5) * 0.5 };
        if (PATHS.every((path) => distanceToPolyline(path, p) > 3.5)) continue;
        if (nav.blocked[r * N + c] === 0) continue;
        if (groundAt(p.x, p.z) === 'bridge' && Math.abs(p.z - 136) > 2.5) continue; // M6.4
        expect(groundAt(p.x, p.z), `blocked path cell at ${p.x},${p.z}`).toBe('water');
      }
    }
    expect(groundTypeAt(map, 105, 136)).toBe('dirt');
    expect(groundTypeAt(map, 104, 112)).toBe('dirt');
  });

  it('keeps the old mob areas mostly walkable and the clearing free of trees', () => {
    for (const { name, area } of MOB_AREAS) {
      const cells = cellsIn(nav, area);
      const open = cells.filter((index) => nav.blocked[index] === 0).length / cells.length;
      expect(open, name).toBeGreaterThan(0.9);
    }
    const trees = map.props.filter(
      (prop) => prop.model === 'tree_pine' || prop.model === 'tree_oak',
    );
    const inside = (area: Rect, prop: { x: number; z: number }, margin = 0) =>
      prop.x >= area.x0 - margin &&
      prop.x < area.x1 + margin &&
      prop.z >= area.z0 - margin &&
      prop.z < area.z1 + margin;
    expect(trees.filter((tree) => inside(CLEARING, tree, 1))).toEqual([]);
    expect(trees.filter((tree) => inside(FOREST, tree)).length).toBeGreaterThan(150);
  });

  it('keeps the ruined tower on the rocky slope', () => {
    const towers = map.props.filter((prop) => prop.model === 'ruin_tower');
    expect(towers).toHaveLength(1);
    const tower = towers[0]!;
    expect(tower).toMatchObject({ x: RUIN_TOWER.x, z: RUIN_TOWER.z, width: 6, depth: 6 });
    expect(tower.x).toBeGreaterThanOrEqual(ROCKY_SLOPE.x0);
    expect(walkable(nav, tower.x, tower.z)).toBe(false);
    for (let angle = 0; angle < 360; angle += 45) {
      const dx = Math.cos((angle * Math.PI) / 180);
      const dz = Math.sin((angle * Math.PI) / 180);
      const inner = RUIN_TOWER_BLOCK_RADIUS_M - 0.4;
      expect(walkable(nav, tower.x + dx * inner, tower.z + dz * inner)).toBe(false);
      expect(walkable(nav, tower.x + dx * 3.4, tower.z + dz * 3.4)).toBe(true);
    }
  });
});

describe('M6.2 world rules (docs/milestones/M6.2.md §3)', () => {
  it('has no walkable cell inside a quad steeper than MAX_WALKABLE_SLOPE', () => {
    const problems: string[] = [];
    checkSlopes(map, nav, (message) => problems.push(message));
    expect(problems).toEqual([]);
    expect(MAX_WALKABLE_SLOPE).toBe(0.5);
    // M4.17: one rule for the whole zone, cell by cell: open ground is flatter than WALK_SLOPE (and its fray).
    const field = decodeHeightField(map.height!);
    const at = (x: number, z: number) => heightFieldAt(field, x, z);
    const floors = createFloorField(map.floors);
    const steep: string[] = [];
    for (let r = 2; r < 2 * 1000; r++) {
      for (let c = 2; c < nav.cols - 2; c++) {
        if (nav.blocked[r * nav.cols + c] !== 0) continue;
        const [x, z] = [(c + 0.5) / 2, (r + 0.5) / 2];
        if (floors.at(x, z) !== null) continue; // H1: on the bridge one does not walk on the moat
        // Measured over 2 m inside one quad: a cell at the foot of a wall is flat itself.
        if (Math.abs((x % 4) - 2) > 1 || Math.abs((z % 4) - 2) > 1) continue;
        const slope = slopeAt({ at }, x, z);
        if (slope > WALK_SLOPE + 0.08)
          steep.push(`${x},${z} ${groundAt(x, z)} ${slope.toFixed(2)}`);
      }
    }
    expect(
      steep.length,
      steep
        .filter((_, k) => k % 40 === 0)
        .slice(0, 20)
        .join(' | '),
    ).toBe(0);
  });

  it('keeps every road walkable, connected to the spawn and not steeper than 0.10 (0.12 at a crossing)', () => {
    const reached = floodFill(nav, cellIndexAt(nav, PLAYER_SPAWN.x, PLAYER_SPAWN.z));
    const field = decodeHeightField(map.height!);
    expect(ROAD_GRADE).toBeLessThanOrEqual(0.1);
    /** Banks lie at the level of their water: the last metres to a bridge or a ford are a little steeper. */
    const nearWater = (x: number, z: number) => {
      for (let dz = -40; dz <= 40; dz += 4) {
        for (let dx = -40; dx <= 40; dx += 4) if (groundAt(x + dx, z + dz) === 'water') return true;
      }
      return false;
    };
    for (const road of ROADS) {
      let previous: { s: number; h: number } | null = null;
      let s = 0;
      for (let k = 0; k + 1 < road.points.length; k++) {
        const a = road.points[k] as Point;
        const b = road.points[k + 1] as Point;
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        for (let t = 0; t < length; t += 2) {
          const x = a.x + ((b.x - a.x) * t) / length;
          const z = a.z + ((b.z - a.z) * t) / length;
          expect(reached[cellIndexAt(nav, x, z)], `${road.id} (${x}, ${z})`).toBe(1);
          const h = heightFieldAt(field, x, z);
          if (previous && s + t - previous.s > 0) {
            const grade = Math.abs(h - previous.h) / (s + t - previous.s);
            expect(
              grade,
              `${road.id} grade at (${x.toFixed(1)}, ${z.toFixed(1)})`,
            ).toBeLessThanOrEqual((grade > 0.1 && nearWater(x, z) ? 0.12 : 0.1) + 1e-9);
          }
          previous = { s: s + t, h };
        }
        s += length;
      }
    }
  });

  it('blocks every trunk and rock of the shared scatter, never inside the valley', () => {
    const { scatter } = generated.world;
    expect(scatter.length).toBeGreaterThan(2500); // M4.17: woods one can fight in (9 003 before)
    for (const tree of scatter) {
      expect(tree.x >= 256 || tree.z >= 256, `${tree.kind} ${tree.x},${tree.z}`).toBe(true);
      // M6.3: the harbour road removes scatter; the frozen north keeps every trunk.
      for (const index of scatterFootprint(generated.north, tree)) {
        expect(generated.north.blocked[index], `${tree.kind} at (${tree.x}, ${tree.z})`).toBe(1);
      }
    }
  });

  it('places one waystone prop per stone with a walkable 4 m circle; respawn points are open', () => {
    const reached = floodFill(nav, cellIndexAt(nav, PLAYER_SPAWN.x, PLAYER_SPAWN.z));
    const stones = [...WAYSTONES, ...SOUTH_WAYSTONES, CASTLE_WAYSTONE];
    for (const stone of stones) {
      const props = map.props.filter(
        (prop) => prop.model === 'waystone' && Math.hypot(prop.x - stone.x, prop.z - stone.z) <= 1,
      );
      expect(props, stone.id).toHaveLength(1);
      for (const index of cellsIn(nav, {
        x0: stone.x - 4,
        z0: stone.z - 4,
        x1: stone.x + 4,
        z1: stone.z + 4,
      })) {
        const x = ((index % N) + 0.5) * 0.5;
        const z = (Math.floor(index / N) + 0.5) * 0.5;
        const d = Math.hypot(x - stone.x, z - stone.z);
        if (d <= 1 || d > 4) continue;
        expect(reached[index], `${stone.id} (${x}, ${z})`).toBe(1);
      }
    }
    expect(map.props.filter((prop) => prop.model === 'waystone')).toHaveLength(stones.length);
    for (const point of [...RESPAWN_POINTS, ...SOUTH_RESPAWN_POINTS]) {
      expect(reached[cellIndexAt(nav, point.point.x, point.point.z)], point.id).toBe(1);
    }
  });

  it('keeps mob areas inside their region and away from roads, settlements and waystones', () => {
    const rectGap = (a: Rect, b: Rect) =>
      Math.hypot(Math.max(b.x0 - a.x1, 0, a.x0 - b.x1), Math.max(b.z0 - a.z1, 0, a.z0 - b.z1));
    const bossRegion: Record<string, string> = {
      highland_boss: 'highland',
      barrow_boss: 'barrow_vale',
      ash_boss: 'ash_waste',
      ash_watch: 'ash_waste',
    };
    for (const { name, area } of WORLD_MOB_AREAS) {
      const region = REGIONS.find(
        (entry) => entry.id === (bossRegion[name] ?? name.replace(/_\d+$/, '')),
      );
      expect(region, name).toBeDefined();
      const r = region!.rect;
      expect(area.x0 >= r.x0 && area.z0 >= r.z0 && area.x1 <= r.x1 && area.z1 <= r.z1, name).toBe(
        true,
      );
      for (const town of SETTLEMENTS) {
        expect(rectGap(area, town.rect), `${name} – ${town.id}`).toBeGreaterThanOrEqual(40);
      }
      for (const stone of WAYSTONES) {
        const p = { x0: stone.x, z0: stone.z, x1: stone.x, z1: stone.z };
        expect(rectGap(area, p), `${name} – ${stone.id}`).toBeGreaterThanOrEqual(25);
      }
      for (const road of ROADS) {
        for (let k = 0; k + 1 < road.points.length; k++) {
          const a = road.points[k] as Point;
          const b = road.points[k + 1] as Point;
          const length = Math.hypot(b.x - a.x, b.z - a.z);
          for (let t = 0; t <= length; t += 1) {
            const p = { x: a.x + ((b.x - a.x) * t) / length, z: a.z + ((b.z - a.z) * t) / length };
            const box = { x0: p.x, z0: p.z, x1: p.x, z1: p.z };
            expect(rectGap(area, box), `${name} – ${road.id}`).toBeGreaterThanOrEqual(20);
          }
        }
      }
    }
  });

  it('keeps snow blocked, boardwalks and fords walkable, and cracks of ember open (M4.17)', () => {
    let ember = 0;
    let openEmber = 0;
    let snow = 0;
    let crossings = 0;
    for (let r = 0; r < ROWS_ALL; r += 1) {
      for (let c = 0; c < N; c += 1) {
        const g = groundAt((c + 0.5) * 0.5, (r + 0.5) * 0.5);
        const blocked = nav.blocked[r * N + c];
        if (g === 'ember') {
          ember++;
          if (blocked === 0) openEmber++;
        } else if (g === 'snow') {
          snow++;
          expect(blocked).toBe(1);
        } else if (g === 'boardwalk' || g === 'ford') {
          crossings++;
          expect(blocked).toBe(0);
        }
      }
    }
    expect(ember).toBeGreaterThan(1000);
    expect(openEmber / ember).toBeGreaterThan(0.9); // the rest runs under a wall or a trunk
    expect(snow).toBeGreaterThan(0);
    expect(crossings).toBeGreaterThan(0);
  });

  it('assigns every 8 m block one biome and keeps the region rects', () => {
    const canvas = generated.canvas;
    for (let bz = 0; bz < 128; bz += 3) {
      for (let bx = 0; bx < 128; bx += 3) {
        const first = canvas.biome[bz * 16 * N + bx * 16];
        for (const [dz, dx] of [
          [0, 15],
          [15, 0],
          [15, 15],
          [7, 9],
        ] as const) {
          expect(canvas.biome[(bz * 16 + dz) * N + bx * 16 + dx]).toBe(first);
        }
      }
    }
    const biomeName = (x: number, z: number) =>
      BIOMES[canvas.biome[Math.floor(z * 2) * N + Math.floor(x * 2)] as number];
    expect(biomeName(100, 100)).toBe('valley');
    expect(biomeName(400, 60)).toBe('glades');
    expect(biomeName(520, 460)).toBe('lake');
    expect(biomeName(900, 900)).toBe('ash_waste');
  });

  it('only waterfalls stand outside the zone', () => {
    const outside = map.props.filter(
      (prop) => prop.x < 0 || prop.z < 0 || prop.x > ZONE_WIDTH_M || prop.z > ZONE_DEPTH_M,
    );
    expect(outside.length).toBeGreaterThan(0);
    expect(outside.every((prop) => prop.model === 'waterfall')).toBe(true);
  });
});
