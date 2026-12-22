import { BIOMES, WEATHER_KINDS, encodeGroundRuns } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { fakeAtmosphere } from './fake-atmosphere';
import {
  biomeSamplerOf,
  blendMoods,
  blendWeather,
  createBlendedWeather,
  createMoodLook,
  desaturate,
  dominantIndex,
  moodWeights,
  parseMood,
} from './moods';
import { Color } from 'three';

describe('region moods (M6.2 §11.5)', () => {
  const grid = {
    cell_size_m: 8,
    cols: 4,
    rows: 2,
    palette: ['valley', 'marsh'] as ('valley' | 'marsh')[],
    runs: encodeGroundRuns([0, 0, 1, 1, 0, 0, 1, 1]),
  };

  it('samples the biome grid and clamps outside it', () => {
    const at = biomeSamplerOf(grid);
    expect(at(1, 1)).toBe('valley');
    expect(at(20, 1)).toBe('marsh');
    expect(at(-50, 100)).toBe('valley');
    expect(at(500, -3)).toBe('marsh');
  });

  it('blends across a border over mood_blend_m', () => {
    const at = biomeSamplerOf(grid);
    const deep = moodWeights(at, 2, 8, 4);
    expect(deep[BIOMES.indexOf('valley')]).toBeCloseTo(1);
    const border = moodWeights(at, 16, 8, 8);
    const valley = border[BIOMES.indexOf('valley')]!;
    const marsh = border[BIOMES.indexOf('marsh')]!;
    expect(valley).toBeGreaterThan(0.2);
    expect(marsh).toBeGreaterThan(0.2);
    expect(valley + marsh).toBeCloseTo(1);
    expect(moodWeights(null, 0, 0, 40)[0]).toBe(1);
  });

  it('mixes the moods by weight', () => {
    const atmosphere = fakeAtmosphere();
    const moods = BIOMES.map((b) => (atmosphere.moods[b] ? parseMood(atmosphere.moods[b]) : null));
    const weights = new Float32Array(BIOMES.length);
    weights[BIOMES.indexOf('valley')] = 0.5;
    weights[BIOMES.indexOf('marsh')] = 0.5;
    const out = blendMoods(moods, weights, createMoodLook());
    expect(out.fogDensity).toBeCloseTo(1.5);
    expect(out.exposure).toBeCloseTo(0.95);
    // Biomes without a mood count as neutral.
    weights.fill(0);
    weights[BIOMES.indexOf('heath')] = 1;
    expect(blendMoods(moods, weights, createMoodLook()).fogDensity).toBe(1);
    expect(dominantIndex([0.1, 0.6, 0.3])).toBe(1);
  });

  it('blends weather looks', () => {
    const weights = new Float32Array(WEATHER_KINDS.length);
    weights[WEATHER_KINDS.indexOf('clear')] = 1;
    const clear = blendWeather(weights, createBlendedWeather());
    expect([clear.light, clear.fog, clear.rain, clear.tintAmount]).toEqual([1, 1, 0, 0]);
    weights.fill(0);
    weights[WEATHER_KINDS.indexOf('rain')] = 0.5;
    weights[WEATHER_KINDS.indexOf('clear')] = 0.5;
    const half = blendWeather(weights, createBlendedWeather());
    expect(half.rain).toBeCloseTo(0.5);
    expect(half.light).toBeGreaterThan(0.5);
    expect(half.light).toBeLessThan(1);
  });

  it('desaturates towards the luminance', () => {
    const c = desaturate(new Color(1, 0, 0), 1);
    expect(c.r).toBeCloseTo(c.g);
    expect(c.g).toBeCloseTo(c.b);
  });
});
