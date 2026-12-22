/**
 * Test double of `content/visuals/atmosphere.yaml` (M6.2, not used by the app): two keyframes,
 * three moods, round numbers; validated against the content schema in atmosphere.test.ts.
 */
import type { Atmosphere as AtmosphereVisuals } from '@ronnage/content-schema';

export function fakeAtmosphere(): AtmosphereVisuals {
  return {
    day_length_s: 2880,
    time_offset_s: 0,
    night_exposure_floor: 0.8,
    keyframes: [
      {
        at: 0,
        name: 'night',
        sun: { color: '#ff9a5a', intensity: 0 },
        moon: { color: '#a0b0f0', intensity: 1 },
        hemisphere: { sky: '#40507a', ground: '#202430', intensity: 1 },
        sky: { zenith: '#050a1a', horizon: '#1a2a48', sun_glow: '#304070' },
        fog_color: '#1c2a44',
        exposure: 1.6,
        stars: 1,
        lights: 1,
      },
      {
        at: 0.5,
        name: 'noon',
        sun: { color: '#fff4de', intensity: 3 },
        moon: { color: '#a0b0f0', intensity: 0 },
        hemisphere: { sky: '#cfe3ff', ground: '#5f5a3e', intensity: 1 },
        sky: { zenith: '#3a82d2', horizon: '#cde2ee', sun_glow: '#fff6dc' },
        fog_color: '#d0e2ec',
        exposure: 1,
        stars: 0,
        lights: 0,
      },
    ],
    fog: { density: 0.003, height_falloff_m: 30, sun_scatter: 0.5 },
    clouds: { coverage: 0.4, speed_mps: 6, scale_m: 300, shadow_strength: 0.5 },
    weather: { seed: 7, slot_s: 900, blend_s: 60, max_rain_share: 0.2 },
    mood_blend_m: 40,
    moods: {
      valley: {
        fog_tint: '#ffffff',
        fog_density: 1,
        grade_tint: '#ffffff',
        exposure: 1,
        particles: { pollen: 0.2 },
        weather: { clear: 1 },
      },
      marsh: {
        fog_tint: '#d0e0c8',
        fog_density: 2,
        grade_tint: '#e0f0d8',
        exposure: 0.9,
        particles: { mist: 0.4, fireflies: 0.2 },
        weather: { fog: 1 },
      },
      ash_waste: {
        fog_tint: '#e8c0a0',
        fog_density: 1.5,
        grade_tint: '#ffe0c8',
        exposure: 1,
        particles: { ash: 0.4, embers: 0.3 },
        weather: { ashstorm: 1 },
      },
    },
    post: {
      bloom: { strength: 0.4, radius: 0.5, threshold: 2 },
      vignette: { offset: 1, darkness: 1 },
      grade: { contrast: 1.1, saturation: 1.1, warmth: 0.05, lift: 0.01 },
    },
  };
}
