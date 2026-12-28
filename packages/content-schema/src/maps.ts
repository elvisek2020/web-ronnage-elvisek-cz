/**
 * Compiled zone maps (M2, ADR 0007). Source of truth is a Tiled map in content/maps/<name>.tmj
 * (id `map.<name>`); tools/content-build imports it into `ContentBundle.maps`. The server/sim use
 * `nav` (walkable grid), the client renders `ground` + `props` (it never receives `nav`).
 *
 * Coordinates: metres, x grows east (Tiled x), z grows south (Tiled y). Cell (col, row) covers
 * x in [col * cell, (col + 1) * cell), z in [row * cell, (row + 1) * cell). Rotations are radians
 * around +Y in the three.js convention (0 faces +Z).
 */
import { z } from 'zod';
import { contentId, I18nKey, NonNegativeInt, Positive, PositiveInt } from './common';
import { MapFloorSchema, MAX_FLOORS_PER_MAP } from './floors';
import { TideGridSchema } from './tide';
import { BiomeGridSchema, HeightFieldSchema } from './world';

export const MapId = contentId('map');
export type MapId = z.output<typeof MapId>;

/** Edge length of one navigation cell (and one Tiled tile) in metres. */
export const MAP_CELL_SIZE_M = 0.5;

/**
 * Path searches (sim `movement`) never open a grid path costlier than `max_path_length_m` times
 * this factor. An 8-neighbour grid path is up to ~8.3 % longer than the straight segment it
 * follows (worst at 22.5 degrees), and the length limit applies to the smoothed path, which is
 * never longer than the grid path; 1.1 leaves room for both.
 */
export const GRID_PATH_SLACK = 1.1;

/**
 * Upper bound of the cells one length-bounded path search can expand: every expanded cell lies in
 * the ellipse "distance(start, cell) + distance(cell, goal) <= max length x GRID_PATH_SLACK",
 * which is largest (a circle) when start and goal coincide; +1 cell of radius for cell rounding.
 * content:check requires `balance.movement.max_search_nodes` to be at least this, so the node cap
 * never refuses a path that is within the length limit.
 */
export function pathSearchAreaCells(maxPathLengthM: number, cellSizeM: number): number {
  const radius = (maxPathLengthM * GRID_PATH_SLACK) / cellSizeM / 2 + 1;
  return Math.ceil(Math.PI * radius * radius);
}

/** Edge length of one cell of the client ground grid (`ZoneMap.ground`), a downsample of the tiles. */
export const SCENE_GROUND_CELL_SIZE_M = 1;

/**
 * Ground types of the `ground` tile layer (Tiled tileset tile property `ground`). Order = tileset
 * tile ids, so new types are only ever appended. M4.2 adds `ford`: a walkable shallow crossing of
 * a stream, drawn differently from deep `water` (which must always be blocked); walking speed is
 * the same as on any other walkable ground.
 * M6.2 (docs/milestones/M6.2.md §3.5) appends `sand`, `mud`, `heath` (walkable), `boardwalk`
 * (walkable plank walk, painted over water like `bridge`), `ash` (walkable), `ember` (glowing
 * crack, walkable since M4.17) and `snow` (peaks, always blocked). The client draws them with tinted
 * existing textures (no new texture files).
 * M6.3 (docs/milestones/M6.3.md §3.1) appends `field` (walkable golden or ploughed field, no
 * scatter) and `salt` (walkable white salt crust, used by release R2 only).
 * P1 (docs/milestones/T1.md) appends `tideflat` (wet sand of the shoals) and `gully` (mud of a running gully), both walkable at
 * every hour. What the water does there says the compiled layer `map.tide`, never the ground type.
 */
export const GROUND_TYPES = [
  'grass',
  'forest',
  'dirt',
  'cobble',
  'water',
  'rock',
  'bridge',
  'ford',
  // --- M6.2 ---
  'sand',
  'mud',
  'heath',
  'boardwalk',
  'ash',
  'ember',
  'snow',
  // --- M6.3 ---
  'field',
  'salt',
  // --- P1 (T1.md) ---
  'tideflat',
  'gully',
] as const;
export const GroundTypeSchema = z.enum(GROUND_TYPES);
export type GroundType = z.output<typeof GroundTypeSchema>;

