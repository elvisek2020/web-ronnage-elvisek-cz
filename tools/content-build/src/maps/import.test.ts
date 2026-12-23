import { gzipSync, deflateSync } from 'node:zlib';
import { decodeBlockedRuns, decodeGroundRuns, GROUND_TYPES } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { ContentIssue } from '../issues';
import { checkZoneAgainstMap, groundTypeAt, importTiledMap, roundMm } from './index';

const FILE = 'maps/test_field.tmj';
const SIZE = 8; // 8 x 8 tiles = 4 x 4 m

/** Gids: 1..8 = GROUND_TYPES (grass, forest, dirt, cobble, water, rock, bridge, ford), 9 = collision. */
const G = Object.fromEntries(GROUND_TYPES.map((type, i) => [type, i + 1])) as Record<
  (typeof GROUND_TYPES)[number],
  number
>;
const COLLISION = GROUND_TYPES.length + 1;

function u32le(gids: readonly number[]): Buffer {
  const bytes = Buffer.alloc(gids.length * 4);
  gids.forEach((gid, i) => bytes.writeUInt32LE(gid, i * 4));
  return bytes;
}

interface MapOptions {
  ground?: number[];
  collision?: number[];
  spawns?: object[];
  areas?: object[];
  props?: object[];
  properties?: object[];
  layers?: object[];
  tilesets?: object[];
}

/** A small valid Tiled map (4 x 4 m, 32 px per metre): grass, a blocked water column at x 2-2.5 m crossed by a bridge tile at z 3-3.5 m, a cobble first row. */
function tiledMap(options: MapOptions = {}): Record<string, unknown> {
  const ground =
    options.ground ??
    Array.from({ length: SIZE * SIZE }, (_, i) => {
      const col = i % SIZE;
      const row = Math.floor(i / SIZE);
      if (col === 4) return row === 6 ? G.bridge : G.water;
      return row === 0 ? G.cobble : G.grass;
    });
  const collision = options.collision ?? ground.map((gid) => (gid === G.water ? COLLISION : 0));
  return {
    type: 'map',
    orientation: 'orthogonal',
    infinite: false,
    width: SIZE,
    height: SIZE,
    tilewidth: 16,
    tileheight: 16,
    properties: options.properties ?? [{ name: 'cell_size_m', type: 'float', value: 0.5 }],
    tilesets: options.tilesets ?? [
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
    ],
    layers: options.layers ?? [
      {
        type: 'tilelayer',
        name: 'ground',
        width: SIZE,
        height: SIZE,
        encoding: 'base64',
        compression: 'zlib',
        data: deflateSync(u32le(ground)).toString('base64'),
      },
      {
        type: 'tilelayer',
        name: 'collision',
        width: SIZE,
        height: SIZE,
        encoding: 'csv',
        data: collision,
      },
      {
        type: 'objectgroup',
        name: 'spawns',
        objects: options.spawns ?? [
          { id: 1, name: 'start', type: 'player_spawn', x: 32, y: 48, point: true },
        ],
      },
      {
        type: 'objectgroup',
        name: 'areas',
        objects: options.areas ?? [
          { id: 2, name: 'far_side', type: 'mob_area', x: 96, y: 0, width: 32, height: 64 },
        ],
      },
      {
        type: 'objectgroup',
        name: 'props',
        objects: options.props ?? [
          {
            id: 3,
            name: '',
            type: 'tree_pine',
            x: 16,
            y: 16,
            point: true,
            properties: [
              { name: 'rotation_deg', type: 'float', value: 90 },
              { name: 'scale', type: 'float', value: 1.25 },
            ],
          },
          { id: 4, name: '', class: 'house', x: 0, y: 64, width: 32, height: 16 },
        ],
      },
      { type: 'group', name: 'ignored_group' },
    ],
  };
}

function importOk(data: unknown) {
  const result = importTiledMap(data, FILE, 'map.test_field');
  if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 2));
  return result.map;
}

