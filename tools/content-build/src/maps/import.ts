/**
 * Tiled map import (M2, docs/milestones/M2.md §4.3): a parsed .tmj document -> `ZoneMap`.
 * Pure apart from zlib/gzip decoding of tile layers.
 */
import { posix } from 'node:path';
import { gunzipSync, inflateSync } from 'node:zlib';
import {
  BIOME_CELL_SIZE_M,
  BIOMES,
  encodeBlockedRuns,
  encodeGroundRuns,
  GROUND_TYPES,
  type HeightField,
  I18nKey,
  MAP_CELL_SIZE_M,
  MapFloorSchema,
  OPTIONAL_PROP_STYLES_OF,
  PROP_MODELS,
  propStylesOf,
  SCENE_GROUND_CELL_SIZE_M,
  STOREYS_MODEL,
  ZoneMapSchema,
  type GroundType,
  type MapArea,
  type MapFloor,
  type MapProp,
  type MapSpawn,
  type PropModel,
  type PropStyle,
  type ZoneMap,
} from '@ronnage/content-schema';
import { formatPath, type ContentIssue } from '../issues';
import {
  TILED_BIOME_LAYER,
  TILED_BIOME_PROPERTY,
  TILED_CELL_SIZE_PROPERTY,
  TILED_FLOOR_CLASS,
  TILED_FLOOR_LAYER,
  TILED_FLOOR_PROPERTIES,
  TILED_GID_MASK,
  TILED_GROUND_PROPERTY,
  TILED_LAYERS,
  TILED_PROP_PROPERTIES,
  TiledMapSchema,
  type TiledMap,
  type TiledObject,
  type TiledObjectLayer,
  type TiledProperty,
  type TiledTileLayer,
} from './tiled-schema';

/** A map prop's i18n key with the Tiled object path (`objects.<id>`) for issues (M4.2). */
export interface MapLabelRef {
  path: string;
  key: string;
}

export type MapImportResult =
  | {
      ok: true;
      map: ZoneMap;
      /** Every `label_key` of the props (signposts), checked against the catalogs by checkContent. */
      labels: MapLabelRef[];
    }
  | { ok: false; issues: ContentIssue[] };

const SNAKE_NAME = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const PLAYER_SPAWN_CLASS = 'player_spawn';
const MOB_AREA_CLASS = 'mob_area';
const GROUND_INDEX = new Map<string, number>(GROUND_TYPES.map((type, index) => [type, index]));
const WATER_INDEX = GROUND_TYPES.indexOf('water');
const FORD_INDEX = GROUND_TYPES.indexOf('ford');
/**
 * M6.2 §3.5: grounds that must be blocked (besides water) and crossings that must be walkable. M4.17: the
 * glowing cracks (`ember`) no longer, one walks over them (docs/milestones/M4.17.md §W3).
 */
const ALWAYS_BLOCKED_GROUNDS = ['snow'] as const;
const ALWAYS_WALKABLE_GROUNDS = ['boardwalk'] as const;
const BIOME_INDEX = new Map<string, number>(BIOMES.map((biome, index) => [biome, index]));
/** M6.2 §3.6: the only prop model allowed outside the zone (backdrop waterfalls). */
const OUTSIDE_PROP_MODEL: PropModel = 'waterfall';
/** Prop model that carries a translated board text (`label_key`, M4.2). */
const LABELLED_MODEL: PropModel = 'signpost';
const PROP_MODEL_SET = new Set<string>(PROP_MODELS);

/** Rounds to 1 mm (and turns -0 into 0) so the compiled bundle stays deterministic. */
export const roundMm = (value: number): number => Math.round(value * 1000) / 1000 || 0;

/** M6.2: extra inputs of a map besides its .tmj. */
export interface MapImportExtras {
  /** Decoded `<name>.height.png` (content-build `readHeightPng`); absent = flat map. */
  height?: HeightField;
}

