/**
 * M6.2 (docs/milestones/M6.2.md §3.7, ADR 0039): the ONE deterministic tree/rock scatter of the
 * new regions, shared by tools/map-gen (blocks trunk cells in the nav grid) and the client
 * (draws the trees). No per-tree data is stored anywhere: both sides call `scatterCell` for a
 * 32 m cell with the same lookups and get bit-identical results.
 *
 * Determinism rules (MUST, checked by scatter.test.ts and map-gen tests):
 * - integer hashing only (`Math.imul`, shifts, xor); floats only from `+ - * /` and `Math.floor`
 *   (IEEE-754 identical in Node and every browser) - never `Math.sin/cos/pow/random`;
 * - candidates come in a fixed order (sub-cell row-major), the caller's lookups decide acceptance:
 *   a candidate is kept iff `presetFor(biome, ground)` is non-null for the biome and ground AT THE
 *   CANDIDATE POSITION (ground = the 1 m scene cell containing it = tile (2⌊x⌋, 2⌊z⌋) of the map,
 *   biome = the 8 m biome cell containing it) and its kind is allowed on that ground;
 * - the `valley` biome never scatters (the M4 window keeps its tmj props byte-identical).
 *
 * Thickets (blocked dense forest) are NOT scattered here: map-gen blocks them as whole areas and
 * the client fills blocked forest cells with decorative trees of its own (any placement is fine on
 * cells nobody can walk on).
 *
 * The tables below are generator data like tools/map-gen/src/layout.ts (they shape collision),
 * not tunable game balance. Owner: W1 (map-gen); the client only reads them.
 */
import type { Biome, GroundType, PropModel } from '@ronnage/content-schema';

/**
 * Seed of the world scatter of `zone.greenhollow`: `hashInts(DEFAULT_SEED, 7)` of tools/map-gen
 * (DEFAULT_SEED 20261221; a map-gen test keeps the two in sync). The client bakes it in instead of
 * reading it from the scene; map-gen blocks the trunks of exactly this scatter.
 */
export const SCATTER_SEED = 3_120_574_160;

/** Edge of one scatter cell (m). Cell (cx, cz) covers x in [cx*32, cx*32+32). */
export const SCATTER_CELL_M = 32;
/** Each cell is split into SUB x SUB jitter slots; at most one candidate per slot (spacing). */
export const SCATTER_SUB = 8;

/** Prop models the scatter produces (a subset of `PROP_MODELS`). */
export type ScatterKind = Extract<
  PropModel,
  | 'tree_pine'
  | 'tree_oak'
  | 'tree_birch'
  | 'tree_dead'
  | 'tree_twisted'
  | 'bush'
  | 'rock_small'
  | 'rock_large'
  | 'reeds'
>;

export interface ScatterKindRule {
  kind: ScatterKind;
  /** Relative weight among the preset's kinds. */
  weight: number;
  /** Uniform scale range. */
  scale: readonly [number, number];
  /**
   * Collision of the kind in the nav grid (map-gen): `trunk` = 2 x 2 cells (1 x 1 m) around the
   * position (like M4 trees), `round` = cells within `radiusM * scale`, `none` = visual only.
   */
  blocks: 'trunk' | 'round' | 'none';
  radiusM?: number;
}

export interface ScatterPreset {
  /** Probability that a jitter slot holds a candidate (0–1). */
  fill: number;
  kinds: readonly ScatterKindRule[];
}

/** Placed scatter instance (metres, radians in the prop `rot` convention). */
export interface ScatterInstance {
  kind: ScatterKind;
  x: number;
  z: number;
  rot: number;
  scale: number;
  blocks: ScatterKindRule['blocks'];
  radiusM: number;
}

const tree = (kind: ScatterKind, weight: number, scale: readonly [number, number]) =>
  ({ kind, weight, scale, blocks: 'trunk' }) as const;
const visual = (kind: ScatterKind, weight: number, scale: readonly [number, number]) =>
  ({ kind, weight, scale, blocks: 'none' }) as const;
