/**
 * M6.2 "Větší svět" (docs/milestones/M6.2.md §4, ADR 0038–0040): content contracts of the big open
 * zone. Waystones (`cestovní kameny`), respawn points, discoverable areas and vistas, the world
 * rules in `balance.world`, mob dormancy in `balance.ai.dormancy`, region biomes and the client
 * height field of compiled maps.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; additive changes only through the integrator.
 * Imported by schemas.ts / maps.ts (this file imports only ./common, so there is no cycle).
 */
import { z } from 'zod';
import { I18nKey, NonNegative, NonNegativeInt, Positive, PositiveInt, Vec2 } from './common';

const SNAKE_ID = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

/**
 * M6.2 limits of world references. They equal the protocol `TRAVEL_LIMITS` (content-build tests
 * keep them in step; protocol does not depend on content-schema): the sim's trusted command schemas
 * use them, and content-build keeps every zone within `maxDiscoverablesPerZone` (waystones, and
 * areas with `discover` or `vista`), so a `discoveries` list always fits the wire.
 */
export const WORLD_LIMITS = {
  /** Longest waystone / respawn point / area reference id (= `TRAVEL_LIMITS.maxWaystoneIdLength`). */
  maxRefIdLength: 32,
  /** Most waystones, and most discoverable areas, per zone (= `TRAVEL_LIMITS.maxDiscoveries`). */
  maxDiscoverablesPerZone: 256,
} as const;

/** snake_case id, at most `WORLD_LIMITS.maxRefIdLength` characters. */
export const WorldRefId = z
  .string()
  .max(WORLD_LIMITS.maxRefIdLength)
  .regex(SNAKE_ID, 'must be snake_case');

// --- waystones and respawn points (zone YAML) ------------------------------------------------------

/**
 * A waystone of a zone (`zone.waystones[]`). A living player character within
 * `balance.world.waystone_discover_radius_m` discovers it (sim module `discovery`, stored in DB
 * table `character_discovery`); standing within `waystone_use_radius_m` of a discovered stone it
 * may travel to any other discovered stone of the zone (sim module `travel`).
 *
 * content-build checks (M6.2 §4.6): unique ids; `name_key` exists; a `waystone` prop of the map
 * lies within 1 m of (x, z); every cell within 4 m is walkable; the stone is reachable from the
 * zone spawn; at least one stone of a zone with stones has `known_by_default: true`.
 */
export const WaystoneSchema = z.strictObject({
  /** snake_case id, unique in the zone (`lipovec`, `rakosna`); DB `character_discovery.ref_id`. */
  id: WorldRefId,
  /** `waystone.<id>.name` by convention. */
  name_key: I18nKey,
  /** Centre of the stone (metres). */
  x: z.number(),
  z: z.number(),
  /** Known to every character without discovering it (Lipovec). Never stored in the DB. */
  known_by_default: z.boolean().default(false),
});
export type Waystone = z.output<typeof WaystoneSchema>;

/**
 * A place a dead character may return to (`zone.respawn_points[]`, M6.2 §6.5). `respawn` moves
 * the character to the respawn point nearest to where it died among those whose `waystone` it
 * has discovered (a `known_by_default` stone is always discovered). Without respawn points the
 * zone `spawn_point` is used (M3 behaviour).
 */
export const RespawnPointSchema = z.strictObject({
  id: WorldRefId,
  /** Id of a `town` area of the same zone that contains `point` (content-build). */
  area: WorldRefId,
  /** Where the character appears (walkable, content-build). */
  point: Vec2,
  /** Id of a waystone of the same zone that unlocks this point. */
  waystone: WorldRefId,
});
export type RespawnPoint = z.output<typeof RespawnPointSchema>;

// --- discoverable areas -----------------------------------------------------------------------------

/**
 * `ZoneArea.discover` (M6.2 §8): the first time a living character enters the area it discovers
 * it once: `xp` experience (`progression.grantXp`, 0 allowed), a toast and a journal line. Stored
 * in `character_discovery` with kind `landmark` and the area id.
 */
export const AreaDiscoverSchema = z.strictObject({ xp: NonNegativeInt });
export type AreaDiscover = z.output<typeof AreaDiscoverSchema>;

/**
 * `ZoneArea.vista` (M6.2 §8): a viewpoint. On the first discovery the client pulls the camera back
 * for a few seconds along this view (client only; the discovery itself is a `landmark` like
 * `discover`, with 0 XP unless the area has `discover` too).
 */
export const AreaVistaSchema = z.strictObject({
  /** Camera yaw in degrees (heading convention: 0 = looking towards +z, 90 = towards +x). */
  yaw_deg: z.number().min(0).max(360),
  /** Camera tilt in degrees above the horizon (CameraRig limits 20–89). */
  tilt_deg: z.number().min(20).max(89),
  /** Camera distance from the character during the vista (m). */
  distance_m: Positive.max(200),
});
export type AreaVista = z.output<typeof AreaVistaSchema>;