/**
 * Validates a parsed .tmj document (`TiledMapSchema`) and compiles it.
 * @param data parsed JSON of the file
 * @param file path relative to the content dir (e.g. `maps/greenhollow.tmj`) for issues
 * @param mapId `map.<file stem>`
 * @param extras M6.2: the height field of the map (optional)
 */
export function importTiledMap(
  data: unknown,
  file: string,
  mapId: string,
  extras: MapImportExtras = {},
): MapImportResult {
  const issues: ContentIssue[] = [];
  const issue = (path: string | undefined, message: string) =>
    issues.push(path === undefined ? { file, message } : { file, path, message });

  const parsed = TiledMapSchema.safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((zodIssue) => {
        const path = formatPath(zodIssue.path);
        return path === undefined
          ? { file, message: zodIssue.message }
          : { file, path, message: zodIssue.message };
      }),
    };
  }
  const map = parsed.data;
  const cols = map.width;
  const rows = map.height;

  // --- map properties ---------------------------------------------------------------------
  const cellSize = propertyValue(map.properties, TILED_CELL_SIZE_PROPERTY);
  if (cellSize !== MAP_CELL_SIZE_M) {
    issue(
      'properties',
      `map property "${TILED_CELL_SIZE_PROPERTY}" must be ${MAP_CELL_SIZE_M} (got ${JSON.stringify(cellSize ?? null)})`,
    );
  }
  if (cols % 2 !== 0 || rows % 2 !== 0) {
    issue(
      undefined,
      `map size ${cols}x${rows} tiles must be even (zones are whole metres, ground grid is 1 m)`,
    );
  }
  /** Metres per Tiled pixel (objects are positioned in pixels). */
  const pxToM = MAP_CELL_SIZE_M / map.tilewidth;
  if (map.tilewidth !== map.tileheight) {
    issue(
      undefined,
      `tiles must be square (tilewidth ${map.tilewidth} != tileheight ${map.tileheight})`,
    );
  }
  const widthM = cols * MAP_CELL_SIZE_M;
  const depthM = rows * MAP_CELL_SIZE_M;

  // --- tilesets -----------------------------------------------------------------------------
  const groundByGid = new Map<number, number>();
  const biomeByGid = new Map<number, number>();
  map.tilesets.forEach((tileset, t) => {
    if (tileset.source !== undefined) {
      issue(
        `tilesets.${t}`,
        `external tileset "${tileset.source}" is not supported (embed it in the map)`,
      );
      return;
    }
    (tileset.tiles ?? []).forEach((tile, i) => {
      const biome = propertyValue(tile.properties, TILED_BIOME_PROPERTY);
      if (biome !== undefined) {
        const index = typeof biome === 'string' ? BIOME_INDEX.get(biome) : undefined;
        if (index === undefined) {
          issue(
            `tilesets.${t}.tiles.${i}`,
            `unknown biome ${JSON.stringify(biome)} (expected one of ${BIOMES.join(', ')})`,
          );
        } else {
          biomeByGid.set(tileset.firstgid + tile.id, index);
        }
      }
      const ground = propertyValue(tile.properties, TILED_GROUND_PROPERTY);
      if (ground === undefined) return;
      const index = typeof ground === 'string' ? GROUND_INDEX.get(ground) : undefined;
      if (index === undefined) {
        issue(
          `tilesets.${t}.tiles.${i}`,
          `unknown ground type ${JSON.stringify(ground)} (expected one of ${GROUND_TYPES.join(', ')})`,
        );
        return;
      }
      groundByGid.set(tileset.firstgid + tile.id, index);
    });
  });

  // --- layers ---------------------------------------------------------------------------
  const groundLayer = findLayer(map, TILED_LAYERS.ground, 'tilelayer', issue);
  const collisionLayer = findLayer(map, TILED_LAYERS.collision, 'tilelayer', issue);
  const spawnLayer = findLayer(map, TILED_LAYERS.spawns, 'objectgroup', issue);
  const areaLayer = findLayer(map, TILED_LAYERS.areas, 'objectgroup', issue);
  const propLayer = findLayer(map, TILED_LAYERS.props, 'objectgroup', issue);

  // M6.2: optional biome layer.
  const biomeLayers = map.layers.filter((layer) => layer.name === TILED_BIOME_LAYER);
  let biomeLayer: TiledTileLayer | undefined;
  if (biomeLayers.length > 1) {
    issue(`layers.${TILED_BIOME_LAYER}`, `duplicate layer "${TILED_BIOME_LAYER}"`);
  } else if (biomeLayers[0] && biomeLayers[0].type !== 'tilelayer') {
    issue(`layers.${TILED_BIOME_LAYER}`, `layer "${TILED_BIOME_LAYER}" must be a tilelayer`);
  } else if (biomeLayers[0]) {
    biomeLayer = biomeLayers[0];
  }
  const biomeGids = biomeLayer && decodeLayer(biomeLayer, cols, rows, issue);
  if (
    biomeLayer &&
    ((cols * MAP_CELL_SIZE_M) % BIOME_CELL_SIZE_M !== 0 ||
      (rows * MAP_CELL_SIZE_M) % BIOME_CELL_SIZE_M !== 0)
  ) {
    issue(
      `layers.${TILED_BIOME_LAYER}`,
      `a biome layer needs a map size that is a multiple of ${BIOME_CELL_SIZE_M} m`,
    );
  }

  const groundGids = groundLayer && decodeLayer(groundLayer, cols, rows, issue);
  const collisionGids = collisionLayer && decodeLayer(collisionLayer, cols, rows, issue);

  // Ground type index per tile.
  const ground = new Uint8Array(cols * rows);
  if (groundGids) {
    const empty = new CellCounter();
    const unknown = new CellCounter();
    for (let i = 0; i < groundGids.length; i++) {
      const gid = (groundGids[i] as number) & TILED_GID_MASK;
      if (gid === 0) {
        empty.add(i);
        continue;
      }
      const index = groundByGid.get(gid);
      if (index === undefined) {
        unknown.add(i, gid);
        continue;
      }
      ground[i] = index;
    }
    empty.report(cols, (summary) =>
      issue(`layers.${TILED_LAYERS.ground}`, `empty ground ${summary}`),
    );
    unknown.report(cols, (summary) =>
      issue(
        `layers.${TILED_LAYERS.ground}`,
        `gid without a terrain tile (no "${TILED_GROUND_PROPERTY}" property) ${summary}`,
      ),
    );
  }

  const blocked = new Uint8Array(cols * rows);
  if (collisionGids) {
    for (let i = 0; i < collisionGids.length; i++) {
      if (((collisionGids[i] as number) & TILED_GID_MASK) !== 0) blocked[i] = 1;
    }
  }
  if (groundGids && collisionGids) {
    const openWater = new CellCounter();
    for (let i = 0; i < ground.length; i++) {
      if (ground[i] === WATER_INDEX && blocked[i] === 0) openWater.add(i);
    }
    openWater.report(cols, (summary) =>
      issue(
        `layers.${TILED_LAYERS.collision}`,
        `water cell not blocked ${summary} (paint the collision layer; use ground "bridge" or "ford" for crossings)`,
      ),
    );
    // M4.2: a ford is a crossing, so it must be walkable.
    const blockedFord = new CellCounter();
    for (let i = 0; i < ground.length; i++) {
      if (ground[i] === FORD_INDEX && blocked[i] !== 0) blockedFord.add(i);
    }
    blockedFord.report(cols, (summary) =>
      issue(
        `layers.${TILED_LAYERS.collision}`,
        `ford cell blocked ${summary} (a ford is a walkable crossing; clear the collision layer there)`,
      ),
    );
    // M6.2 §3.5: snow peaks are always blocked, boardwalks always walkable.
    for (const kind of ALWAYS_BLOCKED_GROUNDS) {
      const index = GROUND_TYPES.indexOf(kind);
      const open = new CellCounter();
      for (let i = 0; i < ground.length; i++) {
        if (ground[i] === index && blocked[i] === 0) open.add(i);
      }
      open.report(cols, (summary) =>
        issue(`layers.${TILED_LAYERS.collision}`, `${kind} cell not blocked ${summary}`),
      );
    }
    for (const kind of ALWAYS_WALKABLE_GROUNDS) {
      const index = GROUND_TYPES.indexOf(kind);
      const closed = new CellCounter();
      for (let i = 0; i < ground.length; i++) {
        if (ground[i] === index && blocked[i] !== 0) closed.add(i);
      }
      closed.report(cols, (summary) =>
        issue(
          `layers.${TILED_LAYERS.collision}`,
          `${kind} cell blocked ${summary} (a ${kind} is a walkable crossing)`,
        ),
      );
    }
  }

  const biome = new Uint8Array(biomeGids ? cols * rows : 0);
  if (biomeGids) {
    const unknown = new CellCounter();
    for (let i = 0; i < biomeGids.length; i++) {
      const gid = (biomeGids[i] as number) & TILED_GID_MASK;
      const index = biomeByGid.get(gid);
      if (index === undefined) {
        unknown.add(i, gid);
        continue;
      }
      biome[i] = index;
    }
    unknown.report(cols, (summary) =>
      issue(
        `layers.${TILED_BIOME_LAYER}`,
        `cell without a biome tile (no "${TILED_BIOME_PROPERTY}" property) ${summary}`,
      ),
    );
  }

  // --- objects ----------------------------------------------------------------------------
  const inside = (x: number, z: number) => x >= 0 && x <= widthM && z >= 0 && z <= depthM;
  const objectPath = (object: TiledObject) => `objects.${object.id}`;

  const spawns: MapSpawn[] = [];
  for (const object of spawnLayer?.objects ?? []) {
    const kind = objectClass(object);
    if (kind !== PLAYER_SPAWN_CLASS) {
      issue(objectPath(object), `unknown spawn class "${kind}" (expected "${PLAYER_SPAWN_CLASS}")`);
      continue;
    }
    const x = roundMm(object.x * pxToM);
    const z = roundMm(object.y * pxToM);
    if (!inside(x, z)) {
      issue(
        objectPath(object),
        `spawn (${x}, ${z}) lies outside the map (${widthM} x ${depthM} m)`,
      );
      continue;
    }
    spawns.push({ kind: PLAYER_SPAWN_CLASS, name: object.name, x, z });
  }
  if (spawnLayer && !spawns.some((spawn) => spawn.kind === PLAYER_SPAWN_CLASS)) {
    issue(`layers.${TILED_LAYERS.spawns}`, `map has no "${PLAYER_SPAWN_CLASS}" object`);
  }

  const areas: MapArea[] = [];
  const areaNames = new Set<string>();
  for (const object of areaLayer?.objects ?? []) {
    const at = objectPath(object);
    const kind = objectClass(object);
    if (kind !== MOB_AREA_CLASS) {
      issue(at, `unknown area class "${kind}" (expected "${MOB_AREA_CLASS}")`);
      continue;
    }
    if (!SNAKE_NAME.test(object.name)) {
      issue(at, `area name "${object.name}" must be snake_case`);
      continue;
    }
    if (areaNames.has(object.name)) {
      issue(at, `duplicate area name "${object.name}"`);
      continue;
    }
    areaNames.add(object.name);
    if (object.rotation !== 0) {
      issue(at, `area "${object.name}" must not be rotated`);
      continue;
    }
    const x = roundMm(object.x * pxToM);
    const z = roundMm(object.y * pxToM);
    const width = roundMm(object.width * pxToM);
    const depth = roundMm(object.height * pxToM);
    if (object.point === true || width <= 0 || depth <= 0) {
      issue(at, `area "${object.name}" must be a rectangle with a positive size`);
      continue;
    }
    if (!inside(x, z) || !inside(x + width, z + depth)) {
      issue(at, `area "${object.name}" lies (partly) outside the map (${widthM} x ${depthM} m)`);
      continue;
    }
    areas.push({ kind: MOB_AREA_CLASS, name: object.name, x, z, width, depth });
  }

  const props: MapProp[] = [];
  const labels: MapLabelRef[] = [];
  for (const object of propLayer?.objects ?? []) {
    const prop = convertProp(object, pxToM, objectPath(object), issue);
    if (!prop) continue;
    // M6.2 §3.6: only backdrop waterfalls may stand outside the zone.
    if (!inside(prop.x, prop.z) && prop.model !== OUTSIDE_PROP_MODEL) {
      issue(
        objectPath(object),
        `prop outside the zone: (${prop.x}, ${prop.z}) lies outside the map (only "${OUTSIDE_PROP_MODEL}" may)`,
      );
      continue;
    }
    props.push(prop);
    if (prop.label_key !== undefined)
      labels.push({ path: objectPath(object), key: prop.label_key });
  }

  // H1: optional layer of floors over the land.
  const floorLayer = map.layers.some(({ name }) => name === TILED_FLOOR_LAYER)
    ? findLayer(map, TILED_FLOOR_LAYER, 'objectgroup', issue)
    : undefined;
  const floors = (floorLayer?.objects ?? []).flatMap((object) => {
    const floor = convertFloor(object, pxToM);
    if (typeof floor !== 'string') return [floor];
    issue(objectPath(object), floor);
    return [];
  });

  if (issues.length > 0) return { ok: false, issues };

  // --- compile ------------------------------------------------------------------------------
  const groundCols = Math.round(widthM / SCENE_GROUND_CELL_SIZE_M);
  const groundRows = Math.round(depthM / SCENE_GROUND_CELL_SIZE_M);
  const step = Math.round(SCENE_GROUND_CELL_SIZE_M / MAP_CELL_SIZE_M);
  const groundCells = new Uint8Array(groundCols * groundRows);
  for (let r = 0; r < groundRows; r++) {
    for (let c = 0; c < groundCols; c++) {
      groundCells[r * groundCols + c] = ground[r * step * cols + c * step] as number;
    }
  }

  let biomeGrid: object | undefined;
  if (biomeGids) {
    const bStep = Math.round(BIOME_CELL_SIZE_M / MAP_CELL_SIZE_M);
    const bCols = Math.round(widthM / BIOME_CELL_SIZE_M);
    const bRows = Math.round(depthM / BIOME_CELL_SIZE_M);
    const cells = new Uint8Array(bCols * bRows);
    for (let r = 0; r < bRows; r++) {
      for (let c = 0; c < bCols; c++) {
        cells[r * bCols + c] = biome[r * bStep * cols + c * bStep] as number;
      }
    }
    biomeGrid = {
      cell_size_m: BIOME_CELL_SIZE_M,
      cols: bCols,
      rows: bRows,
      palette: [...BIOMES],
      runs: encodeGroundRuns(cells),
    };
  }

  const compiled = ZoneMapSchema.safeParse({
    id: mapId,
    source: posix.basename(file),
    width_m: widthM,
    depth_m: depthM,
    nav: {
      cell_size_m: MAP_CELL_SIZE_M,
      cols,
      rows,
      blocked_runs: encodeBlockedRuns(blocked),
    },
    ground: {
      cell_size_m: SCENE_GROUND_CELL_SIZE_M,
      cols: groundCols,
      rows: groundRows,
      palette: [...GROUND_TYPES],
      runs: encodeGroundRuns(groundCells),
    },
    spawns,
    areas,
    props,
    ...(extras.height ? { height: extras.height } : {}),
    ...(biomeGrid ? { biome: biomeGrid } : {}),
    ...(floors.length > 0 ? { floors } : {}),
  });
  if (!compiled.success) {
    return {
      ok: false,
      issues: compiled.error.issues.map((zodIssue) => ({
        file,
        path: formatPath(['compiled', ...zodIssue.path]),
        message: zodIssue.message,
      })),
    };
  }
  return { ok: true, map: compiled.data, labels };
}

