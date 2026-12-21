/**
 * Test double of `content/visuals/environment.yaml` (M4.3.1, not used by the app): a valid
 * `EnvironmentVisuals` whose ground cover references small fake assets, plus a ground grid helper
 * for placement tests. Vitest runs in node: nothing here touches WebGL.
 */
import {
  EnvironmentVisualsSchema,
  GROUND_TYPES,
  type EnvironmentVisuals,
  type GroundType,
} from '@ronnage/content-schema';
import type { LoadedModel } from '../assets/asset-registry';
import { boxModel } from './fake-assets';
import type { CoverField } from './ground-cover';

/** Cover asset ids of `fakeEnvironment()` (grass on grass, pebbles on dirt). */
export const FAKE_COVER_ASSETS = ['asset.cover_grass_short', 'asset.cover_pebbles'] as const;

/** A complete environment with round numbers (validated against the content schema). */
export function fakeEnvironment(): EnvironmentVisuals {
  return EnvironmentVisualsSchema.parse({
    lighting: {
      tone_mapping: 'aces',
      exposure: 1.1,
      sun: { color: '#fff0d6', intensity: 3, elevation_deg: 45, azimuth_deg: 225 },
      hemisphere: { sky: '#cfe3ff', ground: '#5f5a3e', intensity: 1.2 },
      ambient: { color: '#ffffff', intensity: 0 },
      shadow: { bias: -0.0005, normal_bias: 0.04, radius: 3, extent_m: 40 },
    },
    sky: {
      zenith: '#4f8fd0',
      horizon: '#d0e0ea',
      ground: '#a0aa90',
      exponent: 0.8,
      sun_glow: '#fff0cc',
      sun_glow_size: 0.2,
    },
    fog: { color: '#d0e0ea' },
    terrain_detail: {
      layer_tile_m: { cobble: 3, dirt: 5 },
      macro_tile_m: 40,
      macro_strength: 0.3,
      blend_noise_m: 2,
      blend_sharpness: 6,
      palette_mix: 0.2,
      smooth_normals: true,
    },
    water_detail: {
      shallow_color: '#70b0c0',
      deep_color: '#306080',
      shallow_opacity: 0.5,
      deep_opacity: 0.9,
      foam_color: '#f0f4f4',
      foam_width_m: 0.6,
      ripple_m: 1.5,
      ripple_strength: 0.5,
      ford_color: '#80c0c8',
      ford_opacity: 0.3,
    },
    ground_cover: {
      cell_m: 4,
      clearance_m: 0.5,
      layers: {
        grass: [{ asset: FAKE_COVER_ASSETS[0], per_m2: 1, scale: [0.8, 1.2] }],
        dirt: [{ asset: FAKE_COVER_ASSETS[1], per_m2: 0.5, scale: [1, 1], tint: '#c0b090' }],
      },
    },
  });
}

/** Small box models for the cover assets of `fakeEnvironment()` (12 triangles each). */
export function fakeCoverModels(): Record<string, LoadedModel> {
  return Object.fromEntries(FAKE_COVER_ASSETS.map((id) => [id, boxModel(id, [0.2, 0.3, 0.2])]));
}

/** A `cols × rows` ground grid (1 m cells) where `typeAt(col, row)` picks each cell's type. */
export function fakeField(
  cols: number,
  rows: number,
  typeAt: (col: number, row: number) => GroundType,
): CoverField {
  const palette = [...GROUND_TYPES];
  const cells = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++)
      cells[row * cols + col] = palette.indexOf(typeAt(col, row));
  }
  return { cols, rows, cellSize: 1, palette, cells };
}