/**
 * Procedural placeholder models the client can draw (class of a Tiled prop object). Sized models
 * (`house`, `wall`, `gate`, `fence`, `bridge`, `stall`) use `width`/`depth`/`height`. M4.2 adds
 * `signpost`: one direction board with a translated label (`label_key`), pointing along `rot`.
 * M4.3 adds `ruin_tower`: a ruined watchtower (sized like `house`; drawn from a ruin model).
 * M6.2 (docs/milestones/M6.2.md §3.6) appends 18 models: `waystone` (one per zone waystone),
 * trees `tree_giant`, `tree_dead`, `tree_twisted`, `tree_birch`, `reeds`, ruins `ruin_arch`,
 * `ruin_wall`, `ruin_column`, `statue_stag`, `standing_stone`, settlement pieces `dock`,
 * `fortress_tower`, `fortress_wall`, `palisade`, `campfire`, `tent` and the backdrop `waterfall`
 * (sized: `width` = fall width, `height` = drop). Collision radii: docs/maps.md.
 * M6.3 (docs/milestones/M6.3.md §3.1, ADR 0053) appends the town kit of Kotvín, `town_house` …
 * `rubble` (`TOWN_PROP_MODELS`): buildings and fortifications are drawn by the client's town layer
 * (`render/town/town-layer.ts`), small pieces by `render/town/small-props.ts`; `salt_pan`,
 * `shipwreck` and the basalt look of `standing_stone` on the coast came with M6.4.
 * `fame_totem` is the carved post of the hall of fame, one per settlement: the client draws it, puts its name
 * above it and opens the window there (`render/fame-totems.ts`), so its place lives in the map alone.
 */
export const PROP_MODELS = [
  'tree_pine',
  'tree_oak',
  'bush',
  'rock_small',
  'rock_large',
  'house',
  'wall',
  'gate',
  'fence',
  'well',
  'bridge',
  'stall',
  'signpost',
  'ruin_tower',
  // --- M6.2 ---
  'waystone',
  'tree_giant',
  'tree_dead',
  'tree_twisted',
  'tree_birch',
  'reeds',
  'ruin_arch',
  'ruin_wall',
  'ruin_column',
  'statue_stag',
  'standing_stone',
  'dock',
  'fortress_tower',
  'fortress_wall',
  'palisade',
  'campfire',
  'tent',
  'waterfall',
  // --- M6.3 (order fixed: append only) ---
  'town_house',
  'town_hall',
  'temple',
  'inn',
  'smithy',
  'warehouse',
  'shed',
  'windmill',
  'lighthouse',
  'town_wall',
  'town_gate',
  'round_tower',
  'quay_wall',
  'fountain',
  'market_stall',
  'lamp_post',
  'garden_bed',
  'hedge',
  'planter',
  'clothes_line',
  'crane',
  'boat',
  'bollard',
  'net_rack',
  'salt_pan',
  'hay_stack',
  'wagon',
  'bench',
  'clutter',
  'shop_sign',
  'shipwreck',
  'rubble',
  // --- the totem of the hall of fame (ADR 0065) ---
  'fame_totem',
] as const;
export const PropModelSchema = z.enum(PROP_MODELS);
export type PropModel = z.output<typeof PropModelSchema>;

/**
 * M6.3 (docs/milestones/M6.3.md §3.1): look variants of the town props (`MapProp.style`). One enum
 * for every styled model; which value fits which model is `PROP_STYLES_OF`. Append only.
 */
export const PROP_STYLES = [
  'timber',
  'plaster',
  'stone_base',
  'brick',
  'sign_weapons',
  'sign_armour',
  'sign_potions',
  'sign_inn',
  'sign_trade',
  'boat_small',
  'boat_sail',
  'wheat',
  'cabbage',
  'flowers',
  'barrels',
  'crates',
  'sacks',
  // Harbour, streets and yards of Kotvín (M6.3, art review).
  'boat_upturned',
  'fish',
  'nets',
  'ropes',
  'trough',
  'pigeons',
  'cat',
  'handcart',
  'pennants',
  'cargo',
  'firewood',
  'buoys',
  'ship_timber',
  'boat_buoys',
  'inn_table',
  'notice_board',
  'barrel_stack',
  'timber_stack',
] as const;
export const PropStyleSchema = z.enum(PROP_STYLES);
export type PropStyle = z.output<typeof PropStyleSchema>;

