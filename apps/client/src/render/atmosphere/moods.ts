/**
 * M6.2 region moods and weather looks (docs/milestones/M6.2.md §11.5). Pure (tested).
 *
 * - `biomeSamplerOf` turns the compiled biome grid of a zone scene into the sampler the
 *   atmosphere asks for the biome at a world point.
 * - `moodWeights` samples the biome at the focus and on a ring of `mood_blend_m / 2` around it, so
 *   crossing a region border blends the moods over `mood_blend_m` instead of switching.
 * - `WEATHER_LOOKS` is how each weather changes light, fog, clouds and wetness (presentation
 *   tuning in code: the frozen atmosphere schema has the weather weights per biome, not the look).
 */
import {
  BIOMES,
  PARTICLE_KINDS,
  decodeGroundRuns,
  type Biome,
  type BiomeGrid,
  type BiomeMood,
  type ParticleKind,
  type WeatherKind,
  WEATHER_KINDS,
} from '@ronnage/content-schema';
import { Color } from 'three';

/** Biome at a world point; outside the grid the nearest edge cell. */
export type BiomeSampler = (x: number, z: number) => Biome;

/** Sampler over a compiled biome grid (`ZoneScene.biome`). Throws on corrupt runs. */
export function biomeSamplerOf(grid: BiomeGrid): BiomeSampler {
  const cells = decodeGroundRuns(grid.runs, grid.cols * grid.rows);
  const palette = grid.palette;
  const size = grid.cell_size_m;
  return (x, z) => {
    const col = Math.min(Math.max(Math.floor(x / size), 0), grid.cols - 1);
    const row = Math.min(Math.max(Math.floor(z / size), 0), grid.rows - 1);
    return palette[cells[row * grid.cols + col] ?? 0] ?? 'valley';
  };
}

/** Points on the blend ring (plus the centre, which counts double). */
const RING_POINTS = 8;
const CENTRE_WEIGHT = 2;

/**
 * Share of every biome around (x, z): centre ×2 plus `RING_POINTS` samples at `blendM / 2`.
 * `out` is indexed like `BIOMES` and sums to 1.
 */
export function moodWeights(
  sampler: BiomeSampler | null,
  x: number,
  z: number,
  blendM: number,
  out: Float32Array = new Float32Array(BIOMES.length),
): Float32Array {
  out.fill(0);
  if (!sampler) {
    out[0] = 1;
    return out;
  }
  const total = CENTRE_WEIGHT + RING_POINTS;
  const add = (biome: Biome, w: number) => {
    const i = BIOMES.indexOf(biome);
    out[i] = (out[i] ?? 0) + w;
  };
  add(sampler(x, z), CENTRE_WEIGHT / total);
  const r = blendM / 2;
  for (let i = 0; i < RING_POINTS; i++) {
    const a = (i / RING_POINTS) * Math.PI * 2;
    const biome = sampler(x + Math.cos(a) * r, z + Math.sin(a) * r);
    add(biome, 1 / total);
  }
  return out;
}

/** Index of the largest weight. */
export function dominantIndex(weights: ArrayLike<number>): number {
  let best = 0;
  for (let i = 1; i < weights.length; i++) {
    if ((weights[i] ?? 0) > (weights[best] ?? 0)) best = i;
  }
  return best;
}

/** A mood with its colours parsed (linear RGB) and particle shares as an array. */
export interface MoodLook {
  fogTint: Color;
  fogDensity: number;
  gradeTint: Color;
  exposure: number;
  /** Indexed like `PARTICLE_KINDS`. */
  particles: Float32Array;
}

export function createMoodLook(): MoodLook {
  return {
    fogTint: new Color(1, 1, 1),
    fogDensity: 1,
    gradeTint: new Color(1, 1, 1),
    exposure: 1,
    particles: new Float32Array(PARTICLE_KINDS.length),
  };
}

/** Neutral mood for biomes without an entry. */
export const NEUTRAL_MOOD: Readonly<MoodLook> = createMoodLook();

export function parseMood(mood: BiomeMood): MoodLook {
  const look = createMoodLook();
  look.fogTint.set(mood.fog_tint);
  look.fogDensity = mood.fog_density;
  look.gradeTint.set(mood.grade_tint);
  look.exposure = mood.exposure;
  PARTICLE_KINDS.forEach((kind: ParticleKind, i) => {
    look.particles[i] = mood.particles[kind] ?? 0;
  });
  return look;
}

/** Weighted blend of the moods (`moods` indexed like `BIOMES`; null = neutral). */
export function blendMoods(
  moods: readonly (MoodLook | null)[],
  weights: ArrayLike<number>,
  out: MoodLook,
): MoodLook {
  out.fogTint.setRGB(0, 0, 0);
  out.gradeTint.setRGB(0, 0, 0);
  out.fogDensity = 0;
  out.exposure = 0;
  out.particles.fill(0);
  let total = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i] ?? 0;
    if (w <= 0) continue;
    const mood = moods[i] ?? NEUTRAL_MOOD;
    total += w;
    out.fogTint.r += mood.fogTint.r * w;
    out.fogTint.g += mood.fogTint.g * w;
    out.fogTint.b += mood.fogTint.b * w;
    out.gradeTint.r += mood.gradeTint.r * w;
    out.gradeTint.g += mood.gradeTint.g * w;
    out.gradeTint.b += mood.gradeTint.b * w;
    out.fogDensity += mood.fogDensity * w;
    out.exposure += mood.exposure * w;
    for (let k = 0; k < out.particles.length; k++) {
      out.particles[k] = (out.particles[k] ?? 0) + (mood.particles[k] ?? 0) * w;
    }
  }
  if (total <= 0) {
    out.fogTint.setRGB(1, 1, 1);
    out.gradeTint.setRGB(1, 1, 1);
    out.fogDensity = 1;
    out.exposure = 1;
    return out;
  }
  out.fogTint.multiplyScalar(1 / total);
  out.gradeTint.multiplyScalar(1 / total);
  out.fogDensity /= total;
  out.exposure /= total;
  for (let k = 0; k < out.particles.length; k++) {
    out.particles[k] = (out.particles[k] ?? 0) / total;
  }
  return out;
}

