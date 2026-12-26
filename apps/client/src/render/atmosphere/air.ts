/**
 * R2.3 (docs/modules/client-events.md „Řetěz“): what the aftermath of an event does with the air over its places: `calm` = a clear
 * quiet night, the fires of the camps low; `smoke` = smoke that keeps to the ground. Only numbers over what is drawn anyway (fog,
 * light, the ambient particles, the glow of open fires): no light, no mesh, no draw call of its own, so also `low` has it; the
 * particles need a preset that has them. Pure. Presentation tuning in code like `WEATHER_LOOKS` (moods.ts).
 */
import type { AftermathLook, ParticleKind } from '@ronnage/content-schema';
import { Color } from 'three';
import type { BlendedWeather } from './moods';

export interface Air {
  readonly look: AftermathLook;
  /** World metres. */
  readonly places: readonly { readonly x: number; readonly z: number; readonly radius: number }[];
}

/** From the edge of a place the air changes over this way (m): nobody walks through a wall of smoke. */
export const AIR_EDGE_M = 70;

export interface AirShape {
  /** Share of the weather that stays: an ash storm lies down on a quiet night. */
  readonly weather: number;
  /** Factors of the lights and of the fog. */
  readonly light: number;
  readonly ambient: number;
  readonly fog: number;
  readonly exposure: number;
  /** Added to the clouds. */
  readonly clouds: number;
  readonly tint: Color;
  readonly tintAmount: number;
  readonly grey: number;
  /** How high open fires burn. */
  readonly fires: number;
  readonly particles: Readonly<
    Partial<Record<ParticleKind, { readonly keep?: number; readonly add?: number }>>
  >;
}

export const AIR_LOOKS: readonly { readonly look: AftermathLook; readonly shape: AirShape }[] = [
  {
    look: 'calm',
    shape: {
      weather: 0.2,
      light: 1.08,
      ambient: 1.05,
      fog: 0.45,
      exposure: 1.02,
      clouds: -0.18,
      tint: new Color('#ffffff'),
      tintAmount: 0,
      grey: 0,
      fires: 0.3,
      particles: { ash: { keep: 0.2 }, embers: { keep: 0.15 } },
    },
  },
  {
    look: 'smoke',
    shape: {
      weather: 1,
      light: 0.6,
      ambient: 0.92,
      fog: 2.6,
      exposure: 1.04,
      clouds: 0.22,
      tint: new Color('#6d5f57'),
      tintAmount: 0.5,
      grey: 0.3,
      fires: 1.15,
      particles: { mist: { add: 0.3 }, ash: { add: 0.18 }, embers: { keep: 1.2 } },
    },
  },
];

export const NO_AIR: Readonly<Record<AftermathLook, number>> = { calm: 0, smoke: 0 };

/** How much of a look lies over (x, z): 1 inside one of its places, 0 farther than `AIR_EDGE_M` from all of them. */
export function airShare(airs: readonly Air[], look: AftermathLook, x: number, z: number): number {
  let best = 0;
  for (const air of airs) {
    if (air.look !== look) continue;
    for (const place of air.places) {
      const away = Math.hypot(place.x - x, place.z - z) - place.radius;
      const near = Math.min(Math.max(1 - away / AIR_EDGE_M, 0), 1);
      best = Math.max(best, near * near * (3 - 2 * near));
    }
  }
  return best;
}

/** Lays `share` of a look over the blended weather of this frame, in place. */
export function applyAir(weather: BlendedWeather, shape: AirShape, share: number): BlendedWeather {
  const to = (factor: number) => 1 + (factor - 1) * share;
  /** The weather itself, pulled towards a clear day. */
  const settled = (value: number, clear: number) => clear + (value - clear) * to(shape.weather);
  weather.light = settled(weather.light, 1) * to(shape.light);
  weather.ambient = settled(weather.ambient, 1) * to(shape.ambient);
  weather.fog = settled(weather.fog, 1) * to(shape.fog);
  weather.exposure = settled(weather.exposure, 1) * to(shape.exposure);
  weather.clouds = settled(weather.clouds, 0) + shape.clouds * share;
  weather.ash = settled(weather.ash, 0);
  weather.grey = Math.min(1, settled(weather.grey, 0) + shape.grey * share);
  // Two tints: each counts as much as it tints.
  const own = settled(weather.tintAmount, 0);
  const added = shape.tintAmount * share;
  const both = own + added;
  if (both > 0) weather.tint.lerp(shape.tint, added / both);
  weather.tintAmount = Math.min(both, 0.85);
  return weather;
}