// --- helpers --------------------------------------------------------------------------------

type IssueFn = (path: string | undefined, message: string) => void;

function propertyValue(properties: readonly TiledProperty[] | undefined, name: string): unknown {
  return properties?.find((property) => property.name === name)?.value;
}

function objectClass(object: TiledObject): string {
  return object.type ?? object.class ?? '';
}

function findLayer(
  map: TiledMap,
  name: string,
  type: 'tilelayer',
  issue: IssueFn,
): TiledTileLayer | undefined;
function findLayer(
  map: TiledMap,
  name: string,
  type: 'objectgroup',
  issue: IssueFn,
): TiledObjectLayer | undefined;
function findLayer(
  map: TiledMap,
  name: string,
  type: 'tilelayer' | 'objectgroup',
  issue: IssueFn,
): TiledTileLayer | TiledObjectLayer | undefined {
  const matches = map.layers.filter((layer) => layer.name === name);
  if (matches.length === 0) {
    issue(`layers.${name}`, `missing ${type === 'tilelayer' ? 'tile' : 'object'} layer "${name}"`);
    return undefined;
  }
  if (matches.length > 1) {
    issue(`layers.${name}`, `duplicate layer "${name}" (${matches.length} layers with this name)`);
    return undefined;
  }
  const layer = matches[0];
  if (layer?.type !== type) {
    issue(`layers.${name}`, `layer "${name}" must be a ${type} (got ${layer?.type})`);
    return undefined;
  }
  return layer;
}