function issuesOf(data: unknown): ContentIssue[] {
  const result = importTiledMap(data, FILE, 'map.test_field');
  if (result.ok) throw new Error('expected the import to fail');
  return result.issues;
}

function expectIssue(issues: ContentIssue[], path: string | undefined, message: string) {
  const match = issues.find((issue) => issue.path === path && issue.message.includes(message));
  expect(match, `${path}: ${message} in ${JSON.stringify(issues, null, 2)}`).toBeDefined();
  expect(match?.file).toBe(FILE);
}

describe('importTiledMap: compilation', () => {
  it('compiles nav, 1 m ground, spawns, areas and props', () => {
    const map = importOk(tiledMap());
    expect(map).toMatchObject({
      id: 'map.test_field',
      source: 'test_field.tmj',
      width_m: 4,
      depth_m: 4,
    });
    const blocked = decodeBlockedRuns(map.nav.blocked_runs, SIZE * SIZE);
    expect(map.nav).toMatchObject({ cell_size_m: 0.5, cols: SIZE, rows: SIZE });
    expect([...blocked].filter(Boolean)).toHaveLength(SIZE - 1); // water column minus the bridge
    expect(blocked[6 * SIZE + 4]).toBe(0);
    expect(map.ground).toMatchObject({
      cell_size_m: 1,
      cols: 4,
      rows: 4,
      palette: [...GROUND_TYPES],
    });
    const ground = decodeGroundRuns(map.ground.runs, 16);
    // 1 m cell (c, r) takes tile (2c, 2r): row 0 = cobble, the water column (tile 4) is cell 2.
    expect([...ground.slice(0, 4)].map((i) => GROUND_TYPES[i])).toEqual([
      'cobble',
      'cobble',
      'water',
      'cobble',
    ]);
    expect(GROUND_TYPES[ground[4 + 2] as number]).toBe('water');
    expect(groundTypeAt(map, 2.2, 1.5)).toBe('water');
    expect(groundTypeAt(map, 9, 9)).toBeUndefined();
    expect(map.spawns).toEqual([{ kind: 'player_spawn', name: 'start', x: 1, z: 1.5 }]);
    expect(map.areas).toEqual([
      { kind: 'mob_area', name: 'far_side', x: 3, z: 0, width: 1, depth: 2 },
    ]);
    expect(map.props).toEqual([
      { model: 'tree_pine', x: 0.5, z: 0.5, rot: -1.571, scale: 1.25 },
      { model: 'house', x: 0.5, z: 2.25, rot: 0, scale: 1, width: 1, depth: 0.5 },
    ]);
  });

  it('accepts gzip, uncompressed base64 and csv strings, and masks gid flag bits', () => {
    const base = tiledMap();
    const ground = Array.from({ length: SIZE * SIZE }, (_, i) =>
      i % SIZE === 4 ? G.water : (G.grass | 0x80000000) >>> 0,
    );
    const collision = ground.map((gid) => (gid === G.water ? COLLISION : 0));
    const layers = (base.layers as Record<string, unknown>[]).slice();
    layers[0] = {
      ...layers[0],
      compression: 'gzip',
      data: gzipSync(u32le(ground)).toString('base64'),
    };
    layers[1] = { ...layers[1], encoding: 'base64', data: u32le(collision).toString('base64') };
    const map = importOk({ ...base, layers });
    expect(decodeBlockedRuns(map.nav.blocked_runs, SIZE * SIZE).filter(Boolean)).toHaveLength(SIZE);
    layers[1] = { ...layers[1], encoding: 'csv', data: collision.join(',') };
    expect(importOk({ ...base, layers }).nav).toEqual(map.nav);
  });

  it('rounds to 1 mm and is deterministic', () => {
    const map = tiledMap({
      props: [
        {
          id: 3,
          name: '',
          type: 'rock_small',
          x: 10.00004,
          y: 3.3333333,
          point: true,
          properties: [{ name: 'rotation_deg', value: 33.3333 }],
        },
      ],
    });
    const prop = importOk(map).props[0];
    expect(prop).toEqual({ model: 'rock_small', x: 0.313, z: 0.104, rot: -0.582, scale: 1 });
    expect(importOk(map)).toEqual(importOk(map));
    expect(Object.is(roundMm(-0.0001), 0)).toBe(true);
  });
});

