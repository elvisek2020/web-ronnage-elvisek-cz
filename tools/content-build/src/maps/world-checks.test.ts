import { deflateSync } from 'node:zlib';
import {
  AtmosphereSchema,
  BIOMES,
  decodeHeightField,
  GROUND_TYPES,
  heightFieldAt,
  ZoneSchema,
  type Mob,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { YamlFile } from '../yaml-file';
import { importTiledMap } from './import';
import {
  checkAtmosphere,
  checkWorldRules,
  decodeGrey16Png,
  MAX_ZONE_MOBS,
  readHeightPng,
} from './world-checks';

// --- helpers --------------------------------------------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (crcTable[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 0);
  return Buffer.concat([head, data, crc]);
}
/** 16-bit grey PNG; `filter` 0 (none) or 1 (sub) per row. */
function grey16Png(width: number, height: number, samples: number[], filter: 0 | 1 = 0): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 16;
  ihdr[9] = 0;
  const stride = width * 2;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = filter;
    const row = Buffer.alloc(stride);
    for (let x = 0; x < width; x++) row.writeUInt16BE(samples[y * width + x] as number, 2 * x);
    for (let i = 0; i < stride; i++) {
      const value = row[i] as number;
      const left = filter === 1 && i >= 2 ? (row[i - 2] as number) : 0;
      raw[y * (stride + 1) + 1 + i] = (value - left) & 0xff;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const G = Object.fromEntries(GROUND_TYPES.map((type, i) => [type, i + 1])) as Record<
  (typeof GROUND_TYPES)[number],
  number
>;
const COLLISION = GROUND_TYPES.length + 1;
const BIOME_GID = COLLISION + 1;
const SIZE = 32; // 32 x 32 tiles = 16 x 16 m

function u32(gids: readonly number[]): string {
  const bytes = Buffer.alloc(gids.length * 4);
  gids.forEach((gid, i) => bytes.writeUInt32LE(gid, i * 4));
  return deflateSync(bytes).toString('base64');
}

interface WorldMapOptions {
  ground?: (col: number, row: number) => number;
  blocked?: (col: number, row: number) => boolean;
  props?: object[];
  areas?: object[];
  floors?: object[];
}

/** A 16 x 16 m grass map with a biome layer (west half glades, east half lake). */
function worldMap(options: WorldMapOptions = {}): Record<string, unknown> {
  const cells = Array.from({ length: SIZE * SIZE }, (_, i) => [i % SIZE, Math.floor(i / SIZE)]);
  const ground = cells.map(([c, r]) => options.ground?.(c!, r!) ?? G.grass);
  const blocked = cells.map(([c, r]) => ((options.blocked?.(c!, r!) ?? false) ? COLLISION : 0));
  const biome = cells.map(([c]) => BIOME_GID + BIOMES.indexOf(c! < 16 ? 'glades' : 'lake'));
  const tile = (name: string, data: string) => ({
    type: 'tilelayer',
    name,
    width: SIZE,
    height: SIZE,
    encoding: 'base64',
    compression: 'zlib',
    data,
  });
  return {
    type: 'map',
    orientation: 'orthogonal',
    infinite: false,
    width: SIZE,
    height: SIZE,
    tilewidth: 16,
    tileheight: 16,
    properties: [{ name: 'cell_size_m', type: 'float', value: 0.5 }],
    tilesets: [
      {
        firstgid: 1,
        name: 'terrain',
        tilecount: GROUND_TYPES.length,
        tiles: GROUND_TYPES.map((type, id) => ({
          id,
          properties: [{ name: 'ground', type: 'string', value: type }],
        })),
      },
      { firstgid: COLLISION, name: 'collision', tilecount: 1 },
      {
        firstgid: BIOME_GID,
        name: 'biome',
        tilecount: BIOMES.length,
        tiles: BIOMES.map((value, id) => ({
          id,
          properties: [{ name: 'biome', type: 'string', value }],
        })),
      },
    ],
    layers: [
      tile('ground', u32(ground)),
      tile('collision', u32(blocked)),
      tile('biome', u32(biome)),
      {
        type: 'objectgroup',
        name: 'spawns',
        objects: [{ id: 1, name: 'start', type: 'player_spawn', x: 64, y: 64, point: true }],
      },
      { type: 'objectgroup', name: 'areas', objects: options.areas ?? [] },
      {
        type: 'objectgroup',
        name: 'props',
        objects: options.props ?? [
          { id: 9, name: '', type: 'waystone', x: 384, y: 256, point: true },
        ],
      },
      ...(options.floors ? [{ type: 'objectgroup', name: 'floors', objects: options.floors }] : []),
    ],
  };
}

/** Height field 5 x 5 samples (every 4 m) over 16 m; `steep` raises the east column. */
function heightPng(steep = false): Buffer {
  const samples: number[] = [];
  for (let j = 0; j < 5; j++) {
    for (let i = 0; i < 5; i++)
      samples.push(Math.round((i * 0.4 + (steep && i === 4 ? 6 : 0) + 100) * 100));
  }
  return grey16Png(5, 5, samples);
}

function compile(data: Record<string, unknown>, steep = false): ZoneMap {
  const issues: { file: string; message: string }[] = [];
  const height = readHeightPng(heightPng(steep), 'maps/test.height.png', issues);
  expect(issues).toEqual([]);
  const result = importTiledMap(data, 'maps/test.tmj', 'map.test', height ? { height } : {});
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.map;
}

const source = { file: 'zones/test.yaml', data: {}, lineOf: () => 3 } as YamlFile;

function zone(extra: Record<string, unknown> = {}): Zone {
  return ZoneSchema.parse({
    id: 'zone.test',
    name_key: 'zone.test.name',
    map: 'map.test',
    size: { width: 16, depth: 16 },
    spawn_point: { x: 2, z: 2 },
    spawns: [],
    areas: [
      {
        id: 'camp',
        name_key: 'area.test.camp',
        kind: 'town',
        rect: { x: 0, z: 0, width: 6, depth: 6 },
      },
      {
        id: 'wilds',
        name_key: 'area.test.wilds',
        kind: 'wild',
        level_range: { min: 1, max: 2 },
        rect: { x: 0, z: 0, width: 16, depth: 16 },
      },
    ],
    waystones: [
      { id: 'home', name_key: 'waystone.home.name', x: 12, z: 8, known_by_default: true },
    ],
    respawn_points: [{ id: 'home', area: 'camp', point: { x: 2, z: 3 }, waystone: 'home' }],
    ...extra,
  });
}

const BALANCE_WORLD = {
  world: {
    waystone_discover_radius_m: 8,
    waystone_use_radius_m: 5,
    waystone_channel_s: 4,
    waystone_cooldown_s: 60,
    waystone_fee_gold: 0 as const,
    waystone_arrival_ring_m: { min: 2, max: 4 },
    discovery_check_interval_ticks: 5,
  },
} as never;

/** M4.13: only `ai.type` of a template matters to the circle spawn rules. */
const mobOf = (type: 'passive' | 'aggressive') => ({ value: { ai: { type } } as Mob, source });
const MOBS = new Map([
  ['mob.calm', mobOf('passive')],
  ['mob.fierce', mobOf('aggressive')],
]);

function worldIssues(z: Zone, map: ZoneMap, balance: unknown = BALANCE_WORLD): string[] {
  return checkWorldRules({
    zones: new Map([['zone.test', { value: z, source }]]),
    maps: new Map([['map.test', map]]),
    balance: balance as never,
    invalidMapIds: new Set(),
    mobs: MOBS,
  }).map((issue) => `${issue.path ?? ''}: ${issue.message}`);
}

// --- tests ----------------------------------------------------------------------------------------

describe('height PNG (M6.2 §3.2)', () => {
  it('decodes 16-bit grey samples with filter none and sub', () => {
    const samples = [0, 1, 255, 256, 65535, 12345];
    for (const filter of [0, 1] as const) {
      const decoded = decodeGrey16Png(grey16Png(3, 2, samples, filter));
      expect(decoded).toMatchObject({ width: 3, height: 2 });
      expect(Array.from(decoded.samples)).toEqual(samples);
    }
  });

  it('turns the PNG into a HeightField the schema helpers read back in metres', () => {
    const issues: { file: string; message: string }[] = [];
    const field = readHeightPng(heightPng(), 'maps/x.height.png', issues);
    expect(issues).toEqual([]);
    const decoded = decodeHeightField(field!);
    expect(heightFieldAt(decoded, 0, 0)).toBeCloseTo(0, 6);
    expect(heightFieldAt(decoded, 16, 0)).toBeCloseTo(1.6, 6);
    expect(heightFieldAt(decoded, 6, 6)).toBeCloseTo(0.6, 6);
  });

  it('reports a broken or wrong PNG instead of throwing', () => {
    const issues: { file: string; message: string }[] = [];
    expect(readHeightPng(new Uint8Array([1, 2, 3]), 'maps/bad.height.png', issues)).toBeUndefined();
    expect(issues[0]?.message).toMatch(/not a PNG/);
  });
});

describe('importTiledMap: M6.2 layers and rules', () => {
  it('compiles the biome layer to 8 m cells and attaches the height field', () => {
    const map = compile(worldMap());
    expect(map.biome).toMatchObject({ cell_size_m: 8, cols: 2, rows: 2 });
    expect(map.biome?.runs).toEqual([
      1,
      BIOMES.indexOf('glades'),
      1,
      BIOMES.indexOf('lake'),
      1,
      BIOMES.indexOf('glades'),
      1,
      BIOMES.indexOf('lake'),
    ]);
    expect(map.height).toMatchObject({ cols: 5, rows: 5, spacing_m: 4 });
  });

  it('requires blocked snow and a walkable boardwalk, ember may be either (M4.17)', () => {
    const data = worldMap({
      ground: (c, r) => (r === 10 ? (c < 10 ? G.ember : c < 20 ? G.snow : G.boardwalk) : G.grass),
      blocked: (c, r) => r === 10 && c >= 20,
    });
    const result = importTiledMap(data, 'maps/test.tmj', 'map.test');
    expect(result.ok).toBe(false);
    const messages = result.ok ? [] : result.issues.map((issue) => issue.message);
    expect(messages.some((m) => m.startsWith('ember cell'))).toBe(false);
    expect(messages.some((m) => m.startsWith('snow cell not blocked'))).toBe(true);
    expect(messages.some((m) => m.startsWith('boardwalk cell blocked'))).toBe(true);
  });

  it('allows only waterfalls outside the zone', () => {
    const outside = (type: string) =>
      importTiledMap(
        worldMap({ props: [{ id: 9, name: '', type, x: -320, y: 32, point: true }] }),
        'maps/test.tmj',
        'map.test',
      );
    expect(outside('waterfall').ok).toBe(true);
    const tree = outside('tree_dead');
    expect(tree.ok ? [] : tree.issues.map((issue) => issue.message)).toEqual([
      expect.stringContaining('prop outside the zone'),
    ]);
  });
});

describe('checkWorldRules (M6.2 §3.10)', () => {
  it('accepts a consistent zone', () => {
    expect(worldIssues(zone(), compile(worldMap()))).toEqual([]);
  });

  it('reports a missing waystone prop, a blocked ring, unreachable stones and missing balance.world', () => {
    const noProp = compile(worldMap({ props: [] }));
    expect(worldIssues(zone(), noProp)).toEqual([
      expect.stringContaining('has no "waystone" prop within 1 m of (12, 8)'),
    ]);
    const blockedRing = compile(worldMap({ blocked: (c, r) => c === 27 && r >= 14 && r <= 18 }));
    expect(worldIssues(zone(), blockedRing)[0]).toMatch(/within 4 m of waystone "home" is blocked/);
    const walled = compile(worldMap({ blocked: (c) => c === 16 }));
    expect(worldIssues(zone(), walled)).toContainEqual(
      expect.stringContaining('waystone "home" is not reachable'),
    );
    expect(worldIssues(zone(), compile(worldMap()), {})).toEqual([
      'waystones: a zone with waystones needs balance.world',
    ]);
  });

  it('reports walkable cells on slopes steeper than the rule allows', () => {
    expect(worldIssues(zone(), compile(worldMap(), true))).toContainEqual(
      expect.stringContaining('steeper than 0.5 contain walkable cells'),
    );
  });

  it('reports a respawn point outside its town and a landmark listed after the wild area', () => {
    const z = zone({
      respawn_points: [{ id: 'home', area: 'camp', point: { x: 9, z: 9 }, waystone: 'home' }],
      areas: [
        {
          id: 'camp',
          name_key: 'area.test.camp',
          kind: 'town',
          rect: { x: 0, z: 0, width: 6, depth: 6 },
        },
        {
          id: 'wilds',
          name_key: 'area.test.wilds',
          kind: 'wild',
          level_range: { min: 1, max: 2 },
          rect: { x: 0, z: 0, width: 16, depth: 16 },
        },
        {
          id: 'rock',
          name_key: 'area.test.rock',
          kind: 'landmark',
          rect: { x: 10, z: 10, width: 4, depth: 4 },
        },
      ],
    });
    expect(worldIssues(z, compile(worldMap()))).toEqual([
      'areas.2.id: landmark area "rock" comes after the wild area "wilds" it overlaps (it could never win; move it up)',
      'respawn_points.0.point: respawn point "home" lies outside its town area "camp"',
    ]);
  });

  it('keeps mob areas of new regions inside the region and away from roads', () => {
    const area = {
      id: 20,
      name: 'lake_1',
      type: 'mob_area',
      x: 288,
      y: 96,
      width: 160,
      height: 160,
    };
    const lakeZone = zone({
      areas: [
        {
          id: 'camp',
          name_key: 'area.test.camp',
          kind: 'town',
          rect: { x: 0, z: 0, width: 6, depth: 6 },
        },
        {
          id: 'lake',
          name_key: 'area.test.lake',
          kind: 'wild',
          level_range: { min: 8, max: 11 },
          rect: { x: 8, z: 0, width: 8, depth: 16 },
        },
      ],
      waystones: [
        { id: 'home', name_key: 'waystone.home.name', x: 2, z: 14, known_by_default: true },
      ],
    });
    const map = compile(
      worldMap({
        areas: [area],
        ground: (c) => (c === 8 ? G.dirt : G.grass),
        props: [{ id: 9, name: '', type: 'waystone', x: 64, y: 448, point: true }],
      }),
    );
    expect(worldIssues(lakeZone, map)).toEqual([
      'map: mob area "lake_1" is 3.0 m from town "camp" (min 40 m)',
      'map: mob area "lake_1" is 9.2 m from waystone "home" (min 25 m)',
      expect.stringContaining(
        'mob area "lake_1" is closer than 20 m to a road centreline (dirt at',
      ),
    ]);
  });
});

describe('floors over the land (H1, ADR 0102)', () => {
  type Value = string | number;
  /** A floor in metres: x, z, width, depth, then its properties. */
  const floor = (
    id: number,
    [x, z, width, depth]: readonly [number, number, number, number],
    properties: Record<string, Value>,
  ) => ({
    ...{ id, name: '', type: 'floor', x: x * 32, y: z * 32, width: width * 32, height: depth * 32 },
    properties: Object.entries(properties).map(([name, value]) => ({ name, value })),
  });
  /** The land rises from 0 to 1.6 m over the 16 m of the map. */
  const STAIRS = floor(20, [4, 1, 4, 2], { y_m: 0.5, ramp_axis: 'x', ramp_to_m: 2.5 });
  const TOP = floor(21, [8, 1, 1, 2], { y_m: 2.5, room: 'loft' });
  /** Closed all round the stairs and the top but at the foot of the stairs. */
  const walls = (c: number, r: number) =>
    c >= 8 && c < 19 && r >= 1 && r < 7 && !(c < 18 && r >= 2 && r < 6);
  const castle = (floors: object[], blocked = walls) => worldMap({ floors, blocked });

  it('reads rectangles, ramps and rooms, and leaves a map without the layer as it was', () => {
    expect(compile(worldMap()).floors).toBeUndefined();
    expect(compile(castle([STAIRS, TOP])).floors).toEqual([
      { x: 4, z: 1, width: 4, depth: 2, y: 0.5, ramp: { axis: 'x', to: 2.5 } },
      { x: 8, z: 1, width: 1, depth: 2, y: 2.5, room: 'loft' },
    ]);
    const wrong = (object: object) => {
      const result = importTiledMap(castle([object]), 'maps/test.tmj', 'map.test');
      return result.ok ? [] : result.issues.map(({ message }) => message);
    };
    expect(wrong(floor(20, [4, 1, 4, 2], { y_m: 1, ramp_axis: 'x' }))[0]).toContain('needs both');
    expect(wrong(floor(20, [4, 1, 4, 2], {}))[0]).toContain('floor y');
    expect(wrong({ ...STAIRS, type: 'roof' })[0]).toContain('unknown class');
    expect(wrong(STAIRS)[0]).toContain('height field');
    expect(wrong(floor(20, [14, 4, 4, 2], { y_m: 1 })).join()).toContain('outside the map');
  });

  it('are fine with walls beside them, and say where one would step through the air', () => {
    expect(worldIssues(zone(), compile(castle([STAIRS, TOP])))).toEqual([]);
    const issues = worldIssues(zone(), compile(castle([STAIRS, TOP], () => false)));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/lie more than 0.75 m over or under the next one, first \(/);
  });

  it('must not lie under the land nor in a wall', () => {
    const cellar = floor(22, [1, 12, 2, 2], { y_m: -0.6 });
    expect(worldIssues(zone(), compile(castle([cellar]))).join()).toContain(
      'the land stands out of the floors at 16 cell(s), first (1.25, 12.25)',
    );
    const walled = floor(22, [1, 12, 2, 2], { y_m: 0.3, room: 'cell' });
    const shut = (c: number, r: number) => c >= 2 && c < 6 && r >= 24 && r < 28;
    expect(worldIssues(zone(), compile(castle([walled], shut))).join()).toContain(
      'floors.0 ("cell") has no walkable cell',
    );
  });

  it('carry whoever walks over steep ground: a bridge is no slope', () => {
    const steep = (floors?: object[]) =>
      worldIssues(
        zone(),
        compile(
          worldMap({
            ...(floors && { floors }),
            blocked: (c, r) => c >= 24 && !(r >= 26 && r < 30),
            props: [{ id: 9, name: '', type: 'waystone', x: 288, y: 256, point: true }],
          }),
          true,
        ),
      ).filter((issue) => issue.includes('steeper'));
    expect(steep()).toHaveLength(1);
    const deck = { y_m: 1.2, ramp_axis: 'x', ramp_to_m: 7.6 };
    expect(steep([floor(23, [12, 13, 4, 2], deck)])).toEqual([]);
    // Half a bridge leaves the other half on the slope.
    expect(steep([floor(23, [12, 13, 4, 1], deck)])).toHaveLength(1);
  });
});

describe('checkWorldRules: circle spawns (M4.13 §3.2)', () => {
  /** Town far in the corner, stone and respawn point at the other end. */
  const spawnsZone = (spawns: object[]) =>
    zone({
      areas: [
        {
          id: 'camp',
          name_key: 'area.test.camp',
          kind: 'town',
          rect: { x: 0, z: 0, width: 3, depth: 3 },
        },
      ],
      waystones: undefined,
      respawn_points: undefined,
      spawns,
    });
  const calm = (x: number, z: number, radius = 1, count = 1) => ({
    mob: 'mob.calm',
    count,
    center: { x, z },
    radius,
  });

  it('accepts a peaceful circle 4 m behind the town and a radius of 0', () => {
    const map = compile(worldMap());
    expect(worldIssues(spawnsZone([calm(8, 2), calm(12, 12, 0)]), map)).toEqual([]);
  });

  it('reports a peaceful circle too close to the town', () => {
    expect(worldIssues(spawnsZone([calm(7.5, 2)]), compile(worldMap()))).toEqual([
      'spawns.0.center: circle spawn of "mob.calm" at (7.5, 2) (passive) ends 3.5 m from town "camp" (min 4 m)',
    ]);
  });

  it('keeps aggressive circles 80 m from the starting town and 25 m from other towns', () => {
    const z = spawnsZone([{ ...calm(15, 15), mob: 'mob.fierce' }]);
    z.areas.push({
      id: 'outpost',
      name_key: 'area.test.outpost',
      kind: 'town',
      rect: { x: 8, z: 14, width: 2, depth: 2 },
    });
    expect(worldIssues(z, compile(worldMap()))).toEqual([
      expect.stringContaining('(aggressive) ends 16.0 m from town "camp" (min 80 m)'),
      expect.stringContaining('(aggressive) ends 4.0 m from town "outpost" (min 25 m)'),
    ]);
  });

  it('holds the lair of a rare mob to the same rules', () => {
    const lair = (x: number, z: number) => [
      {
        ...calm(8, 2),
        rare: { mob: 'mob.fierce', chance: 0.1, lair: { center: { x, z }, radius: 1 } },
      },
    ];
    expect(worldIssues(spawnsZone(lair(15, 15)), compile(worldMap()))).toEqual([
      'spawns.0.rare.lair.center: lair of "mob.fierce" at (15, 15) (aggressive) ends 16.0 m from town "camp" (min 80 m)',
    ]);
    const outside = worldIssues(spawnsZone(lair(500, 500)), compile(worldMap()));
    expect(outside).toEqual([
      'spawns.0.rare.lair.center: lair of "mob.fierce" at (500, 500) is not walkable in map.test',
    ]);
  });

  it('measures the distance to waystones and respawn points', () => {
    const at = { x: 12, z: 8 };
    const near = (mob: string) =>
      worldIssues(
        zone({ areas: [], respawn_points: undefined, spawns: [{ ...calm(8, 8), mob }] }),
        compile(worldMap()),
      );
    expect(near('mob.calm')).toEqual([
      expect.stringContaining(`(passive) ends ${at.x - 8 - 1}.0 m from waystone "home" (min 10 m)`),
    ]);
    expect(near('mob.fierce')).toEqual([
      expect.stringContaining('(aggressive) ends 3.0 m from waystone "home" (min 25 m)'),
    ]);
    expect(worldIssues(zone({ spawns: [calm(4, 11, 0)] }), compile(worldMap()))).toEqual(
      [
        expect.stringContaining('ends 8.2 m from respawn point "home" (min 10 m)'),
        expect.stringContaining('ends 8.5 m from waystone "home" (min 10 m)'),
      ].reverse(),
    );
  });

  it('reports an unreachable circle and one that is mostly blocked', () => {
    const walled = compile(worldMap({ blocked: (c) => c === 18 }));
    expect(worldIssues(spawnsZone([calm(12, 12)]), walled)).toEqual([
      'spawns.0.center: circle spawn of "mob.calm" at (12, 12) is not reachable from the spawn point in map.test',
    ]);
    // Everything east of x = 12.5 is blocked: about 55 % of the circle around x = 12.25 is open.
    const half = compile(worldMap({ blocked: (c) => c >= 25 }));
    expect(worldIssues(spawnsZone([calm(12.25, 12, 3)]), half)).toEqual([
      expect.stringMatching(
        /^spawns\.0\.radius: .* is only 5\d % walkable in map\.test \(min 60 %\)$/,
      ),
    ]);
    // The part of a circle outside the map counts as blocked.
    expect(worldIssues(spawnsZone([calm(15.75, 8, 3)]), compile(worldMap()))).toEqual([
      expect.stringMatching(/only 5\d % walkable/),
    ]);
  });

  it('caps the living mobs of a zone', () => {
    const map = compile(worldMap());
    expect(worldIssues(spawnsZone([calm(12, 12, 1, MAX_ZONE_MOBS)]), map)).toEqual([]);
    expect(worldIssues(spawnsZone([calm(12, 12, 1, MAX_ZONE_MOBS), calm(12, 8)]), map)).toEqual([
      `spawns: the zone spawns ${MAX_ZONE_MOBS + 1} mobs (max ${MAX_ZONE_MOBS})`,
    ]);
    // A rare mob in its lair comes on top of the slots.
    const lair = { center: { x: 12, z: 12 }, radius: 1 };
    const rare = { mob: 'mob.calm', chance: 0.1, lair };
    expect(worldIssues(spawnsZone([{ ...calm(12, 12, 1, MAX_ZONE_MOBS), rare }]), map)).toContain(
      `spawns: the zone spawns ${MAX_ZONE_MOBS + 1} mobs (max ${MAX_ZONE_MOBS})`,
    );
  });
});

describe('checkWorldRules: the coast (M6.3 §3.1)', () => {
  it('derives the region of a mob area from the biomes: harbor_vale outside its rect fails', () => {
    const coast = (x: number) => {
      const map = compile(
        worldMap({
          areas: [
            {
              id: 5,
              name: 'harbor_vale_1',
              type: 'mob_area',
              x: x * 32,
              y: 0,
              width: 64,
              height: 64,
            },
          ],
        }),
      );
      const harbor = zone({
        areas: [
          {
            id: 'harbor_vale',
            name_key: 'area.test.harbor_vale',
            kind: 'wild',
            level_range: { min: 12, max: 14 },
            rect: { x: 8, z: 0, width: 8, depth: 16 },
          },
        ],
        waystones: undefined,
        respawn_points: undefined,
      });
      return worldIssues(harbor, map);
    };
    expect(coast(10)).toEqual([]);
    expect(coast(4)).toEqual([
      'map: mob area "harbor_vale_1" is not inside its region "harbor_vale"',
    ]);
  });

  it('rule 9: an aggressive circle keeps 18 m from a road, a peaceful one may touch it', () => {
    const map = compile(worldMap({ ground: (c) => (c === 8 ? G.dirt : G.grass) }));
    const spawnsAt = (mob: string) =>
      worldIssues(
        zone({
          areas: [],
          waystones: undefined,
          respawn_points: undefined,
          spawns: [{ mob, count: 1, center: { x: 12, z: 8 }, radius: 1 }],
        }),
        map,
      );
    expect(spawnsAt('mob.calm')).toEqual([]);
    expect(spawnsAt('mob.fierce')).toEqual([
      expect.stringMatching(/\(aggressive\) ends 6\.5 m from a road \(dirt at .*, min 18 m\)$/),
    ]);
  });
});

describe('checkAtmosphere', () => {
  const key = {
    sun: { color: '#ffffff', intensity: 1 },
    moon: { color: '#8899ff', intensity: 0.2 },
    hemisphere: { sky: '#ffffff', ground: '#444444', intensity: 1 },
    sky: { zenith: '#3366aa', horizon: '#aaccee', sun_glow: '#ffeecc' },
    fog_color: '#ccddee',
    exposure: 1,
    stars: 0,
    lights: 0,
  };
  const mood = {
    fog_tint: '#ffffff',
    fog_density: 1,
    grade_tint: '#ffffff',
    exposure: 1,
    weather: { clear: 1 },
  };
  const atmosphere = (moods: Record<string, unknown>) =>
    AtmosphereSchema.parse({
      day_length_s: 2880,
      time_offset_s: 0,
      night_exposure_floor: 0.4,
      keyframes: [
        { ...key, at: 0.25, name: 'dawn' },
        { ...key, at: 0.5, name: 'noon' },
      ],
      fog: { density: 0.002, height_falloff_m: 40, sun_scatter: 0.3 },
      clouds: { coverage: 0.3, speed_mps: 2, scale_m: 300, shadow_strength: 0.3 },
      weather: { seed: 1, slot_s: 900, blend_s: 60, max_rain_share: 0.2 },
      mood_blend_m: 40,
      moods,
      post: {
        bloom: { strength: 0.5, radius: 0.4, threshold: 0.9 },
        vignette: { offset: 1, darkness: 1 },
        grade: { contrast: 1, saturation: 1, warmth: 0, lift: 0 },
      },
    });

  it('requires a mood for every biome', () => {
    const all = Object.fromEntries(BIOMES.map((biome) => [biome, mood]));
    expect(checkAtmosphere({ value: atmosphere(all), source })).toEqual([]);
    const { lake: _lake, ...noLake } = all;
    expect(checkAtmosphere({ value: atmosphere(noLake), source }).map((i) => i.message)).toEqual([
      'missing mood for biome "lake"',
    ]);
  });
});
