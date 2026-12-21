import { inflateSync } from 'node:zlib';
import {
  checkZoneAgainstMap,
  decodeNav,
  floodFill,
  cellIndexAt,
  importTiledMap,
  groundTypeAt,
  TiledMapSchema,
  type DecodedNav,
} from '@ronnage/content-build';
import {
  GROUND_TYPES,
  MAP_CELL_SIZE_M,
  type GroundType,
  type ZoneMap,
} from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { I18nKey } from '@ronnage/content-schema';
import {
  BRIDGE,
  CLEARING,
  FORD,
  FOREST,
  generateGreenhollow,
  HOUSES,
  KEEP_FREE_POINTS,
  KEEP_FREE_SEGMENTS,
  MAP_FILE,
  MOB_AREAS,
  PATHS,
  PLAYER_SPAWN,
  ROCKY_SLOPE,
  RUIN_TOWER,
  RUIN_TOWER_BLOCK_RADIUS_M,
  SIGNPOSTS,
  STALLS,
  TOWN,
  GATE_Z0,
  GATE_Z1,
  type Point,
  type Rect,
} from './index';

function compile(seed?: number): ZoneMap {
  const { files } = generateGreenhollow(seed);
  const tmj = files.find((file) => file.path === MAP_FILE);
  if (!tmj) throw new Error('no .tmj written');
  const result = importTiledMap(
    JSON.parse(new TextDecoder().decode(tmj.contents)),
    `maps/${MAP_FILE}`,
    'map.greenhollow',
  );
  if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 2));
  return result.map;
}

/** Ground type per 0.5 m tile, read back from the generated Tiled `ground` layer. */
function tileGround(seed?: number): (x: number, z: number) => GroundType | undefined {
  const layer = generateGreenhollow(seed).map.layers.find((l) => l.name === 'ground');
  if (layer?.type !== 'tilelayer') throw new Error('no ground layer');
  const raw = inflateSync(Buffer.from(layer.data as string, 'base64'));
  return (x, z) => {
    const index = Math.floor(z / 0.5) * 512 + Math.floor(x / 0.5);
    return GROUND_TYPES[raw.readUInt32LE(index * 4) - 1];
  };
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
  for (let r = 0; r < nav.rows; r++) {
    const z = (r + 0.5) * nav.cellSize;
    if (z < area.z0 || z >= area.z1) continue;
    for (let c = 0; c < nav.cols; c++) {
      const x = (c + 0.5) * nav.cellSize;
      if (x >= area.x0 && x < area.x1) cells.push(r * nav.cols + c);
    }
  }
  return cells;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.sqrt((a.x + t * dx - p.x) ** 2 + (a.z + t * dz - p.z) ** 2);
}

const GREENHOLLOW_ZONE = {
  size: { width: 256, depth: 256 },
  spawn_point: PLAYER_SPAWN,
  spawns: [{ center: { x: 190, z: 62 } }],
  npcs: [{ position: { x: 52, z: 128 } }],
};

