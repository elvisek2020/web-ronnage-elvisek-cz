/**
 * M6.2 (docs/milestones/M6.2.md §11.3, §11.6): deterministic time of day and weather from the wall
 * clock - every client shows the same sky without any server message. Pure; `epochMs` is passed
 * in (`WorldContext.clock`, M6.5; the clock of the computer until the server says its time).
 */
import { WEATHER_KINDS, type WeatherKind } from '@ronnage/content-schema';

/** Time of day in [0, 1): 0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset. */
export function timeOfDayAt(epochMs: number, dayLengthS: number, offsetS: number): number {
  const days = (epochMs / 1000 + offsetS) / dayLengthS;
  return days - Math.floor(days);
}

export type DayPhase = 'night' | 'dawn' | 'day' | 'golden' | 'dusk';

/** Coarse phase for labels and the photo mode (`ui.world.time_*`). */
export function dayPhaseOf(timeOfDay: number): DayPhase {
  const t = timeOfDay - Math.floor(timeOfDay);
  if (t < 0.21 || t >= 0.81) return 'night';
  if (t < 0.29) return 'dawn';
  if (t < 0.66) return 'day';
  if (t < 0.74) return 'golden';
  return 'dusk';
}

function hash01(a: number, b: number, c: number): number {
  let h =
    Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77) ^ Math.imul(c | 0, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4_294_967_296;
}

/**
 * Weather of a biome in the slot containing `epochMs`: a weighted pick with
 * `hash(seed, slot, biomeIndex)`. The rain weight is capped so that rain gets at most
 * `maxRainShare` of the probability mass. `weights` may be partial (missing = 0); all zero =
 * `clear`. The blend between slots is the caller's (`blend_s` before the slot boundary).
 */
export function weatherAt(
  epochMs: number,
  rules: { seed: number; slot_s: number; max_rain_share: number },
  biomeIndex: number,
  weights: Partial<Record<WeatherKind, number>>,
): WeatherKind {
  const slot = Math.floor(epochMs / 1000 / rules.slot_s);
  let total = 0;
  for (const kind of WEATHER_KINDS) total += Math.max(0, weights[kind] ?? 0);
  if (total <= 0) return 'clear';
  const rain = Math.max(0, weights.rain ?? 0);
  const others = total - rain;
  // Cap rain at maxRainShare of the mass (others keep their ratios).
  const cappedRain =
    others <= 0
      ? rain
      : Math.min(rain, (rules.max_rain_share * others) / (1 - rules.max_rain_share));
  const mass = others + cappedRain;
  let pick = hash01(rules.seed, slot, biomeIndex) * mass;
  for (const kind of WEATHER_KINDS) {
    const weight = kind === 'rain' ? cappedRain : Math.max(0, weights[kind] ?? 0);
    if (pick < weight) return kind;
    pick -= weight;
  }
  return 'clear';
}
