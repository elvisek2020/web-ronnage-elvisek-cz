/**
 * M6.3 (docs/milestones/M6.3.md §2.5): the brighter daytime of a region. A mood of
 * `content/visuals/atmosphere.yaml` may carry a `day` look (sunny port: whiter sun, bluer sky, a
 * stronger fill, a weaker vignette). It fades in after sunrise and out before the golden hour, so
 * dawn, sunset and night stay those of the shared day cycle, and it blends over region borders like
 * the mood itself. A `night` look does the same between dusk and dawn (a dim, less violet moon over the
 * harbour, so lamps and windows carry the picture), a `sunset` look between the two (peach sky over the bay).
 * Pure (tested).
 */
import type { Atmosphere as AtmosphereVisuals, Biome } from '@ronnage/content-schema';
import { Color } from 'three';
import type { DayLook } from './day-cycle';

/** The day look fades in and out between these times of day. */
const WINDOW: readonly [number, number, number, number] = [0.265, 0.34, 0.665, 0.725];

const smooth = (x: number, from: number, to: number): number => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Share (0–1) of the region's own day look at time of day `t`. */
export const regionDayShare = (t: number): number =>
  smooth(t, WINDOW[0], WINDOW[1]) * (1 - smooth(t, WINDOW[2], WINDOW[3]));

/** Share (0–1) of the region's own night look at time of day `t`. */
export const regionNightShare = (t: number): number =>
  t < 0.5 ? 1 - smooth(t, 0.2, 0.25) : smooth(t, 0.752, 0.795);

/** Share (0–1) of the region's own sunset at time of day `t`: in after the golden hour, out into dusk. */
export const regionSunsetShare = (t: number): number =>
  smooth(t, 0.68, 0.718) * (1 - smooth(t, 0.738, 0.756));

interface PostLook {
  vignetteDarkness: number;
  readonly grade: { warmth: number; contrast: number; saturation: number; splitTone?: number };
}

export interface RegionDay {
  /** Follows the region under the focus (`weights` indexed like `biomes`); `k` = easing 0–1. */
  follow(weights: ArrayLike<number>, k: number): void;
  /** Mixes the region's day into the sampled look of the shared cycle. */
  apply(look: DayLook, t: number): void;
  /** Multiplier of the fog density at time `t`. */
  fog(t: number): number;
  /** The same for vignette and grade, after the shared values are set. */
  applyPost(post: PostLook, t: number): void;
}

export function createRegionDay(visuals: AtmosphereVisuals, biomes: readonly Biome[]): RegionDay {
  const entries = biomes.flatMap((biome, index) => {
    const day = visuals.moods[biome]?.day;
    if (!day) return [];
    return [
      {
        index,
        day,
        sun: new Color(day.sun),
        hemiSky: new Color(day.hemisphere.sky),
        hemiGround: new Color(day.hemisphere.ground),
        zenith: new Color(day.sky.zenith),
        horizon: new Color(day.sky.horizon),
        share: 0,
      },
    ];
  });
  const nights = biomes.flatMap((biome, index) => {
    const night = visuals.moods[biome]?.night;
    if (!night) return [];
    return [
      {
        index,
        night,
        moon: new Color(night.moon),
        hemiSky: new Color(night.hemisphere.sky),
        hemiGround: new Color(night.hemisphere.ground),
        zenith: new Color(night.sky.zenith),
        horizon: new Color(night.sky.horizon),
        share: 0,
      },
    ];
  });
  const sunsets = biomes.flatMap((biome, index) => {
    const sunset = visuals.moods[biome]?.sunset;
    if (!sunset) return [];
    return [
      {
        index,
        sunset,
        hemiSky: new Color(sunset.hemisphere.sky),
        hemiGround: new Color(sunset.hemisphere.ground),
        zenith: new Color(sunset.sky.zenith),
        horizon: new Color(sunset.sky.horizon),
        glow: new Color(sunset.sky.sun_glow),
        fog: new Color(sunset.fog_color),
        share: 0,
      },
    ];
  });
  const regions: { readonly index: number; share: number }[] = [...entries, ...nights, ...sunsets];
  const mix = (from: number, to: number, w: number) => from + (to - from) * w;
  const applyNight = (look: DayLook, t: number) => {
    const window = regionNightShare(t);
    if (window <= 0) return;
    for (const { night, share, ...c } of nights) {
      const w = window * share;
      if (w <= 1e-3) continue;
      look.moonColor.lerp(c.moon, w);
      look.moonIntensity *= mix(1, night.moon_gain, w);
      look.hemiSky.lerp(c.hemiSky, w);
      look.hemiGround.lerp(c.hemiGround, w);
      look.hemiIntensity *= mix(1, night.hemisphere_gain, w);
      look.zenith.lerp(c.zenith, w);
      look.horizon.lerp(c.horizon, w);
      look.fogColor.lerp(c.horizon, w * 0.6);
    }
  };
  const applySunset = (look: DayLook, t: number) => {
    const window = regionSunsetShare(t);
    if (window <= 0) return;
    for (const { sunset, share, ...c } of sunsets) {
      const w = window * share;
      if (w <= 1e-3) continue;
      look.sunIntensity *= mix(1, sunset.sun_gain, w);
      look.hemiSky.lerp(c.hemiSky, w);
      look.hemiGround.lerp(c.hemiGround, w);
      look.hemiIntensity *= mix(1, sunset.hemisphere_gain, w);
      look.zenith.lerp(c.zenith, w);
      look.horizon.lerp(c.horizon, w);
      look.sunGlow.lerp(c.glow, w);
      look.fogColor.lerp(c.fog, w);
      look.exposure *= mix(1, sunset.exposure, w);
    }
  };
  return {
    follow(weights, k) {
      for (const entry of regions) entry.share = mix(entry.share, weights[entry.index] ?? 0, k);
    },
    apply(look, t) {
      applyNight(look, t);
      applySunset(look, t);
      const window = regionDayShare(t);
      if (window <= 0) return;
      for (const { day, share, ...c } of entries) {
        const w = window * share;
        if (w <= 1e-3) continue;
        look.sunColor.lerp(c.sun, w);
        look.sunIntensity *= mix(1, day.sun_gain, w);
        look.hemiSky.lerp(c.hemiSky, w);
        look.hemiGround.lerp(c.hemiGround, w);
        look.hemiIntensity = mix(look.hemiIntensity, day.hemisphere.intensity, w);
        look.zenith.lerp(c.zenith, w);
        look.horizon.lerp(c.horizon, w);
        look.fogColor.lerp(c.horizon, w * 0.6);
        look.exposure *= mix(1, day.exposure, w);
      }
    },
    fog(t) {
      const window = regionDayShare(t);
      return entries.reduce((k, { day, share }) => k * mix(1, day.fog, window * share), 1);
    },
    applyPost(post, t) {
      const evening = regionSunsetShare(t);
      for (const { sunset, share } of sunsets)
        post.vignetteDarkness = mix(post.vignetteDarkness, sunset.vignette, evening * share);
      const window = regionDayShare(t);
      if (window <= 0) return;
      for (const { day, share } of entries) {
        const w = window * share;
        post.vignetteDarkness = mix(post.vignetteDarkness, day.vignette, w);
        post.grade.warmth = mix(post.grade.warmth, day.warmth, w);
        post.grade.contrast = mix(post.grade.contrast, day.contrast, w);
        post.grade.saturation *= mix(1, day.saturation, w);
        post.grade.splitTone = mix(post.grade.splitTone ?? 0, day.split_tone, w);
      }
    },
  };
}
