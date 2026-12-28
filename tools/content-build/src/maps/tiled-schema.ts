/**
 * The subset of the Tiled JSON map format (.tmj, Tiled 1.10+) that RonnAge maps use. Shared
 * contract of tools/map-gen (writes it) and the importer in this folder (reads it); details in
 * docs/milestones/M2.md §4.2. Unknown Tiled keys are kept (loose objects), so files saved by the
 * Tiled editor validate too.
 */
import { z } from 'zod';

/** Map custom property with the edge of one tile in metres (must be MAP_CELL_SIZE_M = 0.5). */
export const TILED_CELL_SIZE_PROPERTY = 'cell_size_m';
/** Tileset tile custom property naming the ground type (one of GROUND_TYPES). */
export const TILED_GROUND_PROPERTY = 'ground';
/** M6.2: tileset tile custom property naming the biome of the optional `biome` layer (BIOMES). */
export const TILED_BIOME_PROPERTY = 'biome';
/**
 * M6.2 (docs/milestones/M6.2.md §3.2): optional tile layer of region biomes (one tile per 0.5 m
 * cell, tileset tiles carry the `biome` property). Not in TILED_LAYERS because it is optional.
 */
export const TILED_BIOME_LAYER = 'biome';

/**
 * H1 (ADR 0102): optional object layer of floors over the land (`map.floors`): rectangles of class `floor`, heights in metres over the
 * sea. Not in TILED_LAYERS because it is optional.
 */
export const TILED_FLOOR_LAYER = 'floors';
export const TILED_FLOOR_CLASS = 'floor';
export const TILED_FLOOR_PROPERTIES = {
  /** Float: height; of a ramp at its western or northern edge. */
  y: 'y_m',
  /** String `x` or `z` and float, always both: a ramp and its height at the opposite edge. */
  axis: 'ramp_axis',
  to: 'ramp_to_m',
  /** String: the room under a roof. */
  room: 'room',
} as const;

/** Layer names the importer looks for (each must exist exactly once). */
export const TILED_LAYERS = {
  /** Tile layer: every cell has a terrain tile whose `ground` property is the ground type. */
  ground: 'ground',
  /** Tile layer: any non-empty cell is blocked for movement. */
  collision: 'collision',
  /** Object layer: points of class `player_spawn`. */
  spawns: 'spawns',
  /** Object layer: rectangles of class `mob_area` with a unique snake_case name. */
  areas: 'areas',
  /** Object layer: points (or axis-aligned rectangles) whose class is a PROP_MODELS id. */
  props: 'props',
} as const;

/** Custom properties of prop objects (all optional except `label_key` on a `signpost`). */
export const TILED_PROP_PROPERTIES = {
  /** Clockwise degrees as seen in Tiled (y down); the importer converts to `rot = -deg * PI / 180`. */
  rotation: 'rotation_deg',
  scale: 'scale',
  width: 'width_m',
  depth: 'depth_m',
  height: 'height_m',
  /**
   * M4.2: string property, i18n key of a `signpost` board text (required there, forbidden on
   * every other model; the key must exist in every locale catalog).
   */
  label: 'label_key',
  /** M6.3: string property, one of `PROP_STYLES_OF[model]` (required there, forbidden elsewhere). */
  style: 'style',
  /** M6.3: int property 1–3, storeys of a `town_house` (required there, forbidden elsewhere). */
  storeys: 'storeys',
} as const;

/** Bits 29-31 of a gid are flip/rotation flags; mask them off before looking up the tile. */
export const TILED_GID_MASK = 0x1fffffff;

export const TiledPropertySchema = z.looseObject({
  name: z.string(),
  type: z.enum(['string', 'int', 'float', 'bool', 'color', 'file', 'object', 'class']).optional(),
  value: z.unknown(),
});
export type TiledProperty = z.output<typeof TiledPropertySchema>;

const Properties = z.array(TiledPropertySchema).optional();

export const TiledTileSchema = z.looseObject({
  id: z.number().int().nonnegative(),
  properties: Properties,
});

/** Only embedded tilesets are supported (an external `source` .tsx is reported as an issue). */
export const TiledTilesetSchema = z.looseObject({
  firstgid: z.number().int().positive(),
  name: z.string().optional(),
  source: z.string().optional(),
  tilecount: z.number().int().nonnegative().optional(),
  tilewidth: z.number().int().positive().optional(),
  tileheight: z.number().int().positive().optional(),
  columns: z.number().int().nonnegative().optional(),
  image: z.string().optional(),
  imagewidth: z.number().int().positive().optional(),
  imageheight: z.number().int().positive().optional(),
  tiles: z.array(TiledTileSchema).optional(),
});
export type TiledTileset = z.output<typeof TiledTilesetSchema>;

/**
 * Tile layer. `data` is either a plain gid array (encoding csv / absent) or a base64 string
 * (encoding base64, optionally zlib/gzip compressed: little-endian uint32 gids).
 */
export const TiledTileLayerSchema = z.looseObject({
  type: z.literal('tilelayer'),
  name: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  data: z.union([z.array(z.number().int().nonnegative()), z.string()]),
  encoding: z.enum(['csv', 'base64']).optional(),
  compression: z.enum(['', 'zlib', 'gzip', 'zstd']).optional(),
});
export type TiledTileLayer = z.output<typeof TiledTileLayerSchema>;

export const TiledObjectSchema = z.looseObject({
  id: z.number().int().nonnegative(),
  name: z.string().default(''),
  /** Class of the object (Tiled 1.10+ saves it as `type`, Tiled 1.9 as `class`). */
  type: z.string().optional(),
  class: z.string().optional(),
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative().default(0),
  height: z.number().nonnegative().default(0),
  rotation: z.number().default(0),
  point: z.boolean().optional(),
  properties: Properties,
});
export type TiledObject = z.output<typeof TiledObjectSchema>;

export const TiledObjectLayerSchema = z.looseObject({
  type: z.literal('objectgroup'),
  name: z.string(),
  objects: z.array(TiledObjectSchema),
});
export type TiledObjectLayer = z.output<typeof TiledObjectLayerSchema>;

/** Other layer kinds (image layers, groups) are allowed and ignored. */
export const TiledOtherLayerSchema = z.looseObject({
  type: z.enum(['imagelayer', 'group']),
  name: z.string(),
});

export const TiledLayerSchema = z.discriminatedUnion('type', [
  TiledTileLayerSchema,
  TiledObjectLayerSchema,
  TiledOtherLayerSchema,
]);
export type TiledLayer = z.output<typeof TiledLayerSchema>;

export const TiledMapSchema = z.looseObject({
  type: z.literal('map'),
  orientation: z.literal('orthogonal'),
  infinite: z.literal(false),
  /** Columns and rows of tiles (= navigation cells). */
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Pixel size of one tile in the editor (metres = pixels / tilewidth * cell_size_m). */
  tilewidth: z.number().int().positive(),
  tileheight: z.number().int().positive(),
  properties: Properties,
  tilesets: z.array(TiledTilesetSchema).min(1),
  layers: z.array(TiledLayerSchema),
});
export type TiledMap = z.output<typeof TiledMapSchema>;