// --- balance.world and balance.ai.dormancy -----------------------------------------------------------

/**
 * `balance.world` (M6.2 §6): waystones and discoveries. Optional in `BalanceSchema`: without it
 * discovery and travel are off (content-build refuses zones with `waystones` then).
 */
export const WorldRulesSchema = z
  .strictObject({
    /** A living character within this distance of a stone discovers it (m). */
    waystone_discover_radius_m: Positive,
    /** Travel starts only within this distance of a discovered stone (m, <= discover radius). */
    waystone_use_radius_m: Positive,
    /** Channel time before the jump (s); own movement, attack, skill, damage or death interrupt it. */
    waystone_channel_s: NonNegative,
    /** Cooldown after a completed jump (s, not persisted). */
    waystone_cooldown_s: NonNegative,
    /** Price of one jump in gold; 0 = free (> 0 is reserved: it needs an inventory ledger flow). */
    waystone_fee_gold: z.literal(0),
    /** The character lands on a walkable cell in this ring around the target stone (m). */
    waystone_arrival_ring_m: z
      .strictObject({ min: NonNegative, max: Positive })
      .refine((r) => r.min < r.max, { error: 'min must be < max', path: ['max'] }),
    /** Discovery checks (stones and areas) run every this many ticks. */
    discovery_check_interval_ticks: PositiveInt,
  })
  .refine((rules) => rules.waystone_use_radius_m <= rules.waystone_discover_radius_m, {
    error: 'waystone_use_radius_m must be <= waystone_discover_radius_m',
    path: ['waystone_use_radius_m'],
  });
export type WorldRules = z.output<typeof WorldRulesSchema>;

/**
 * `balance.ai.dormancy` (M6.2 §7.2, optional; absent = every mob thinks every
 * `think_interval_ms`). An idle mob (not engaged, returning, fleeing or marching) with no living
 * player within `radius_m` (Chebyshev, by AOI cells) skips its decision and thinks again after
 * `think_interval_ms`. No rng is drawn for a skipped decision.
 */
export const AiDormancySchema = z.strictObject({
  radius_m: Positive,
  think_interval_ms: PositiveInt,
});
export type AiDormancy = z.output<typeof AiDormancySchema>;

// --- biomes and the client height field (compiled maps) ---------------------------------------------

/**
 * M6.2 regions as map biomes (Tiled tile layer `biome`, M6.2 §3.4). Order = tileset tile ids:
 * append only. The client picks scatter presets, mood and particles by biome; the server ignores
 * biomes. `valley` = the M4 map window (0–256 m), drawn exactly as before.
 * M6.3 appends the three regions of the southern coast (z ≥ 1024 m); `salt_flats` and `crow_cliffs`
 * belong to release R2 (their land is blocked mountain in R1). P1 appends `tide_flats`, the bottom of the sea south of them.
 */
export const BIOMES = [
  'valley',
  'glades',
  'heath',
  'lake',
  'marsh',
  'dusk_forest',
  'alder_wood',
  'highland',
  'barrow_vale',
  'ash_waste',
  // --- M6.3 ---
  'harbor_vale',
  'salt_flats',
  'crow_cliffs',
  // --- P1 (T1.md) ---
  'tide_flats',
] as const;
export const BiomeSchema = z.enum(BIOMES);
export type Biome = z.output<typeof BiomeSchema>;

/** Edge of one cell of the compiled biome grid (`ZoneMap.biome`), a downsample of the tiles. */
export const BIOME_CELL_SIZE_M = 8;

/**
 * Compiled biome grid: row-major `[runLength, paletteIndex, ...]` pairs (like `GroundGrid`) over
 * `cols * rows` cells of `cell_size_m`. The cell value is the biome of the tile at the cell's
 * north-west corner (same downsample rule as the ground grid).
 */
export const BiomeGridSchema = z.strictObject({
  cell_size_m: Positive,
  cols: PositiveInt,
  rows: PositiveInt,
  palette: z.array(BiomeSchema).min(1),
  runs: z.array(NonNegativeInt),
});
export type BiomeGrid = z.output<typeof BiomeGridSchema>;

/** Spacing of the height field samples (m). */
export const HEIGHT_FIELD_SPACING_M = 4;
/** Stored sample = round((height_m + HEIGHT_FIELD_OFFSET_M) * HEIGHT_FIELD_SCALE), 16-bit. */
export const HEIGHT_FIELD_OFFSET_M = 100;
export const HEIGHT_FIELD_SCALE = 100;
/**
 * Steepest slope a walkable cell may have (rise / run over one sample spacing, M6.2 §3.3): the bound of
 * content-build, beyond which 2D movement looks like climbing a wall. map-gen is stricter: 0.15 per quad
 * in the frozen regions of M6.2, on the coast (M6.3 §17.3) up to 0.4 where the ground is drawn green.
 */
export const MAX_WALKABLE_SLOPE = 0.5;