/** How one weather changes the scene (multipliers; 1 / 0 = unchanged). */
export interface WeatherLook {
  /** Sun (and moon) light multiplier. */
  readonly light: number;
  /** Hemisphere light multiplier. */
  readonly ambient: number;
  /** Height fog density multiplier. */
  readonly fog: number;
  /** Added to the cloud coverage. */
  readonly clouds: number;
  /** Fog colour is pulled towards this colour (sRGB hex) by `tintAmount`. */
  readonly tint: string;
  readonly tintAmount: number;
  /** Desaturation of the sky and fog colours (0–1). */
  readonly grey: number;
  /** Wet ground 0–1. */
  readonly wetness: number;
  /** Rain intensity 0–1 (drops around the camera). */
  readonly rain: number;
  /** Extra ash particles share (ash storm). */
  readonly ash: number;
  /** Exposure multiplier. */
  readonly exposure: number;
}

export const WEATHER_LOOKS: Readonly<Record<WeatherKind, WeatherLook>> = {
  clear: {
    light: 1,
    ambient: 1,
    fog: 1,
    clouds: 0,
    tint: '#ffffff',
    tintAmount: 0,
    grey: 0,
    wetness: 0,
    rain: 0,
    ash: 0,
    exposure: 1,
  },
  cloudy: {
    light: 0.5,
    ambient: 0.95,
    fog: 1.3,
    clouds: 0.38,
    tint: '#b9c2cc',
    tintAmount: 0.25,
    grey: 0.35,
    wetness: 0,
    rain: 0,
    ash: 0,
    exposure: 1.06,
  },
  rain: {
    light: 0.22,
    ambient: 0.85,
    fog: 2,
    clouds: 0.62,
    tint: '#8d99a6',
    tintAmount: 0.45,
    grey: 0.6,
    wetness: 1,
    rain: 1,
    ash: 0,
    exposure: 1.12,
  },
  fog: {
    light: 0.65,
    ambient: 1.05,
    // Round 3: 4 (was 6.5): fog weather keeps silhouettes in 3–4 depth layers.
    fog: 4,
    clouds: 0.18,
    tint: '#d6dde2',
    tintAmount: 0.35,
    grey: 0.3,
    wetness: 0.25,
    rain: 0,
    ash: 0,
    exposure: 1.04,
  },
  ashstorm: {
    light: 0.42,
    ambient: 0.9,
    fog: 3.2,
    clouds: 0.3,
    tint: '#a8643c',
    tintAmount: 0.55,
    grey: 0.1,
    wetness: 0,
    rain: 0,
    ash: 0.6,
    exposure: 1.08,
  },
};

/** Weather weights (indexed like `WEATHER_KINDS`) blended into one look. */
export interface BlendedWeather {
  light: number;
  ambient: number;
  fog: number;
  clouds: number;
  tint: Color;
  tintAmount: number;
  grey: number;
  wetness: number;
  rain: number;
  ash: number;
  exposure: number;
}

export function createBlendedWeather(): BlendedWeather {
  return {
    light: 1,
    ambient: 1,
    fog: 1,
    clouds: 0,
    tint: new Color(1, 1, 1),
    tintAmount: 0,
    grey: 0,
    wetness: 0,
    rain: 0,
    ash: 0,
    exposure: 1,
  };
}

const tintScratch = new Color();

export function blendWeather(weights: ArrayLike<number>, out: BlendedWeather): BlendedWeather {
  let total = 0;
  for (let i = 0; i < WEATHER_KINDS.length; i++) total += Math.max(weights[i] ?? 0, 0);
  if (total <= 0) total = 1;
  out.light = 0;
  out.ambient = 0;
  out.fog = 0;
  out.clouds = 0;
  out.tint.setRGB(0, 0, 0);
  out.tintAmount = 0;
  out.grey = 0;
  out.wetness = 0;
  out.rain = 0;
  out.ash = 0;
  out.exposure = 0;
  WEATHER_KINDS.forEach((kind, i) => {
    const w = Math.max(weights[i] ?? 0, 0) / total;
    if (w === 0) return;
    const look = WEATHER_LOOKS[kind];
    out.light += look.light * w;
    out.ambient += look.ambient * w;
    out.fog += look.fog * w;
    out.clouds += look.clouds * w;
    tintScratch.set(look.tint);
    // Tint weighted by how strongly each weather tints.
    out.tint.r += tintScratch.r * w * look.tintAmount;
    out.tint.g += tintScratch.g * w * look.tintAmount;
    out.tint.b += tintScratch.b * w * look.tintAmount;
    out.tintAmount += look.tintAmount * w;
    out.grey += look.grey * w;
    out.wetness += look.wetness * w;
    out.rain += look.rain * w;
    out.ash += look.ash * w;
    out.exposure += look.exposure * w;
  });
  if (out.tintAmount > 0) out.tint.multiplyScalar(1 / out.tintAmount);
  else out.tint.setRGB(1, 1, 1);
  return out;
}

/** Desaturates `color` towards its luminance by `amount` (0–1), in place. */
export function desaturate(color: Color, amount: number): Color {
  if (amount <= 0) return color;
  const l = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
  color.r += (l - color.r) * amount;
  color.g += (l - color.g) * amount;
  color.b += (l - color.b) * amount;
  return color;
}