/**
 * The models that must carry a `style`, with the styles each accepts (content-build checks it).
 */
export const PROP_STYLES_OF = {
  town_house: ['timber', 'plaster', 'stone_base', 'brick'],
  shop_sign: ['sign_weapons', 'sign_armour', 'sign_potions', 'sign_inn', 'sign_trade'],
  boat: ['boat_small', 'boat_sail', 'boat_upturned', 'boat_buoys'],
  garden_bed: ['wheat', 'cabbage', 'flowers'],
  clutter: [
    'barrels',
    'crates',
    'sacks',
    'fish',
    'nets',
    'ropes',
    'trough',
    'pigeons',
    'cat',
    'cargo',
    'firewood',
    'buoys',
    'ship_timber',
    'inn_table',
    'notice_board',
    'barrel_stack',
    'timber_stack',
  ],
} as const satisfies Partial<Record<PropModel, readonly PropStyle[]>>;

/**
 * Models that MAY carry a `style` (absent = the look they always had): a stone bridge, a planked pier
 * and the waystone on its stepped base belong to the town kit (`render/town`), the others stay
 * ordinary props. `quay_wall` timber = the edge of a pier, `hedge` stone_base = a low garden wall,
 * `clothes_line` pennants = bunting across a street.
 */
export const OPTIONAL_PROP_STYLES_OF = {
  bridge: ['stone_base'],
  dock: ['timber'],
  waystone: ['stone_base'],
  quay_wall: ['timber'],
  hedge: ['stone_base'],
  clothes_line: ['pennants'],
  wagon: ['flowers', 'handcart'],
} as const satisfies Partial<Record<PropModel, readonly PropStyle[]>>;

/** Styles a prop model requires (empty = no required style, see `OPTIONAL_PROP_STYLES_OF`). */
export function propStylesOf(model: PropModel): readonly PropStyle[] {
  return (PROP_STYLES_OF as Partial<Record<PropModel, readonly PropStyle[]>>)[model] ?? [];
}

/** The only model with `storeys` (1–3; required there by content-build). */
export const STOREYS_MODEL: PropModel = 'town_house';

const SNAKE_NAME = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const Finite = z.number();

/**
 * Run-length encoded boolean grid, row-major (row 0 first, col 0 first): alternating run lengths
 * of walkable / blocked cells, starting with walkable (the first run may be 0). The runs sum to
 * `cols * rows`. Decode with `decodeBlockedRuns`.
 */
export const NavGridSchema = z
  .strictObject({
    cell_size_m: Positive,
    cols: PositiveInt,
    rows: PositiveInt,
    blocked_runs: z.array(NonNegativeInt),
  })
  .superRefine((nav, ctx) => {
    const total = nav.blocked_runs.reduce((sum, run) => sum + run, 0);
    if (total !== nav.cols * nav.rows) {
      ctx.addIssue({
        code: 'custom',
        path: ['blocked_runs'],
        message: `runs sum to ${total}, expected cols * rows = ${nav.cols * nav.rows}`,
      });
    }
  });
export type NavGridData = z.output<typeof NavGridSchema>;

/**
 * Client ground grid: row-major pairs `[runLength, paletteIndex, runLength, paletteIndex, ...]`
 * over `cols * rows` cells of `cell_size_m`. `palette[i]` is the ground type of index i.
 */
export const GroundGridSchema = z
  .strictObject({
    cell_size_m: Positive,
    cols: PositiveInt,
    rows: PositiveInt,
    palette: z.array(GroundTypeSchema).min(1),
    runs: z.array(NonNegativeInt),
  })
  .superRefine((ground, ctx) => {
    if (ground.runs.length % 2 !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['runs'],
        message: 'runs must be [length, index] pairs',
      });
      return;
    }
    let total = 0;
    for (let i = 0; i < ground.runs.length; i += 2) {
      total += ground.runs[i] as number;
      if ((ground.runs[i + 1] as number) >= ground.palette.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['runs', i + 1],
          message: `palette index out of range (palette has ${ground.palette.length} entries)`,
        });
      }
    }
    if (total !== ground.cols * ground.rows) {
      ctx.addIssue({
        code: 'custom',
        path: ['runs'],
        message: `runs sum to ${total}, expected cols * rows = ${ground.cols * ground.rows}`,
      });
    }
  });
