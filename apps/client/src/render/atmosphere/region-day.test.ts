import { AtmosphereSchema, BIOMES } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createDayLook, parseKeyframes, sampleDayLook } from './day-cycle';
import { fakeAtmosphere } from './fake-atmosphere';
import { glowStrength } from './night-lights';
import { createRegionDay, regionDayShare, regionNightShare, regionSunsetShare } from './region-day';

const visuals = fakeAtmosphere();
visuals.moods.harbor_vale = {
  fog_tint: '#ffffff',
  fog_density: 1,
  grade_tint: '#ffffff',
  exposure: 1,
  particles: {},
  weather: { clear: 1 },
  day: {
    exposure: 1.2,
    sun: '#ffffff',
    sun_gain: 1.1,
    hemisphere: { sky: '#a6cbf4', ground: '#9a917f', intensity: 1.3 },
    sky: { zenith: '#2a74d6', horizon: '#c4def4' },
    fog: 0.5,
    vignette: 0.6,
    contrast: 1.2,
    saturation: 1.1,
    warmth: 0,
    split_tone: 0.2,
  },
};
const keys = parseKeyframes(visuals.keyframes);
const only = (biome: (typeof BIOMES)[number]) =>
  Float32Array.from(BIOMES, (b) => (b === biome ? 1 : 0));
const lookAt = (t: number) => sampleDayLook(keys, t, createDayLook());

describe('region day (M6.3): the sunny port', () => {
  it('is full around noon and gone at dawn, sunset and night', () => {
    for (const t of [0.35, 0.5, 0.65]) expect(regionDayShare(t)).toBeCloseTo(1, 1);
    for (const t of [0, 0.25, 0.727, 0.737, 0.8]) expect(regionDayShare(t)).toBe(0);
  });

  it('lights Kotvín brighter and whiter by day and leaves the other regions alone', () => {
    const day = createRegionDay(visuals, BIOMES);
    const base = lookAt(0.45);
    const valley = lookAt(0.45);
    day.follow(only('valley'), 1);
    day.apply(valley, 0.45);
    expect(valley).toEqual(base);
    expect(day.fog(0.45)).toBe(1);
    const port = lookAt(0.45);
    day.follow(only('harbor_vale'), 1);
    day.apply(port, 0.45);
    expect(port.exposure).toBeGreaterThan(base.exposure);
    expect(port.hemiIntensity).toBeGreaterThan(base.hemiIntensity);
    expect(port.sunColor.b).toBeGreaterThan(base.sunColor.b);
    expect(day.fog(0.45)).toBeLessThan(1);
    const sunset = lookAt(0.737);
    day.apply(sunset, 0.737);
    expect(sunset).toEqual(lookAt(0.737));
  });

  it('eases over a region border', () => {
    const day = createRegionDay(visuals, BIOMES);
    day.follow(only('harbor_vale'), 0.5);
    const half = lookAt(0.5);
    day.apply(half, 0.5);
    day.follow(only('harbor_vale'), 1);
    const full = lookAt(0.5);
    day.apply(full, 0.5);
    expect(half.exposure).toBeGreaterThan(lookAt(0.5).exposure);
    expect(half.exposure).toBeLessThan(full.exposure);
  });

  it('dims the port at night with its own moon and leaves the day and the other regions alone', () => {
    const port = structuredClone(visuals);
    const mood = port.moods.harbor_vale;
    if (mood)
      mood.night = {
        moon: '#8fa3bd',
        moon_gain: 0.7,
        hemisphere: { sky: '#48637d', ground: '#25272b' },
        hemisphere_gain: 0.8,
        sky: { zenith: '#07101c', horizon: '#1d3344' },
      };
    expect(AtmosphereSchema.safeParse(port).success).toBe(true);
    for (const t of [0, 0.02, 0.19, 0.8, 0.99]) expect(regionNightShare(t)).toBe(1);
    for (const t of [0.26, 0.5, 0.75]) expect(regionNightShare(t)).toBe(0);
    const region = createRegionDay(port, BIOMES);
    const night = lookAt(0.02);
    region.follow(only('valley'), 1);
    region.apply(night, 0.02);
    expect(night).toEqual(lookAt(0.02));
    region.follow(only('harbor_vale'), 1);
    region.apply(night, 0.02);
    expect(night.moonIntensity).toBeCloseTo(lookAt(0.02).moonIntensity * 0.7, 5);
    expect(night.hemiIntensity).toBeLessThan(lookAt(0.02).hemiIntensity);
    const dusk = lookAt(0.737);
    region.apply(dusk, 0.737);
    expect(dusk).toEqual(lookAt(0.737));
  });

  it('gives the port its own sunset and leaves noon, night and the other regions alone', () => {
    const port = structuredClone(visuals);
    const mood = port.moods.harbor_vale;
    if (mood)
      mood.sunset = {
        exposure: 1.2,
        sun_gain: 1.1,
        hemisphere: { sky: '#ccaec8', ground: '#8f6e5c' },
        hemisphere_gain: 1.3,
        sky: { zenith: '#5068b0', horizon: '#f6bca4', sun_glow: '#ff9c52' },
        fog_color: '#cda6ac',
        vignette: 0.6,
      };
    expect(AtmosphereSchema.safeParse(port).success).toBe(true);
    for (const t of [0.72, 0.73, 0.738]) expect(regionSunsetShare(t)).toBeCloseTo(1, 5);
    for (const t of [0, 0.5, 0.68, 0.757, 0.9]) expect(regionSunsetShare(t)).toBe(0);
    const region = createRegionDay(port, BIOMES);
    const evening = lookAt(0.73);
    region.follow(only('valley'), 1);
    region.apply(evening, 0.73);
    expect(evening).toEqual(lookAt(0.73));
    region.follow(only('harbor_vale'), 1);
    region.apply(evening, 0.73);
    expect(evening.horizon.r).toBeGreaterThan(evening.horizon.b * 1.5);
    expect(evening.exposure).toBeCloseTo(lookAt(0.73).exposure * 1.2, 5);
    const post = {
      vignetteDarkness: 1,
      grade: { warmth: 0.05, contrast: 1.1, saturation: 1, splitTone: 0.5 },
    };
    region.applyPost(post, 0.73);
    expect(post.vignetteDarkness).toBeCloseTo(0.6, 5);
  });

  it('softens the vignette and the grade of the port by day only', () => {
    const day = createRegionDay(visuals, BIOMES);
    day.follow(only('harbor_vale'), 1);
    const post = () => ({
      vignetteDarkness: 1,
      grade: { warmth: 0.05, contrast: 1.1, saturation: 1, splitTone: 0.5 },
    });
    const noon = post();
    day.applyPost(noon, 0.5);
    expect(noon.vignetteDarkness).toBeCloseTo(0.6, 5);
    expect(noon.grade.splitTone).toBeCloseTo(0.2, 5);
    expect(noon.grade.saturation).toBeCloseTo(1.1, 5);
    const night = post();
    day.applyPost(night, 0.9);
    expect(night).toEqual(post());
  });

  it('is an optional part of the content schema', () => {
    expect(AtmosphereSchema.safeParse(visuals).success).toBe(true);
    expect(AtmosphereSchema.safeParse(fakeAtmosphere()).success).toBe(true);
  });

  it('draws no halo of a lamp while the lights only glimmer', () => {
    // The day cycle keeps 0–5 % of the lights through the morning and the afternoon.
    for (const lights of [0, 0.036, 0.05, 0.09]) expect(glowStrength(lights)).toBe(0);
    expect(glowStrength(0.55)).toBeGreaterThan(0.4);
    expect(glowStrength(1)).toBe(1);
  });
});