describe('generateGreenhollow: files', () => {
  it('is byte-identical for the same seed and differs for another seed', () => {
    const first = generateGreenhollow(42);
    const second = generateGreenhollow(42);
    expect(first.files.map((file) => file.path)).toEqual([
      MAP_FILE,
      'terrain.png',
      'collision.png',
    ]);
    first.files.forEach((file, i) => {
      expect(Buffer.from(file.contents).equals(Buffer.from(second.files[i]?.contents ?? []))).toBe(
        true,
      );
    });
    const other = generateGreenhollow(43);
    expect(
      Buffer.from(other.files[0]?.contents ?? []).equals(
        Buffer.from(first.files[0]?.contents ?? []),
      ),
    ).toBe(false);
  });

  it('writes a valid Tiled document with zlib tile layers', () => {
    const { map, files } = generateGreenhollow();
    expect(TiledMapSchema.safeParse(map).success).toBe(true);
    const text = new TextDecoder().decode(files[0]?.contents);
    expect(text.endsWith('}\n')).toBe(true);
    expect(TiledMapSchema.safeParse(JSON.parse(text)).success).toBe(true);
    for (const layer of map.layers) {
      if (layer.type !== 'tilelayer') continue;
      expect(layer.encoding).toBe('base64');
      expect(layer.compression).toBe('zlib');
      const raw = inflateSync(Buffer.from(layer.data as string, 'base64'));
      expect(raw.length).toBe(512 * 512 * 4);
    }
  });

  it('writes decodable PNG tileset images', () => {
    const { files } = generateGreenhollow();
    for (const [path, width] of [
      ['terrain.png', 16 * 8],
      ['collision.png', 16],
    ] as const) {
      const png = Buffer.from(files.find((file) => file.path === path)?.contents ?? []);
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
  });
});

describe('generateGreenhollow: §4.4 layout', () => {
  let map: ZoneMap;
  let nav: DecodedNav;
  let groundAt: (x: number, z: number) => GroundType | undefined;
  beforeAll(() => {
    map = compile();
    nav = decodeNav(map);
    groundAt = tileGround();
  });

  it('imports cleanly as a 256 x 256 m map with 0.5 m cells', () => {
    expect(map.width_m).toBe(256);
    expect(map.depth_m).toBe(256);
    expect(map.nav).toMatchObject({ cols: 512, rows: 512, cell_size_m: MAP_CELL_SIZE_M });
    expect(map.spawns).toEqual([{ kind: 'player_spawn', name: 'market_square', x: 60, z: 140 }]);
    expect(map.areas.map((area) => [area.name, area.x, area.z, area.width, area.depth])).toEqual([
      ['honey_meadow', 64, 62, 38, 28],
      ['hollow_meadow', 165, 40, 50, 45],
      ['hollow_edge', 140, 15, 25, 45],
      ['rocky_slope', 170, 175, 65, 60],
    ]);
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

  it('blocks house H1 with no walkable cell within 2 m of its centre', () => {
    expect(walkable(nav, 36, 111)).toBe(false);
    expect(nearestWalkable(nav, 36, 111, 2)).toBeNull();
  });

  it('snaps (36.1, 115.8) to the cell centre (36.25, 116.25)', () => {
    expect(walkable(nav, 36.1, 115.8)).toBe(false);
    expect(nearestWalkable(nav, 36.1, 115.8, 2)).toEqual({ x: 36.25, z: 116.25 });
  });

  it('blocks every house footprint, stall, wall cell and the map border', () => {
    for (const area of [...HOUSES, ...STALLS]) {
      expect(cellsIn(nav, area).every((index) => nav.blocked[index] === 1)).toBe(true);
    }
    const wallCells = cellsIn(nav, { x0: TOWN.x0, z0: TOWN.z0, x1: TOWN.x0 + 1, z1: TOWN.z1 });
    expect(wallCells.every((index) => nav.blocked[index] === 1)).toBe(true);
    const gate = cellsIn(nav, { x0: TOWN.x1 - 1, z0: GATE_Z0, x1: TOWN.x1, z1: GATE_Z1 });
    expect(gate.every((index) => nav.blocked[index] === 0)).toBe(true);
    expect(walkable(nav, 95.5, GATE_Z0 - 0.25)).toBe(false);
    expect(walkable(nav, 95.5, GATE_Z1 + 0.25)).toBe(false);
    for (let i = 0; i < 512; i++) {
      for (const index of [i, i + 512, 511 * 512 + i, i * 512, i * 512 + 511]) {
        expect(nav.blocked[index]).toBe(1);
      }
    }
    expect(walkable(nav, 60, 132)).toBe(false); // well
  });

  it('blocks all water; the bridge and the ford are the only crossings of the stream', () => {
    let water = 0;
    for (let r = 0; r < 512; r++) {
      for (let c = 0; c < 512; c++) {
        const x = (c + 0.5) * 0.5;
        const z = (r + 0.5) * 0.5;
        if (groundAt(x, z) !== 'water') continue;
        water++;
        expect(nav.blocked[r * 512 + c]).toBe(1);
      }
    }
    expect(water).toBeGreaterThan(3500); // 4 m wide stream over 256 m
    const bridge = cellsIn(nav, BRIDGE);
    expect(bridge.every((index) => nav.blocked[index] === 0)).toBe(true);
    expect(groundTypeAt(map, 122.5, 136)).toBe('bridge');

    const ford = cellsIn(nav, FORD);
    expect(ford.every((index) => nav.blocked[index] === 0)).toBe(true);
    expect(groundTypeAt(map, 114, 95)).toBe('ford');
    expect(groundAt(114.25, 95.25)).toBe('ford');

    const east = cellIndexAt(nav, 150, 136);
    const spawn = cellIndexAt(nav, PLAYER_SPAWN.x, PLAYER_SPAWN.z);
    expect(floodFill(nav, spawn)[east]).toBe(1);
    const close = (cells: number[]): DecodedNav => {
      const copy: DecodedNav = { ...nav, blocked: nav.blocked.slice() };
      for (const index of cells) copy.blocked[index] = 1;
      return copy;
    };
    // Either crossing alone connects the banks; without both they are separated.
    expect(floodFill(close(bridge), spawn)[east]).toBe(1);
    expect(floodFill(close(ford), spawn)[east]).toBe(1);
    expect(floodFill(close([...bridge, ...ford]), spawn)[east]).toBe(0);
  });

  it('paints the ford across the whole stream (shallow, walkable, own ground type)', () => {
    let fordCells = 0;
    for (let r = 0; r < 512; r++) {
      for (let c = 0; c < 512; c++) {
        const x = (c + 0.5) * 0.5;
        const z = (r + 0.5) * 0.5;
        if (groundAt(x, z) !== 'ford') continue;
        fordCells++;
        expect(x >= FORD.x0 && x < FORD.x1 && z >= FORD.z0 && z < FORD.z1, `${x},${z}`).toBe(true);
        expect(nav.blocked[r * 512 + c]).toBe(0);
      }
    }
    expect(fordCells).toBe(12 * 12);
    // Deep water directly north and south of the ford stays blocked.
    expect(groundAt(114.25, FORD.z0 - 0.25)).toBe('water');
    expect(groundAt(114.25, FORD.z1 + 0.25)).toBe('water');
    expect(walkable(nav, 114.25, FORD.z0 - 0.25)).toBe(false);
    expect(segmentFree(nav, { x: 106, z: 95 }, { x: 120, z: 95 })).toBe(true);
  });

  it('places the signposts S1-S4 with one board per label, pointing at their targets', () => {
    const signs = map.props.filter((prop) => prop.model === 'signpost');
    expect(signs).toHaveLength(SIGNPOSTS.reduce((sum, post) => sum + post.boards.length, 0));
    let i = 0;
    for (const post of SIGNPOSTS) {
      for (const board of post.boards) {
        const sign = signs[i++];
        expect(sign).toMatchObject({ x: post.at.x, z: post.at.z, scale: 1 });
        expect(sign?.label_key).toBe(board.labelKey);
        expect(I18nKey.safeParse(sign?.label_key).success).toBe(true);
        expect(sign?.label_key?.startsWith('sign.')).toBe(true);
        // Heading convention: direction (sin rot, cos rot) points at the target.
        const rot = sign?.rot ?? NaN;
        const dx = board.toward.x - post.at.x;
        const dz = board.toward.z - post.at.z;
        const length = Math.hypot(dx, dz);
        expect(Math.sin(rot)).toBeCloseTo(dx / length, 2);
        expect(Math.cos(rot)).toBeCloseTo(dz / length, 2);
      }
      // Visual only: the pole stands on walkable ground and nothing blocks 1.5 m around it.
      expect(walkable(nav, post.at.x, post.at.z), post.name).toBe(true);
      const others = map.props.filter(
        (prop) =>
          prop.model !== 'signpost' &&
          prop.model !== 'bush' &&
          Math.hypot(prop.x - post.at.x, prop.z - post.at.z) < 1.5,
      );
      expect(others, post.name).toEqual([]);
    }
    expect(map.props.filter((prop) => prop.model !== 'signpost' && prop.label_key)).toEqual([]);
    expect(new Set(signs.map((sign) => sign.label_key))).toEqual(
      new Set([
        'sign.to_town',
        'sign.to_honey_meadow',
        'sign.to_hollow',
        'sign.to_hollow_ford',
        'sign.to_rocky_slope',
      ]),
    );
  });

  it('keeps the beginner meadow free of trees and rocks', () => {
    const area = MOB_AREAS.find((entry) => entry.name === 'honey_meadow')?.area;
    expect(area).toBeDefined();
    if (!area) return;
    const cells = cellsIn(nav, area);
    expect(cells.every((index) => nav.blocked[index] === 0)).toBe(true);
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

  it('keeps paths and 2 m around them free (except the stream banks beside the bridge)', () => {
    for (let r = 0; r < 512; r++) {
      for (let c = 0; c < 512; c++) {
        const p = { x: (c + 0.5) * 0.5, z: (r + 0.5) * 0.5 };
        let near = false;
        for (const path of PATHS) {
          for (let i = 0; i + 1 < path.length; i++) {
            if (distanceToSegment(p, path[i] as Point, path[i + 1] as Point) <= 3.5) near = true;
          }
        }
        if (!near || nav.blocked[r * 512 + c] === 0) continue;
        expect(groundAt(p.x, p.z), `blocked path cell at ${p.x},${p.z}`).toBe('water');
      }
    }
    expect(groundTypeAt(map, 105, 136)).toBe('dirt');
    expect(groundTypeAt(map, 160, 100)).toBe('dirt');
    // M4.2 north path: gate -> meadow corner -> ford -> forest edge.
    expect(groundTypeAt(map, 104, 112)).toBe('dirt');
    expect(groundTypeAt(map, 142, 86)).toBe('dirt');
  });

  it('keeps the mob areas mostly walkable and the clearing free of trees', () => {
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

  it('places the fixed props of the town, bridge and pasture', () => {
    const of = (model: string) => map.props.filter((prop) => prop.model === model);
    expect(of('house').map((h) => [h.x, h.z, h.width, h.depth])).toEqual(
      HOUSES.map((h) => [(h.x0 + h.x1) / 2, (h.z0 + h.z1) / 2, h.x1 - h.x0, h.z1 - h.z0]),
    );
    expect(of('gate')).toEqual([
      { model: 'gate', x: 95.5, z: 136, rot: -1.571, scale: 1, width: 8, depth: 1.2, height: 5 },
    ]);
    expect(of('bridge')).toMatchObject([{ x: 122.5, z: 136, width: 13, depth: 6, rot: 0 }]);
    expect(of('well')).toMatchObject([{ x: 60, z: 132 }]);
    const stalls = of('stall');
    expect(stalls.length).toBeGreaterThanOrEqual(2);
    expect(stalls.length).toBeLessThanOrEqual(4);
    for (const stall of stalls) {
      expect((stall.width ?? 0) * (stall.depth ?? 0)).toBeLessThanOrEqual(6);
      expect(Math.sqrt((stall.x - 60) ** 2 + (stall.z - 140) ** 2)).toBeGreaterThan(4);
    }
    expect(of('wall').length).toBeGreaterThan(8);
    const fences = of('fence');
    expect(fences.length).toBeGreaterThan(0);
    expect(fences.every((fence) => fence.x >= 4 && fence.x < 20)).toBe(true);
  });

  it('places one ruined tower on the rocky slope, blocked, away from the mini-boss and paths', () => {
    const towers = map.props.filter((prop) => prop.model === 'ruin_tower');
    expect(towers).toHaveLength(1);
    const tower = towers[0]!;
    expect(tower).toMatchObject({
      x: RUIN_TOWER.x,
      z: RUIN_TOWER.z,
      width: 6,
      depth: 6,
      height: 7,
    });
    expect(tower.x).toBeGreaterThanOrEqual(ROCKY_SLOPE.x0);
    expect(tower.x).toBeLessThan(ROCKY_SLOPE.x1);
    expect(tower.z).toBeGreaterThanOrEqual(ROCKY_SLOPE.z0);
    expect(tower.z).toBeLessThan(ROCKY_SLOPE.z1);
    // The mini-boss roams the rocky_slope mob area: keep clear of its centre and its edge.
    const area = MOB_AREAS.find((entry) => entry.name === 'rocky_slope')!.area;
    const centre = { x: (area.x0 + area.x1) / 2, z: (area.z0 + area.z1) / 2 };
    expect(Math.hypot(tower.x - centre.x, tower.z - centre.z)).toBeGreaterThan(30);
    expect(area.x0 - (tower.x + 3)).toBeGreaterThan(5);
    for (const path of PATHS) {
      for (let i = 0; i + 1 < path.length; i++) {
        expect(distanceToSegment(tower, path[i]!, path[i + 1]!)).toBeGreaterThan(10);
      }
    }
    expect(groundAt(tower.x, tower.z)).toBe('rock');
    // Footprint blocked, a ring around it walkable (nothing else scattered into it).
    expect(walkable(nav, tower.x, tower.z)).toBe(false);
    for (let angle = 0; angle < 360; angle += 45) {
      const dx = Math.cos((angle * Math.PI) / 180);
      const dz = Math.sin((angle * Math.PI) / 180);
      const inner = RUIN_TOWER_BLOCK_RADIUS_M - 0.4;
      expect(walkable(nav, tower.x + dx * inner, tower.z + dz * inner)).toBe(false);
      expect(walkable(nav, tower.x + dx * 3.4, tower.z + dz * 3.4)).toBe(true);
    }
    const others = map.props.filter(
      (prop) => prop !== tower && Math.hypot(prop.x - tower.x, prop.z - tower.z) < 4,
    );
    expect(others).toEqual([]);
  });

  it('holds the layout invariants for another seed too', () => {
    const other = compile(7);
    expect(checkZoneAgainstMap(GREENHOLLOW_ZONE, other)).toEqual([]);
    const otherNav = decodeNav(other);
    for (const [a, b] of KEEP_FREE_SEGMENTS) expect(segmentFree(otherNav, a, b)).toBe(true);
    for (const point of KEEP_FREE_POINTS) expect(walkable(otherNav, point.x, point.z)).toBe(true);
    expect(nearestWalkable(otherNav, 36.1, 115.8, 2)).toEqual({ x: 36.25, z: 116.25 });
    expect(segmentFree(otherNav, { x: 106, z: 95 }, { x: 120, z: 95 })).toBe(true);
    expect(other.props.filter((prop) => prop.model === 'signpost')).toEqual(
      map.props.filter((prop) => prop.model === 'signpost'),
    );
  });
});