describe('importTiledMap: issues', () => {
  it('reports schema failures with a path', () => {
    const issues = issuesOf({ type: 'map', orientation: 'isometric' });
    expect(issues.some((issue) => issue.path === 'orientation')).toBe(true);
    expect(issues.every((issue) => issue.file === FILE)).toBe(true);
  });

  it('reports missing, duplicate and mistyped layers', () => {
    const base = tiledMap();
    const layers = base.layers as Record<string, unknown>[];
    const issues = issuesOf({
      ...base,
      layers: [
        layers[0],
        layers[0],
        { type: 'objectgroup', name: 'collision', objects: [] },
        layers[2],
        layers[3],
      ],
    });
    expectIssue(issues, 'layers.ground', 'duplicate layer "ground"');
    expectIssue(issues, 'layers.collision', 'must be a tilelayer');
    expectIssue(issues, 'layers.props', 'missing object layer "props"');
  });

  it('reports wrong cell size, odd sizes, layer size mismatch and external tilesets', () => {
    const base = tiledMap({ properties: [{ name: 'cell_size_m', value: 1 }] });
    const layers = (base.layers as Record<string, unknown>[]).slice();
    layers[1] = { ...layers[1], width: 4, height: 4, data: new Array(16).fill(0) };
    const issues = issuesOf({
      ...base,
      layers,
      tilesets: [...(base.tilesets as object[]), { firstgid: 9, source: 'extra.tsx' }],
    });
    expectIssue(issues, 'properties', 'map property "cell_size_m" must be 0.5');
    expectIssue(issues, 'layers.collision', 'layer size 4x4 differs from the map size 8x8');
    expectIssue(issues, 'tilesets.2', 'external tileset "extra.tsx"');

    const odd = tiledMap({
      ground: new Array(7 * 7).fill(G.grass),
      collision: new Array(49).fill(0),
    });
    const oddLayers = (odd.layers as Record<string, unknown>[]).map((layer) =>
      layer.type === 'tilelayer' ? { ...layer, width: 7, height: 7 } : layer,
    );
    expectIssue(
      issuesOf({ ...odd, width: 7, height: 7, layers: oddLayers }),
      undefined,
      'must be even',
    );
  });

  it('reports empty ground cells, unknown gids, unknown ground names and zstd', () => {
    const ground = new Array(SIZE * SIZE).fill(G.grass);
    ground[3] = 0;
    ground[5] = 42;
    const issues = issuesOf(tiledMap({ ground, collision: new Array(SIZE * SIZE).fill(0) }));
    expectIssue(issues, 'layers.ground', 'empty ground in 1 cell(s), first at col 3, row 0');
    expectIssue(issues, 'layers.ground', 'gid without a terrain tile');

    const badTileset = tiledMap({
      tilesets: [
        { firstgid: 1, tiles: [{ id: 0, properties: [{ name: 'ground', value: 'lava' }] }] },
        { firstgid: COLLISION },
      ],
    });
    expectIssue(issuesOf(badTileset), 'tilesets.0.tiles.0', 'unknown ground type "lava"');

    const zstd = tiledMap();
    const layers = (zstd.layers as Record<string, unknown>[]).slice();
    layers[0] = { ...layers[0], compression: 'zstd' };
    expectIssue(
      issuesOf({ ...zstd, layers }),
      'layers.ground',
      'zstd compression is not supported',
    );
  });

  it('reports water cells that are not blocked', () => {
    const collision = new Array(SIZE * SIZE).fill(0);
    expectIssue(
      issuesOf(tiledMap({ collision })),
      'layers.collision',
      'water cell not blocked in 7 cell(s)',
    );
  });

  it('compiles a ford crossing and reports blocked ford cells', () => {
    // The water column crossed by a ford tile instead of the bridge.
    const ground = Array.from({ length: SIZE * SIZE }, (_, i) => {
      const col = i % SIZE;
      const row = Math.floor(i / SIZE);
      if (col === 4) return row === 6 ? G.ford : G.water;
      return G.grass;
    });
    const map = importOk(tiledMap({ ground }));
    expect(groundTypeAt(map, 2.2, 3.2)).toBe('ford');
    expect(decodeBlockedRuns(map.nav.blocked_runs, SIZE * SIZE)[6 * SIZE + 4]).toBe(0);
    const zone = {
      size: { width: 4, depth: 4 },
      spawn_point: { x: 1, z: 1.5 },
      spawns: [{ center: { x: 3.5, z: 1 } }],
      npcs: [],
      areas: [],
    };
    expect(checkZoneAgainstMap(zone, map)).toEqual([]);

    const collision = ground.map((gid) => (gid === G.water || gid === G.ford ? COLLISION : 0));
    expectIssue(
      issuesOf(tiledMap({ ground, collision })),
      'layers.collision',
      'ford cell blocked in 1 cell(s), first at col 4, row 6',
    );
  });

  it('compiles signposts with their label_key and checks the property', () => {
    const sign = (id: number, properties?: object[]) => ({
      id,
      name: '',
      type: 'signpost',
      x: 32,
      y: 32,
      point: true,
      ...(properties ? { properties } : {}),
    });
    const map = importOk(
      tiledMap({
        props: [
          sign(3, [
            { name: 'label_key', type: 'string', value: 'sign.to_town' },
            { name: 'rotation_deg', type: 'float', value: -90 },
          ]),
          sign(4, [{ name: 'label_key', type: 'string', value: 'sign.to_hollow' }]),
        ],
      }),
    );
    expect(map.props).toEqual([
      { model: 'signpost', x: 1, z: 1, rot: 1.571, scale: 1, label_key: 'sign.to_town' },
      { model: 'signpost', x: 1, z: 1, rot: 0, scale: 1, label_key: 'sign.to_hollow' },
    ]);
    const result = importTiledMap(
      tiledMap({ props: [sign(7, [{ name: 'label_key', value: 'sign.to_town' }])] }),
      FILE,
      'map.test_field',
    );
    expect(result.ok && result.labels).toEqual([{ path: 'objects.7', key: 'sign.to_town' }]);

    const issues = issuesOf(
      tiledMap({
        props: [
          sign(10),
          sign(11, [{ name: 'label_key', type: 'int', value: 3 }]),
          sign(12, [{ name: 'label_key', type: 'string', value: 'To Town' }]),
          {
            id: 13,
            type: 'bush',
            x: 0,
            y: 0,
            point: true,
            properties: [{ name: 'label_key', type: 'string', value: 'sign.to_town' }],
          },
        ],
      }),
    );
    expectIssue(issues, 'objects.10', 'signpost needs a "label_key" string property');
    expectIssue(issues, 'objects.11', 'property "label_key" must be a string');
    expectIssue(issues, 'objects.12', 'property "label_key" "To Town" is not an i18n key');
    expectIssue(issues, 'objects.13', 'property "label_key" is only allowed on "signpost" props');
  });

  it('reports bad props', () => {
    const issues = issuesOf(
      tiledMap({
        props: [
          { id: 10, type: 'tower', x: 0, y: 0, point: true },
          { id: 11, type: 'house', x: 0, y: 0, width: 32, height: 32, rotation: 30 },
          {
            id: 12,
            type: 'rock_large',
            x: 0,
            y: 0,
            point: true,
            properties: [{ name: 'scale', value: 'big' }],
          },
          {
            id: 13,
            type: 'rock_large',
            x: 0,
            y: 0,
            point: true,
            properties: [{ name: 'scale', value: 0 }],
          },
          { id: 14, type: 'bush', x: 999, y: 0, point: true },
        ],
      }),
    );
    expectIssue(issues, 'objects.10', 'unknown prop model "tower"');
    expectIssue(issues, 'objects.11', 'must not be rotated');
    expectIssue(issues, 'objects.12', 'property "scale" must be a number');
    expectIssue(issues, 'objects.13', 'property "scale" must be > 0');
    expectIssue(issues, 'objects.14', 'outside the map');
  });

  it('reports bad areas and spawns', () => {
    const issues = issuesOf(
      tiledMap({
        areas: [
          { id: 20, name: 'Wolf Den', type: 'mob_area', x: 0, y: 0, width: 32, height: 32 },
          { id: 21, name: 'den', type: 'mob_area', x: 0, y: 0, width: 32, height: 32 },
          { id: 22, name: 'den', type: 'mob_area', x: 0, y: 0, width: 32, height: 32 },
          { id: 23, name: 'wide', type: 'mob_area', x: 0, y: 0, width: 512, height: 32 },
          {
            id: 24,
            name: 'tilted',
            type: 'mob_area',
            x: 0,
            y: 0,
            width: 32,
            height: 32,
            rotation: 10,
          },
          { id: 25, name: 'dot', type: 'mob_area', x: 0, y: 0, point: true },
          { id: 26, name: 'other', type: 'treasure', x: 0, y: 0, width: 32, height: 32 },
        ],
        spawns: [{ id: 30, name: 'lost', type: 'player_spawn', x: -16, y: 0, point: true }],
      }),
    );
    expectIssue(issues, 'objects.20', 'must be snake_case');
    expectIssue(issues, 'objects.22', 'duplicate area name "den"');
    expectIssue(issues, 'objects.23', 'outside the map');
    expectIssue(issues, 'objects.24', 'must not be rotated');
    expectIssue(issues, 'objects.25', 'must be a rectangle');
    expectIssue(issues, 'objects.26', 'unknown area class "treasure"');
    expectIssue(issues, 'objects.30', 'lies outside the map');
    expectIssue(issues, 'layers.spawns', 'map has no "player_spawn" object');
  });
});