const rock = (
  kind: ScatterKind,
  weight: number,
  scale: readonly [number, number],
  radiusM: number,
) => ({ kind, weight, scale, blocks: 'round', radiusM }) as const;

/**
 * Presets per biome and ground type (M6.2.md §3.7, tuned by W1). The largest blocking footprint
 * is a `rock_large` of radius 1.2 m × 1.4 = 1.68 m: roads carry a 1.5 m `sand` verge (no preset
 * anywhere), so no scatter collision reaches a road centre line, and waystones sit in a 7.5 m
 * cobble circle, so their 4 m ring stays free (docs/maps.md).
 * Missing entry = nothing grows there. Ground types not listed (dirt, cobble, water, bridge, ford,
 * boardwalk, ember, snow) never get scatter, which keeps roads, plazas, waystone circles and water
 * free without extra rules.
 */
export const SCATTER_PRESETS: Readonly<
  Partial<Record<Biome, Partial<Record<GroundType, ScatterPreset>>>>
> = {
  glades: {
    grass: {
      fill: 0.07,
      kinds: [
        tree('tree_birch', 4, [0.9, 1.3]),
        tree('tree_oak', 3, [0.9, 1.4]),
        visual('bush', 4, [0.8, 1.3]),
        rock('rock_small', 1, [0.8, 1.4], 0.5),
      ],
    },
    forest: {
      fill: 0.3,
      kinds: [
        tree('tree_oak', 4, [1, 1.5]),
        tree('tree_birch', 3, [1, 1.4]),
        visual('bush', 3, [0.8, 1.3]),
      ],
    },
  },
  heath: {
    heath: {
      fill: 0.05,
      kinds: [
        visual('bush', 5, [0.6, 1.1]),
        rock('rock_small', 2, [0.8, 1.6], 0.5),
        rock('rock_large', 1, [0.8, 1.2], 1.2),
        tree('tree_pine', 1, [0.8, 1.1]),
      ],
    },
    grass: {
      fill: 0.02,
      kinds: [visual('bush', 3, [0.7, 1.1]), tree('tree_birch', 1, [0.9, 1.2])],
    },
  },
  lake: {
    grass: {
      fill: 0.04,
      kinds: [
        tree('tree_birch', 3, [1, 1.4]),
        tree('tree_oak', 2, [1, 1.3]),
        visual('bush', 3, [0.8, 1.2]),
      ],
    },
    sand: { fill: 0.05, kinds: [visual('reeds', 1, [0.8, 1.3])] },
    mud: { fill: 0.2, kinds: [visual('reeds', 1, [0.9, 1.4])] },
  },
  marsh: {
    mud: {
      fill: 0.12,
      kinds: [
        visual('reeds', 6, [0.9, 1.5]),
        tree('tree_dead', 2, [0.8, 1.2]),
        tree('tree_twisted', 1, [0.8, 1.1]),
      ],
    },
    grass: {
      fill: 0.05,
      kinds: [tree('tree_twisted', 2, [0.8, 1.2]), visual('bush', 3, [0.8, 1.2])],
    },
  },
  dusk_forest: {
    forest: {
      fill: 0.4,
      kinds: [
        tree('tree_pine', 6, [1.2, 1.9]),
        tree('tree_twisted', 2, [1, 1.4]),
        visual('bush', 3, [0.9, 1.4]),
        rock('rock_large', 1, [0.8, 1.3], 1.2),
      ],
    },
    grass: { fill: 0.1, kinds: [tree('tree_pine', 3, [1, 1.6]), visual('bush', 3, [0.8, 1.3])] },
  },
  alder_wood: {
    forest: {
      fill: 0.4,
      kinds: [
        tree('tree_twisted', 4, [1, 1.5]),
        tree('tree_oak', 2, [1.1, 1.6]),
        visual('bush', 3, [0.9, 1.4]),
      ],
    },
    mud: {
      fill: 0.15,
      kinds: [tree('tree_twisted', 2, [0.9, 1.3]), visual('reeds', 3, [0.9, 1.3])],
    },
  },
  highland: {
    grass: {
      fill: 0.04,
      kinds: [
        tree('tree_pine', 3, [0.9, 1.4]),
        rock('rock_large', 2, [0.9, 1.4], 1.2),
        rock('rock_small', 3, [0.8, 1.6], 0.5),
      ],
    },
    rock: {
      fill: 0.04,
      kinds: [rock('rock_large', 3, [1, 1.4], 1.2), rock('rock_small', 3, [0.8, 1.6], 0.5)],
    },
  },
  barrow_vale: {
    grass: {
      fill: 0.03,
      kinds: [
        tree('tree_oak', 2, [1, 1.5]),
        tree('tree_birch', 1, [0.9, 1.3]),
        visual('bush', 3, [0.7, 1.1]),
        rock('rock_small', 2, [0.8, 1.3], 0.5),
      ],
    },
    heath: {
      fill: 0.03,
      kinds: [visual('bush', 3, [0.6, 1]), rock('rock_small', 1, [0.8, 1.2], 0.5)],
    },
  },
  ash_waste: {
    ash: {
      fill: 0.04,
      kinds: [
        tree('tree_dead', 4, [0.9, 1.5]),
        rock('rock_large', 2, [0.9, 1.4], 1.2),
        rock('rock_small', 3, [0.8, 1.5], 0.5),
      ],
    },
  },
};