export type GroundGrid = z.output<typeof GroundGridSchema>;

/** Point of interest from the Tiled `spawns` object layer. */
export const MapSpawnSchema = z.strictObject({
  kind: z.enum(['player_spawn']),
  name: z.string(),
  x: Finite,
  z: Finite,
});
export type MapSpawn = z.output<typeof MapSpawnSchema>;

/** Named axis-aligned rectangle from the Tiled `areas` layer (mob spawn areas for M3). */
export const MapAreaSchema = z.strictObject({
  kind: z.enum(['mob_area']),
  /** Unique snake_case name within the map, e.g. `hollow_meadow`. */
  name: z.string().regex(SNAKE_NAME, 'must be snake_case'),
  /** Minimum corner (north-west) and size in metres. */
  x: Finite,
  z: Finite,
  width: Positive,
  depth: Positive,
});
export type MapArea = z.output<typeof MapAreaSchema>;

/** Decorative 3D prop from the Tiled `props` layer (visual only; collision is the tile layer). */
export const MapPropSchema = z.strictObject({
  model: PropModelSchema,
  /** Centre of the prop in metres. */
  x: Finite,
  z: Finite,
  /** Radians around +Y (three.js convention). */
  rot: Finite,
  scale: Positive,
  /** Footprint / length (x before rotation), depth (z before rotation) and height in metres. */
  width: Positive.optional(),
  depth: Positive.optional(),
  height: Positive.optional(),
  /**
   * M4.2, `signpost` only (required there, forbidden elsewhere; content-build checks both and
   * that the key exists in every locale): i18n key of the board text, e.g. `sign.to_town`. The
   * board points in the direction `rot` (heading convention: direction (sin rot, cos rot) in x/z).
   * Several signposts at the same x/z (within 0.01 m) share one pole; boards stack top-down in
   * prop order. Tiled: string property `label_key`.
   */
  label_key: I18nKey.optional(),
  /**
   * M6.3: look variant of a town prop, required on the models of `PROP_STYLES_OF`, optional on
   * those of `OPTIONAL_PROP_STYLES_OF`, forbidden elsewhere (content-build checks it). Tiled: string property `style`.
   */
  style: PropStyleSchema.optional(),
  /** M6.3: storeys of a `town_house` (required there, forbidden elsewhere). Tiled: int `storeys`. */
  storeys: z.number().int().min(1).max(3).optional(),
});
export type MapProp = z.output<typeof MapPropSchema>;

export const ZoneMapSchema = z
  .strictObject({
    id: MapId,
    /** Source file under content/maps, e.g. `greenhollow.tmj` (diagnostics only). */
    source: z.string().min(1),
    width_m: Positive,
    depth_m: Positive,
    nav: NavGridSchema,
    ground: GroundGridSchema,
    spawns: z.array(MapSpawnSchema),
    areas: z.array(MapAreaSchema),
    props: z.array(MapPropSchema),
    /**
     * M6.2 (ADR 0039): client-visual height field from `content/maps/<name>.height.png`; absent =
     * flat (y = 0 plus the cosmetic ground noise of M4.3). Server and sim ignore it.
     */
    height: HeightFieldSchema.optional(),
    /**
     * M6.2: region biome per 8 m cell from the Tiled tile layer `biome`; absent = everything is
     * `valley`. Client only (scatter presets, mood, particles, atlas tint).
     */
    biome: BiomeGridSchema.optional(),
    /** P1 (ADR 0095): where the tide slows and carries, and how far the sea rises; absent = no water moves. Needs `height`. */
    tide: TideGridSchema.optional(),
    /** H1 (ADR 0102): floors over the land, i.e. battlements, stairs and rooms; absent = one walks on the land everywhere. Needs `height`. */
    floors: z.array(MapFloorSchema).max(MAX_FLOORS_PER_MAP).optional(),
  })
  .superRefine((map, ctx) => {
    const sameSize = (cols: number, rows: number, cell: number, path: string) => {
      if (
        Math.abs(cols * cell - map.width_m) > 1e-9 ||
        Math.abs(rows * cell - map.depth_m) > 1e-9
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [path],
          message: `${cols}x${rows} cells of ${cell} m do not cover ${map.width_m}x${map.depth_m} m`,
        });
      }
    };
    sameSize(map.nav.cols, map.nav.rows, map.nav.cell_size_m, 'nav');
    sameSize(map.ground.cols, map.ground.rows, map.ground.cell_size_m, 'ground');
    if (map.biome) sameSize(map.biome.cols, map.biome.rows, map.biome.cell_size_m, 'biome');
    if (map.tide) {
      sameSize(map.tide.cols, map.tide.rows, map.tide.cell_size_m, 'tide');
      const { rise } = map.tide;
      if (rise.cols !== map.height?.cols || rise.rows !== map.height.rows) {
        ctx.addIssue({
          code: 'custom',
          path: ['tide', 'rise'],
          message: 'must have the samples of the height field',
        });
      }
    }
    if (map.floors && !map.height) {
      ctx.addIssue({ code: 'custom', path: ['floors'], message: 'need a height field under them' });
    }
    map.floors?.forEach(({ x, z, width, depth }, i) => {
      if (x >= 0 && z >= 0 && x + width <= map.width_m && z + depth <= map.depth_m) return;
      ctx.addIssue({ code: 'custom', path: ['floors', i], message: 'lies outside the map' });
    });
    if (map.height) {
      // Samples sit on the cell corners: (cols - 1) * spacing = width.
      const { cols, rows, spacing_m: spacing } = map.height;
      if (
        Math.abs((cols - 1) * spacing - map.width_m) > 1e-9 ||
        Math.abs((rows - 1) * spacing - map.depth_m) > 1e-9
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['height'],
          message: `${cols}x${rows} samples every ${spacing} m do not span ${map.width_m}x${map.depth_m} m`,
        });
      }
    }
  });