describe('checkZoneAgainstMap', () => {
  const map = importOk(tiledMap());
  const zone = {
    size: { width: 4, depth: 4 },
    spawn_point: { x: 1, z: 1.5 },
    spawns: [{ center: { x: 3.5, z: 1 } }],
    npcs: [{ x: 0.5, z: 3.5 }],
  };

  it('accepts a consistent zone (area reachable over the bridge)', () => {
    expect(checkZoneAgainstMap(zone, map)).toEqual([]);
  });

  it('reports a size mismatch', () => {
    expect(checkZoneAgainstMap({ ...zone, size: { width: 5, depth: 4 } }, map)).toEqual([
      {
        path: ['size'],
        message: expect.stringContaining('differs from map.test_field (4 x 4 m)') as string,
      },
    ]);
  });

  it('reports blocked points and a spawn point without a player_spawn object', () => {
    const problems = checkZoneAgainstMap(
      {
        ...zone,
        spawn_point: { x: 2.2, z: 1 },
        spawns: [{ center: { x: 2.2, z: 2 } }],
        npcs: [{ x: 2.1, z: 0.1 }],
      },
      map,
    );
    expect(problems.map((problem) => problem.path)).toEqual([
      ['spawn_point'],
      ['spawn_point'],
      ['npcs', 0],
      ['spawns', 0, 'center'],
    ]);
    expect(problems[0]?.message).toContain('not walkable');
    expect(problems[1]?.message).toContain('not within 0.5 m of a player_spawn');
  });

  it('accepts named areas on walkable ground with the spawn point in the town (M4.5)', () => {
    const areas = [
      { id: 'town', kind: 'town', rect: { x: 0, z: 1, width: 2, depth: 2 } },
      { id: 'meadow', kind: 'wild', rect: { x: 2.5, z: 0, width: 1.5, depth: 4 } },
    ];
    expect(checkZoneAgainstMap({ ...zone, areas }, map)).toEqual([]);
  });

  it('reports a named area without walkable cells and a town without the spawn point (M4.5)', () => {
    const areas = [
      // Inside the blocked water column (x 2-2.5 m), away from the bridge row.
      { id: 'pond', kind: 'landmark', rect: { x: 2.05, z: 0.1, width: 0.4, depth: 1 } },
      { id: 'town', kind: 'town', rect: { x: 2.5, z: 0, width: 1.5, depth: 1 } },
      // Only the first town is the town marker: a second one is not checked against the spawn.
      { id: 'hamlet', kind: 'town', rect: { x: 3, z: 3, width: 1, depth: 1 } },
    ];
    expect(checkZoneAgainstMap({ ...zone, areas }, map)).toEqual([
      {
        path: ['areas', 0, 'rect'],
        message: 'zone area "pond" has no walkable cell in map.test_field',
      },
      {
        path: ['areas', 1, 'rect'],
        message: 'town area "town" must contain the spawn point (1, 1.5)',
      },
    ]);
  });

  it('reports a mob area that the spawn point cannot reach (no bridge)', () => {
    const ground = Array.from({ length: SIZE * SIZE }, (_, i) =>
      i % SIZE === 4 ? G.water : G.grass,
    );
    const noBridge = importOk(tiledMap({ ground }));
    expect(checkZoneAgainstMap(zone, noBridge)).toEqual([
      { path: ['spawn_point'], message: expect.stringContaining('mob area "far_side"') as string },
    ]);
  });
});