/**
 * Client-visual height field of a compiled map (`ZoneMap.height`, ADR 0039): written by
 * tools/map-gen as `content/maps/<name>.height.png` (16-bit grey, (cols x rows) samples, sample
 * (i, j) at x = i * spacing, z = j * spacing, so the 1024 x 1536 m map has 257 x 385), imported by
 * content-build into this base64 form. The server and the sim ignore it: walkability stays the
 * 2D nav grid (steep cells are blocked by map-gen). Decode with `decodeHeightField`.
 */
export const HeightFieldSchema = z
  .strictObject({
    spacing_m: Positive,
    cols: PositiveInt,
    rows: PositiveInt,
    offset_m: z.number(),
    scale: Positive,
    /** base64 of `cols * rows` little-endian uint16 samples, row-major (row = z). */
    data: z.string().min(1),
  })
  .superRefine((field, ctx) => {
    // base64 length of N bytes = 4 * ceil(N / 3)
    const expected = 4 * Math.ceil((field.cols * field.rows * 2) / 3);
    if (field.data.length !== expected) {
      ctx.addIssue({
        code: 'custom',
        path: ['data'],
        message: `base64 length ${field.data.length}, expected ${expected} for ${field.cols}x${field.rows} uint16 samples`,
      });
    }
  });
export type HeightField = z.output<typeof HeightFieldSchema>;

/** Decoded height field: heights in metres, row-major. */
export interface DecodedHeightField {
  readonly spacing: number;
  readonly cols: number;
  readonly rows: number;
  readonly heights: Float32Array;
}

/** Decodes base64 without Buffer/atob differences (works in Node, browsers and workers). */
function base64Bytes(data: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i++) lookup[alphabet.charCodeAt(i)] = i;
  const clean = data.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (let i = 0; i < clean.length; i++) {
    const value = lookup[clean.charCodeAt(i)] ?? -1;
    if (value < 0) throw new RangeError(`invalid base64 character at ${i}`);
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (buffer >> bits) & 0xff;
    }
  }
  return out;
}

/** Decodes `HeightField.data` into metres. Throws on a size mismatch. Pure. */
export function decodeHeightField(field: HeightField): DecodedHeightField {
  const bytes = base64Bytes(field.data);
  const count = field.cols * field.rows;
  if (bytes.length < count * 2) throw new RangeError(`height field has ${bytes.length} B`);
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const raw = (bytes[2 * i] as number) | ((bytes[2 * i + 1] as number) << 8);
    heights[i] = raw / field.scale - field.offset_m;
  }
  return { spacing: field.spacing_m, cols: field.cols, rows: field.rows, heights };
}

/** Inverse of `decodeHeightField` (heights in metres, row-major), without Buffer/btoa for the packages that run everywhere. Pure. */
export function encodeHeightField(
  heights: ArrayLike<number>,
  { cols, rows }: { readonly cols: number; readonly rows: number },
): HeightField {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = Array.from(heights).flatMap((height) => {
    const raw = Math.round((height + HEIGHT_FIELD_OFFSET_M) * HEIGHT_FIELD_SCALE);
    return [raw & 0xff, raw >> 8];
  });
  let data = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = bytes.slice(i, i + 3) as [number, number?, number?];
    const four = [a >> 2, ((a & 3) << 4) | (b >> 4), ((b & 15) << 2) | (c >> 6), c & 63];
    const known = Math.min(bytes.length - i, 3) + 1;
    data += four.map((six, k) => (k < known ? alphabet[six] : '=')).join('');
  }
  return {
    ...{ spacing_m: HEIGHT_FIELD_SPACING_M, cols, rows },
    ...{ offset_m: HEIGHT_FIELD_OFFSET_M, scale: HEIGHT_FIELD_SCALE, data },
  };
}

/**
 * Bilinear height at (x, z) in metres; points outside the field are clamped to its edge. The one
 * terrain height of the client (`groundY`), shared by terrain mesh, entities, props, labels,
 * markers, the camera and the atlas shading. Pure.
 */
export function heightFieldAt(field: DecodedHeightField, x: number, z: number): number {
  const fx = Math.min(Math.max(x / field.spacing, 0), field.cols - 1);
  const fz = Math.min(Math.max(z / field.spacing, 0), field.rows - 1);
  const i0 = Math.min(Math.floor(fx), field.cols - 2);
  const j0 = Math.min(Math.floor(fz), field.rows - 2);
  if (i0 < 0 || j0 < 0) return field.heights[0] ?? 0;
  const tx = fx - i0;
  const tz = fz - j0;
  const at = (i: number, j: number) => field.heights[j * field.cols + i] as number;
  const top = at(i0, j0) * (1 - tx) + at(i0 + 1, j0) * tx;
  const bottom = at(i0, j0 + 1) * (1 - tx) + at(i0 + 1, j0 + 1) * tx;
  return top * (1 - tz) + bottom * tz;
}