export type ZoneMap = z.output<typeof ZoneMapSchema>;

/** What the client needs to draw a zone: the compiled map without the navigation grid. */
export type ZoneScene = Omit<ZoneMap, 'nav'>;

// --- run-length helpers (pure; shared by content-build, sim, client and tools) ----------------

/** Decodes `NavGridData.blocked_runs` into one byte per cell (1 = blocked). Throws on a bad sum. */
export function decodeBlockedRuns(runs: readonly number[], cellCount: number): Uint8Array {
  const cells = new Uint8Array(cellCount);
  let index = 0;
  let blocked = 0;
  for (const run of runs) {
    if (!Number.isInteger(run) || run < 0 || index + run > cellCount) {
      throw new RangeError(`invalid run ${run} at cell ${index} of ${cellCount}`);
    }
    if (blocked === 1) cells.fill(1, index, index + run);
    index += run;
    blocked ^= 1;
  }
  if (index !== cellCount) throw new RangeError(`runs cover ${index} of ${cellCount} cells`);
  return cells;
}

/** Inverse of `decodeBlockedRuns` (any non-zero cell counts as blocked). */
export function encodeBlockedRuns(cells: ArrayLike<number>): number[] {
  const runs: number[] = [];
  let current = 0;
  let length = 0;
  for (let i = 0; i < cells.length; i++) {
    const value = cells[i] ? 1 : 0;
    if (value === current) {
      length++;
    } else {
      runs.push(length);
      current = value;
      length = 1;
    }
  }
  runs.push(length);
  return runs;
}

/** Decodes `GroundGrid.runs` into one palette index per cell. Throws on a bad sum. */
export function decodeGroundRuns(runs: readonly number[], cellCount: number): Uint8Array {
  const cells = new Uint8Array(cellCount);
  let index = 0;
  for (let i = 0; i + 1 < runs.length; i += 2) {
    const run = runs[i] as number;
    const value = runs[i + 1] as number;
    if (!Number.isInteger(run) || run < 0 || index + run > cellCount) {
      throw new RangeError(`invalid run ${run} at cell ${index} of ${cellCount}`);
    }
    cells.fill(value, index, index + run);
    index += run;
  }
  if (index !== cellCount) throw new RangeError(`runs cover ${index} of ${cellCount} cells`);
  return cells;
}

/** Inverse of `decodeGroundRuns`. */
export function encodeGroundRuns(cells: ArrayLike<number>): number[] {
  const runs: number[] = [];
  for (let i = 0; i < cells.length;) {
    const value = cells[i] as number;
    let end = i + 1;
    while (end < cells.length && cells[end] === value) end++;
    runs.push(end - i, value);
    i = end;
  }
  return runs;
}