/** Decodes the gids of a tile layer (csv array, csv string, or base64 with zlib/gzip/none). */
function decodeLayer(
  layer: TiledTileLayer,
  cols: number,
  rows: number,
  issue: IssueFn,
): Uint32Array | undefined {
  const at = `layers.${layer.name}`;
  if (layer.width !== cols || layer.height !== rows) {
    issue(
      at,
      `layer size ${layer.width}x${layer.height} differs from the map size ${cols}x${rows}`,
    );
    return undefined;
  }
  const expected = cols * rows;
  let gids: Uint32Array;
  if (Array.isArray(layer.data)) {
    gids = Uint32Array.from(layer.data);
  } else if (layer.encoding === 'base64') {
    let bytes: Buffer = Buffer.from(layer.data, 'base64');
    try {
      switch (layer.compression ?? '') {
        case 'zlib':
          bytes = inflateSync(bytes);
          break;
        case 'gzip':
          bytes = gunzipSync(bytes);
          break;
        case 'zstd':
          issue(at, 'zstd compression is not supported (use zlib, gzip or csv)');
          return undefined;
        default:
          break;
      }
    } catch (error) {
      issue(
        at,
        `cannot decompress tile data: ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
    if (bytes.length !== expected * 4) {
      issue(at, `tile data has ${bytes.length / 4} gids, expected ${expected}`);
      return undefined;
    }
    gids = new Uint32Array(expected);
    for (let i = 0; i < expected; i++) gids[i] = bytes.readUInt32LE(i * 4);
  } else {
    // csv as a string (Tiled writes an array, but accept "1,2,3" too).
    const values = layer.data
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== '');
    if (!values.every((value) => /^\d+$/.test(value))) {
      issue(at, 'csv tile data must contain non-negative integers only');
      return undefined;
    }
    gids = Uint32Array.from(values.map(Number));
  }
  if (gids.length !== expected) {
    issue(at, `tile data has ${gids.length} gids, expected ${expected}`);
    return undefined;
  }
  return gids;
}

/** One rectangle of the layer `floors`, or what is wrong with it (heights and rooms: `MapFloorSchema`). */
function convertFloor(object: TiledObject, pxToM: number): MapFloor | string {
  if (objectClass(object) !== TILED_FLOOR_CLASS)
    return `unknown class "${objectClass(object)}" (expected "${TILED_FLOOR_CLASS}")`;
  if (object.rotation !== 0 || object.point === true) return 'a floor is an unturned rectangle';
  const value = (key: keyof typeof TILED_FLOOR_PROPERTIES) =>
    propertyValue(object.properties, TILED_FLOOR_PROPERTIES[key]);
  const [y, axis, to, room] = [value('y'), value('axis'), value('to'), value('room')];
  if ((axis === undefined) !== (to === undefined))
    return `a ramp needs both "${TILED_FLOOR_PROPERTIES.axis}" and "${TILED_FLOOR_PROPERTIES.to}"`;
  const floor = MapFloorSchema.safeParse({
    x: roundMm(object.x * pxToM),
    z: roundMm(object.y * pxToM),
    width: roundMm(object.width * pxToM),
    depth: roundMm(object.height * pxToM),
    y,
    ...(axis === undefined ? {} : { ramp: { axis, to } }),
    ...(room === undefined ? {} : { room }),
  });
  if (floor.success) return floor.data;
  return floor.error.issues
    .map(({ path, message }) => `floor ${formatPath(path) ?? ''}: ${message}`)
    .join('; ');
}

const optionalStyles = (model: string): readonly unknown[] =>
  (OPTIONAL_PROP_STYLES_OF as Partial<Record<string, readonly unknown[]>>)[model] ?? [];

function convertProp(
  object: TiledObject,
  pxToM: number,
  at: string,
  issue: IssueFn,
): MapProp | undefined {
  const model = objectClass(object);
  if (!PROP_MODEL_SET.has(model)) {
    issue(at, `unknown prop model "${model}" (expected one of ${PROP_MODELS.join(', ')})`);
    return undefined;
  }
  if (object.rotation !== 0) {
    issue(
      at,
      `prop must not be rotated in Tiled; use the "${TILED_PROP_PROPERTIES.rotation}" property`,
    );
    return undefined;
  }
  const numeric = (name: string): number | undefined | null => {
    const value = propertyValue(object.properties, name);
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      issue(at, `property "${name}" must be a number`);
      return null;
    }
    return value;
  };
  const rotationDeg = numeric(TILED_PROP_PROPERTIES.rotation);
  const scale = numeric(TILED_PROP_PROPERTIES.scale);
  let width = numeric(TILED_PROP_PROPERTIES.width);
  let depth = numeric(TILED_PROP_PROPERTIES.depth);
  const height = numeric(TILED_PROP_PROPERTIES.height);
  if ([rotationDeg, scale, width, depth, height].includes(null)) return undefined;

  // M4.2: board text of a signpost (required there, forbidden on every other model).
  const label = propertyValue(object.properties, TILED_PROP_PROPERTIES.label);
  if (model === LABELLED_MODEL) {
    if (label === undefined) {
      issue(at, `${LABELLED_MODEL} needs a "${TILED_PROP_PROPERTIES.label}" string property`);
      return undefined;
    }
    if (typeof label !== 'string') {
      issue(at, `property "${TILED_PROP_PROPERTIES.label}" must be a string`);
      return undefined;
    }
    if (!I18nKey.safeParse(label).success) {
      issue(
        at,
        `property "${TILED_PROP_PROPERTIES.label}" "${label}" is not an i18n key (dotted snake_case, e.g. "sign.to_town")`,
      );
      return undefined;
    }
  } else if (label !== undefined) {
    issue(
      at,
      `property "${TILED_PROP_PROPERTIES.label}" is only allowed on "${LABELLED_MODEL}" props (got "${model}")`,
    );
    return undefined;
  }

  // M6.3 (docs/milestones/M6.3.md §3.1): look and storeys of town props.
  const style = propertyValue(object.properties, TILED_PROP_PROPERTIES.style);
  const styles = propStylesOf(model as PropModel);
  if (styles.length > 0) {
    if (typeof style !== 'string' || !(styles as readonly string[]).includes(style)) {
      issue(
        at,
        `${model} needs a "${TILED_PROP_PROPERTIES.style}" string property (one of ${styles.join(', ')})`,
      );
      return undefined;
    }
  } else if (style !== undefined && !optionalStyles(model).includes(style)) {
    issue(
      at,
      `property "${TILED_PROP_PROPERTIES.style}" ${JSON.stringify(style)} is not allowed on "${model}"`,
    );
    return undefined;
  }
  const storeys = propertyValue(object.properties, TILED_PROP_PROPERTIES.storeys);
  if (model === STOREYS_MODEL) {
    if (typeof storeys !== 'number' || !Number.isInteger(storeys) || storeys < 1 || storeys > 3) {
      issue(at, `${STOREYS_MODEL} needs an int property "${TILED_PROP_PROPERTIES.storeys}" 1–3`);
      return undefined;
    }
  } else if (storeys !== undefined) {
    issue(
      at,
      `property "${TILED_PROP_PROPERTIES.storeys}" is only allowed on "${STOREYS_MODEL}" props (got "${model}")`,
    );
    return undefined;
  }

  const isRect = object.point !== true && object.width > 0 && object.height > 0;
  let x = object.x * pxToM;
  let z = object.y * pxToM;
  if (isRect) {
    const rectWidth = object.width * pxToM;
    const rectDepth = object.height * pxToM;
    x += rectWidth / 2;
    z += rectDepth / 2;
    width ??= rectWidth;
    depth ??= rectDepth;
  }
  for (const [name, value] of [
    [TILED_PROP_PROPERTIES.scale, scale],
    [TILED_PROP_PROPERTIES.width, width],
    [TILED_PROP_PROPERTIES.depth, depth],
    [TILED_PROP_PROPERTIES.height, height],
  ] as const) {
    if (value !== undefined && value !== null && value <= 0) {
      issue(at, `property "${name}" must be > 0`);
      return undefined;
    }
  }

  const prop: MapProp = {
    model: model as PropModel,
    x: roundMm(x),
    z: roundMm(z),
    rot: roundMm(-((rotationDeg ?? 0) * Math.PI) / 180),
    scale: roundMm(scale ?? 1),
  };
  if (width !== undefined && width !== null) prop.width = roundMm(width);
  if (depth !== undefined && depth !== null) prop.depth = roundMm(depth);
  if (height !== undefined && height !== null) prop.height = roundMm(height);
  if (typeof label === 'string') prop.label_key = label;
  if (typeof style === 'string') prop.style = style as PropStyle;
  if (typeof storeys === 'number') prop.storeys = storeys;
  return prop;
}

/** Collects cells with the same problem so a map reports one issue per kind, not thousands. */
class CellCounter {
  private count = 0;
  private first = -1;
  private firstValue: number | undefined;

  add(index: number, value?: number): void {
    if (this.count === 0) {
      this.first = index;
      this.firstValue = value;
    }
    this.count++;
  }

  report(cols: number, emit: (summary: string) => void): void {
    if (this.count === 0) return;
    const col = this.first % cols;
    const row = Math.floor(this.first / cols);
    const value = this.firstValue === undefined ? '' : ` (gid ${this.firstValue})`;
    emit(
      `in ${this.count} cell(s), first at col ${col}, row ${row} = (${col * MAP_CELL_SIZE_M}, ${row * MAP_CELL_SIZE_M}) m${value}`,
    );
  }
}

/** The ground type of a tile index of a compiled map's palette (helper for tools and tests). */
export function groundTypeAt(map: ZoneMap, x: number, z: number): GroundType | undefined {
  const { ground } = map;
  const c = Math.floor(x / ground.cell_size_m);
  const r = Math.floor(z / ground.cell_size_m);
  if (c < 0 || r < 0 || c >= ground.cols || r >= ground.rows) return undefined;
  let index = r * ground.cols + c;
  for (let i = 0; i + 1 < ground.runs.length; i += 2) {
    const run = ground.runs[i] as number;
    if (index < run) return ground.palette[ground.runs[i + 1] as number];
    index -= run;
  }
  return undefined;
}