describe('importTiledMap: town props (M6.3 §3.1)', () => {
  const prop = (type: string, properties: object[]) =>
    tiledMap({ props: [{ id: 7, name: '', type, x: 16, y: 16, point: true, properties }] });
  const style = (value: string) => ({ name: 'style', type: 'string', value });
  const storeys = (value: number) => ({ name: 'storeys', type: 'int', value });
  const issuesOf = (data: unknown) => {
    const result = importTiledMap(data, FILE, 'map.test_field');
    return result.ok ? [] : result.issues.map((issue) => issue.message);
  };

  it('reads style and storeys', () => {
    const map = importOk(prop('town_house', [style('brick'), storeys(3)]));
    expect(map.props[0]).toMatchObject({ model: 'town_house', style: 'brick', storeys: 3 });
    expect(importOk(prop('boat', [style('boat_sail')])).props[0]).toMatchObject({
      model: 'boat',
      style: 'boat_sail',
    });
    // A stone bridge is a town prop, the wooden one has no style.
    expect(importOk(prop('bridge', [style('stone_base')])).props[0]?.style).toBe('stone_base');
    expect(importOk(prop('bridge', [])).props[0]?.style).toBeUndefined();
  });

  it('requires them on their models and forbids them elsewhere', () => {
    expect(issuesOf(prop('town_house', [storeys(1)]))).toEqual([
      'town_house needs a "style" string property (one of timber, plaster, stone_base, brick)',
    ]);
    expect(issuesOf(prop('shop_sign', [style('brick')]))).toEqual([
      expect.stringContaining('shop_sign needs a "style" string property'),
    ]);
    expect(issuesOf(prop('house', [style('brick')]))).toEqual([
      'property "style" "brick" is not allowed on "house"',
    ]);
    expect(issuesOf(prop('town_house', [style('brick'), storeys(4)]))).toEqual([
      'town_house needs an int property "storeys" 1–3',
    ]);
    expect(issuesOf(prop('inn', [storeys(3)]))).toEqual([
      'property "storeys" is only allowed on "town_house" props (got "inn")',
    ]);
  });
});
