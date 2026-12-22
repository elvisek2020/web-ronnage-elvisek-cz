/**
 * M6.2 day cycle (docs/milestones/M6.2.md §11.2, ADR 0041): sun and moon paths and the keyframe
 * interpolation of `content/visuals/atmosphere.yaml`. Pure (tested); colours are linear RGB.
 *
 * Sun path: rises in the east (+x) at t = 0.25, culminates in the south (+z) at t = 0.5 with
 * `SUN_NOON_ELEVATION_DEG`, sets in the west (−x) at t = 0.75 and passes below the northern
 * horizon at night. The moon is exactly opposite.
 */
import type { DayKeyframe } from '@ronnage/content-schema';
import { Color, Vector3 } from 'three';

/** Elevation of the sun at noon (degrees). */
export const SUN_NOON_ELEVATION_DEG = 60;

const NOON_TILT = (SUN_NOON_ELEVATION_DEG * Math.PI) / 180;

/** Unit vector from the ground towards the sun at time of day `t` (0–1). */
export function sunDirectionAt(t: number, out = new Vector3()): Vector3 {
  const angle = (t - 0.25) * Math.PI * 2;
  const s = Math.sin(angle);
  return out.set(Math.cos(angle), s * Math.sin(NOON_TILT), s * Math.cos(NOON_TILT)).normalize();
}

/** Unit vector towards the moon (opposite the sun). */
export function moonDirectionAt(t: number, out = new Vector3()): Vector3 {
  return sunDirectionAt(t, out).negate();
}

/** Elevation above the horizon (degrees) of a unit direction. */
export function elevationDeg(direction: Vector3): number {
  return (Math.asin(Math.min(Math.max(direction.y, -1), 1)) * 180) / Math.PI;
}

/** Interpolated look of one moment of the day (every colour linear RGB). */
export interface DayLook {
  sunColor: Color;
  sunIntensity: number;
  moonColor: Color;
  moonIntensity: number;
  hemiSky: Color;
  hemiGround: Color;
  hemiIntensity: number;
  zenith: Color;
  horizon: Color;
  sunGlow: Color;
  fogColor: Color;
  exposure: number;
  stars: number;
  lights: number;
}

export function createDayLook(): DayLook {
  return {
    sunColor: new Color(),
    sunIntensity: 0,
    moonColor: new Color(),
    moonIntensity: 0,
    hemiSky: new Color(),
    hemiGround: new Color(),
    hemiIntensity: 0,
    zenith: new Color(),
    horizon: new Color(),
    sunGlow: new Color(),
    fogColor: new Color(),
    exposure: 1,
    stars: 0,
    lights: 0,
  };
}

/** Keyframes with their colours parsed once (YAML hex → linear `Color`). */
export interface ParsedKeyframe {
  readonly at: number;
  readonly name: string;
  readonly look: DayLook;
}

export function parseKeyframes(keyframes: readonly DayKeyframe[]): ParsedKeyframe[] {
  return keyframes.map((key) => {
    const look = createDayLook();
    look.sunColor.set(key.sun.color);
    look.sunIntensity = key.sun.intensity;
    look.moonColor.set(key.moon.color);
    look.moonIntensity = key.moon.intensity;
    look.hemiSky.set(key.hemisphere.sky);
    look.hemiGround.set(key.hemisphere.ground);
    look.hemiIntensity = key.hemisphere.intensity;
    look.zenith.set(key.sky.zenith);
    look.horizon.set(key.sky.horizon);
    look.sunGlow.set(key.sky.sun_glow);
    look.fogColor.set(key.fog_color);
    look.exposure = key.exposure;
    look.stars = key.stars;
    look.lights = key.lights;
    return { at: key.at, name: key.name, look };
  });
}

/**
 * The two keyframes around `t` and the blend weight between them (wrapping past midnight).
 * `keys` is sorted by `at` (the schema enforces it) and non-empty.
 */
export function keyframeSpan(
  keys: readonly { at: number }[],
  t: number,
): { from: number; to: number; weight: number } {
  const n = keys.length;
  const time = t - Math.floor(t);
  let to = keys.findIndex((key) => key.at > time);
  if (to < 0) to = 0;
  const from = (to - 1 + n) % n;
  const a = keys[from]?.at ?? 0;
  let b = keys[to]?.at ?? 0;
  let x = time;
  if (b <= a) {
    // Span across midnight.
    b += 1;
    if (x < a) x += 1;
  }
  const span = b - a;
  const weight = span > 0 ? Math.min(Math.max((x - a) / span, 0), 1) : 0;
  return { from, to, weight };
}

/** Smoothstep easing of the keyframe weight: no visible kinks at the keys. */
function ease(w: number): number {
  return w * w * (3 - 2 * w);
}

const lerp = (a: number, b: number, w: number) => a + (b - a) * w;

/** Writes the interpolated look at `t` into `out`. */
export function sampleDayLook(keys: readonly ParsedKeyframe[], t: number, out: DayLook): DayLook {
  if (keys.length === 0) return out;
  const { from, to, weight } = keyframeSpan(keys, t);
  const a = (keys[from] as ParsedKeyframe).look;
  const b = (keys[to] as ParsedKeyframe).look;
  const w = ease(weight);
  out.sunColor.lerpColors(a.sunColor, b.sunColor, w);
  out.sunIntensity = lerp(a.sunIntensity, b.sunIntensity, w);
  out.moonColor.lerpColors(a.moonColor, b.moonColor, w);
  out.moonIntensity = lerp(a.moonIntensity, b.moonIntensity, w);
  out.hemiSky.lerpColors(a.hemiSky, b.hemiSky, w);
  out.hemiGround.lerpColors(a.hemiGround, b.hemiGround, w);
  out.hemiIntensity = lerp(a.hemiIntensity, b.hemiIntensity, w);
  out.zenith.lerpColors(a.zenith, b.zenith, w);
  out.horizon.lerpColors(a.horizon, b.horizon, w);
  out.sunGlow.lerpColors(a.sunGlow, b.sunGlow, w);
  out.fogColor.lerpColors(a.fogColor, b.fogColor, w);
  out.exposure = lerp(a.exposure, b.exposure, w);
  out.stars = lerp(a.stars, b.stars, w);
  out.lights = lerp(a.lights, b.lights, w);
  return out;
}

/**
 * Visibility of a light source by its elevation: 0 below `fromDeg`, 1 above `toDeg`, smooth in
 * between (the sun fades out under 5° and hands over to the moon).
 */
export function horizonFade(elevation: number, fromDeg: number, toDeg: number): number {
  const x = Math.min(Math.max((elevation - fromDeg) / (toDeg - fromDeg), 0), 1);
  return x * x * (3 - 2 * x);
}
