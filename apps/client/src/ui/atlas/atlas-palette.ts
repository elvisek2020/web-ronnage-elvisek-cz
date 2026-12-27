/**
 * M6.2 world atlas palette (docs/milestones/M6.2.md §12.1): the watercolour look of the painted
 * map. Presentation only (not game data). Ground colours per biome, so the same `grass` reads as
 * golden glades, violet heath, olive marsh or scorched ash; water from shallow turquoise to deep
 * ink blue; ink and paper tones for edges, contours and the unexplored fog.
 */
import { BIOMES, GROUND_TYPES, type Biome, type GroundType } from '@ronnage/content-schema';

export type Rgb = readonly [number, number, number];

export const hex = (value: string): Rgb => {
  const n = Number.parseInt(value.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Default pigment of every ground type (the old valley look, warmer than the M4.5 raster). */
const GROUND_BASE: Readonly<Record<GroundType, string>> = {
  grass: '#86a05a',
  forest: '#4f6e3c',
  dirt: '#c2a477',
  cobble: '#cbbfa5',
  water: '#4d8fb0',
  rock: '#9c958a',
  bridge: '#9b7148',
  ford: '#7fb7c4',
  sand: '#dcc897',
  mud: '#7a6b4e',
  heath: '#8d7b84',
  boardwalk: '#8d6a44',
  ash: '#a39b8f',
  ember: '#3a2a24',
  snow: '#eef2f5',
  field: '#d2b565',
  salt: '#ebe7dc',
  tideflat: '#c9cfae',
  gully: '#8fb3a8',
};

/** Biome overrides of single ground types (everything else keeps `GROUND_BASE`, lightly tinted). */
const BIOME_GROUND: Readonly<Partial<Record<Biome, Partial<Record<GroundType, string>>>>> = {
  valley: {},
  glades: { grass: '#97ab5a', forest: '#5a7c3d', dirt: '#c8a878' },
  heath: { grass: '#8f8d5e', forest: '#56603e', heath: '#917a8c' },
  lake: { grass: '#7fa266', forest: '#4b6d42', sand: '#e0cd9c' },
  marsh: { grass: '#727f4e', forest: '#475535', mud: '#76694a', water: '#4f7f86' },
  dusk_forest: { grass: '#557055', forest: '#2e4a3d', dirt: '#9c8a6c', rock: '#7d817e' },
  alder_wood: { grass: '#5e6a42', forest: '#3a4a30', mud: '#635640', water: '#46696e' },
  highland: { grass: '#8e9a6c', forest: '#4f6449', rock: '#a29e94', dirt: '#b6a17e' },
  barrow_vale: { grass: '#a0a373', forest: '#5d6a44', dirt: '#c4ad84', rock: '#a7a296' },
  ash_waste: { grass: '#7e7658', forest: '#4a4538', dirt: '#9c8c76', rock: '#6f6761' },
  // M6.3: sunny lowland by the sea, pale salt flats, windy basalt cliffs (R2).
  harbor_vale: { grass: '#93a858', forest: '#587a3e', dirt: '#c9ab7a', sand: '#e6d3a0' },
  // M6.4: bleached marsh meadow and silt, white crust; basalt, wind-dried grass.
  salt_flats: {
    grass: '#a9ab72',
    forest: '#7f8a55',
    mud: '#a3957a',
    sand: '#e4d9b9',
    salt: '#f1eee6',
    rock: '#b3aa98',
    dirt: '#c8b088',
  },
  crow_cliffs: {
    grass: '#8a9c69',
    forest: '#4c6647',
    rock: '#737a82',
    heath: '#8b7f77',
    dirt: '#b8a27f',
  },
};

/** How strongly the biome tint colours ground types without an override (0–1). */
const BIOME_TINT_SHARE = 0.12;

const BIOME_TINT: Readonly<Record<Biome, string>> = {
  valley: '#86a05a',
  glades: '#a7ad5a',
  heath: '#8f7590',
  lake: '#6f9f8a',
  marsh: '#6f7d58',
  dusk_forest: '#3f5a55',
  alder_wood: '#4e5a3c',
  highland: '#9aa08c',
  barrow_vale: '#a8a27a',
  ash_waste: '#8a7f74',
  harbor_vale: '#9cae5e',
  salt_flats: '#b5ab8e',
  tide_flats: '#a9b7a0',
  crow_cliffs: '#7d8a86',
};

/** Tree crowns per biome (dark pigment); dead trees of the ash waste are grey-brown. */
export const TREE_COLORS: Readonly<Record<Biome, Rgb>> = {
  valley: hex('#3c5a2c'),
  glades: hex('#456b2e'),
  heath: hex('#3f4f2c'),
  lake: hex('#3a5c32'),
  marsh: hex('#3c4a2a'),
  dusk_forest: hex('#1f3a30'),
  alder_wood: hex('#2b3a24'),
  highland: hex('#2f4a36'),
  barrow_vale: hex('#4a5a34'),
  ash_waste: hex('#4b4238'),
  harbor_vale: hex('#41632c'),
  salt_flats: hex('#55583c'),
  tide_flats: hex('#4d5a4c'),
  crow_cliffs: hex('#33483a'),
};

export const WATER_SHALLOW: Rgb = hex('#8cc6cf');
export const WATER_DEEP: Rgb = hex('#24557a');
/** Distance from the shore (m) at which water reaches `WATER_DEEP`. */
export const WATER_DEEP_AT_M = 18;
export const WATER_LINE: Rgb = hex('#e8f3f0');
export const INK: Rgb = hex('#2b2418');
export const PAPER: Rgb = hex('#efe3c6');
export const EMBER_GLOW: Rgb = hex('#ff7a2a');
/** The volcano around Popelný kotel (`volcano-paint.ts`). */
export const VOLCANO_INK = {
  rock: hex('#645a58'),
  scoria: hex('#6d4438'),
  stream: hex('#332d30'),
  crest: hex('#a08c7e'),
  floor: hex('#4c3f3a'),
  vein: hex('#ffa03c'),
  crust: hex('#a63c1c'),
  smoke: hex('#e4dccd'),
  smokeShade: hex('#9b9086'),
} as const;
export const CONTOUR: Rgb = hex('#5b4630');

/** Fog of unexplored cells on the atlas: unpainted paper (alpha in the colour). */
export const ATLAS_FOG: readonly [r: number, g: number, b: number, alpha: number] = [
  214, 199, 166, 0.93,
];
/** M6.1: land the painter has not reached yet: the fog without holes. */
export const ATLAS_UNPAINTED = 'rgb(214, 199, 166)';
export const ATLAS_UNPAINTED_CLEAR = 'rgba(214, 199, 166, 0)';
/** Area outside the zone (the canvas never shows it, the frame may). */
export const ATLAS_OUTSIDE = '#1f2328';

/** Waystone colours (discovered glow, unknown grey) and the respawn flame. */
export const WAYSTONE_GLOW = '#4fe3d2';
export const WAYSTONE_CORE = '#d8fff8';
export const WAYSTONE_UNKNOWN = '#8b8a86';
export const RESPAWN_COLOR = '#ffcf6b';

/** Structures painted on the base map (roofs, walls, wood, canvas, stone). */
export const STRUCTURE_FILL: Readonly<
  Record<'roof' | 'stone' | 'wood' | 'canvas' | 'ruin', string>
> = {
  roof: '#9b4f34',
  stone: '#6d675e',
  wood: '#7a5634',
  canvas: '#d9cba6',
  ruin: '#8d877b',
};

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * RGB pigment of `ground` in `biome` as a flat table: index `(biome * GROUND_TYPES.length +
 * ground) * 3`, both in their schema order. Pure.
 */
export function groundPigmentTable(): Float32Array {
  const table = new Float32Array(BIOMES.length * GROUND_TYPES.length * 3);
  BIOMES.forEach((biome, b) => {
    const tint = hex(BIOME_TINT[biome]);
    GROUND_TYPES.forEach((ground, g) => {
      const override = BIOME_GROUND[biome]?.[ground];
      const color = override
        ? hex(override)
        : ground === 'water' || ground === 'ford' || ground === 'snow' || ground === 'ember'
          ? hex(GROUND_BASE[ground])
          : mix(hex(GROUND_BASE[ground]), tint, BIOME_TINT_SHARE);
      const at = (b * GROUND_TYPES.length + g) * 3;
      table[at] = color[0];
      table[at + 1] = color[1];
      table[at + 2] = color[2];
    });
  });
  return table;
}