/** The preset of a biome and ground type, null when nothing grows there. */
export function presetFor(biome: Biome, ground: GroundType): ScatterPreset | null {
  if (biome === 'valley') return null;
  return SCATTER_PRESETS[biome]?.[ground] ?? null;
}

/** 32-bit integer hash of (seed, a, b, salt) → uint32. */
function hash32(seed: number, a: number, b: number, salt: number): number {
  let h = Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae3d) ^ Math.imul(b | 0, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 13), 0x165667b1) ^ Math.imul(salt | 0, 0x2545f491);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  return h >>> 0;
}

/** uint32 → [0, 1) using only a division (exact in IEEE-754). */
const unit = (value: number) => value / 4_294_967_296;

const TWO_PI = 6.283185307179586;

/** Lattice of the grove mask (m): trees gather in groves and forest masses of about this size. */
export const GROVE_SCALE_M = 80;
/** Grove mask value where groves begin and where their dense core is reached. */
const GROVE_EDGE = 0.44;
const GROVE_CORE = 0.72;
/** Slot fill of a grove core for presets with trees (round 1: 60–75 % canopy inside groves). */
const GROVE_FILL = 0.62;
/** Most any slot is ever filled. */
const MAX_FILL = 0.78;

/** Smoothstep of t in [0, 1] (polynomial only: deterministic everywhere). */
const smooth01 = (t: number) => {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

/** Bilinear value noise 0–1 on a `scale` m lattice of the integer hash (polynomial weights). */
function latticeNoise(seed: number, x: number, z: number, scale: number, salt: number): number {
  const fx = x / scale;
  const fz = z / scale;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = smooth01(fx - ix);
  const tz = smooth01(fz - iz);
  const a = unit(hash32(seed, ix, iz, salt));
  const b = unit(hash32(seed, ix + 1, iz, salt));
  const c = unit(hash32(seed, ix, iz + 1, salt));
  const d = unit(hash32(seed, ix + 1, iz + 1, salt));
  const top = a + (b - a) * tx;
  const bottom = c + (d - c) * tx;
  return top + (bottom - top) * tz;
}

/**
 * Grove mask 0–1 at (x, z) (round 1, M6.2 §3.7): two octaves of lattice noise (80 m and 31 m).
 * High values are forest masses, low values open meadows. Shared by map-gen and the client
 * (the client also rings groves with decorative undergrowth). Pure and deterministic.
 */
export function groveDensity(seed: number, x: number, z: number): number {
  return (
    latticeNoise(seed, x, z, GROVE_SCALE_M, 900) * 0.7 +
    latticeNoise(seed, x, z, GROVE_SCALE_M * 0.39, 901) * 0.3
  );
}

/** Grove core weight 0–1 of a grove mask value (0 in meadows, 1 in dense cores). */
export function groveCore(mask: number): number {
  return smooth01((mask - GROVE_EDGE) / (GROVE_CORE - GROVE_EDGE));
}

const TREE_SCATTER_KINDS: ReadonlySet<ScatterKind> = new Set([
  'tree_pine',
  'tree_oak',
  'tree_birch',
  'tree_dead',
  'tree_twisted',
]);

/**
 * Slot fill of a preset under the grove mask: meadows keep a third of the preset's fill, grove
 * cores take up to GROVE_FILL (presets with trees) or twice the fill. Pure.
 */
export function groveFill(preset: ScatterPreset, core: number): number {
  const hasTrees = preset.kinds.some((rule) => TREE_SCATTER_KINDS.has(rule.kind));
  const scaled = preset.fill * (0.35 + 1.65 * core);
  const grove = hasTrees ? GROVE_FILL * core * core : 0;
  return Math.min(MAX_FILL, Math.max(scaled, grove));
}

/** Lookups the caller provides (map-gen from its canvas, the client from the scene). */
export interface ScatterLookup {
  biomeAt(x: number, z: number): Biome;
  groundAt(x: number, z: number): GroundType;
}

/**
 * Accepted scatter instances of cell (cx, cz), in slot order. Pure and deterministic: the same
 * seed, cell and lookups give identical results in Node and browsers.
 */
export function scatterCell(
  seed: number,
  cx: number,
  cz: number,
  lookup: ScatterLookup,
): ScatterInstance[] {
  const out: ScatterInstance[] = [];
  const slot = SCATTER_CELL_M / SCATTER_SUB;
  for (let sz = 0; sz < SCATTER_SUB; sz++) {
    for (let sx = 0; sx < SCATTER_SUB; sx++) {
      const index = sz * SCATTER_SUB + sx;
      const hx = hash32(seed, cx * SCATTER_SUB + sx, cz * SCATTER_SUB + sz, 1);
      const hz = hash32(seed, cx * SCATTER_SUB + sx, cz * SCATTER_SUB + sz, 2);
      // Stay 0.75 m inside the slot so trunks of neighbouring slots never touch.
      const x = cx * SCATTER_CELL_M + sx * slot + 0.75 + unit(hx) * (slot - 1.5);
      const z = cz * SCATTER_CELL_M + sz * slot + 0.75 + unit(hz) * (slot - 1.5);
      const preset = presetFor(lookup.biomeAt(x, z), lookup.groundAt(x, z));
      if (!preset) continue;
      // Round 1: the grove mask gathers trees into forest masses with open meadows between.
      const core = groveCore(groveDensity(seed, x, z));
      if (unit(hash32(seed, cx, cz, 100 + index)) >= groveFill(preset, core)) continue;
      // Inside grove cores only the preset's trees grow (undergrowth comes from the client).
      const kinds =
        core > 0.5 && preset.kinds.some((rule) => TREE_SCATTER_KINDS.has(rule.kind))
          ? preset.kinds.filter((rule) => TREE_SCATTER_KINDS.has(rule.kind))
          : preset.kinds;
      let total = 0;
      for (const rule of kinds) total += rule.weight;
      let pick = unit(hash32(seed, cx, cz, 300 + index)) * total;
      let chosen = kinds[kinds.length - 1] as ScatterKindRule;
      for (const rule of kinds) {
        if (pick < rule.weight) {
          chosen = rule;
          break;
        }
        pick -= rule.weight;
      }
      const [s0, s1] = chosen.scale;
      // Trees grow taller in the grove cores (0.8× at the edge → 1.25× in the core).
      const groveScale = TREE_SCATTER_KINDS.has(chosen.kind) ? 0.8 + 0.45 * core : 1;
      const scale = (s0 + unit(hash32(seed, cx, cz, 500 + index)) * (s1 - s0)) * groveScale;
      out.push({
        kind: chosen.kind,
        x,
        z,
        rot: unit(hash32(seed, cx, cz, 700 + index)) * TWO_PI,
        scale,
        blocks: chosen.blocks,
        radiusM: (chosen.radiusM ?? 0) * scale,
      });
    }
  }
  return out;
}
