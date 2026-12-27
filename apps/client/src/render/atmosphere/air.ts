/**
 * R2.3 (docs/modules/client-events.md „Řetěz“): what the aftermath of an event does with the air over its places: `calm` = a clear
 * quiet night, the fires of the camps low; `smoke` = smoke that keeps to the ground. Only numbers over what is drawn anyway (fog,
 * light, the ambient particles, the glow of open fires): no light, no mesh, no draw call of its own, so also `low` has it; the
 * particles need a preset that has them. Pure. Presentation tuning in code like `WEATHER_LOOKS` (moods.ts).
 *
 * R2.4 `summit` (docs/modules/client-encounters.md): the top of Černá Hláska from dusk to dawn: warm light on the bare stone, so whoever fights
 * there sees the ground. By day nothing changes. While he fights the sky closes over him, more with every phase (`guardian`, `strength`), and
 * once the fire was let go the air up there is the clearest of the whole land (`released`).
 *
 * P5 `lit` and `fog` (docs/milestones/T2.md §7.4): after „Velká voda“ the shoals lie clear and warm, or under a low thick fog one sees 60 m through. `word`: the air over
 * the stone Zpátky while it speaks, grey and wet.
 */
import type { AftermathLook, ParticleKind } from '@ronnage/content-schema';
import { Color } from 'three';
import type { BlendedWeather } from './moods';

export type AirLook = AftermathLook | 'summit' | 'guardian' | 'released' | 'word';

export interface Air {
  readonly look: AirLook;
  /** World metres. */
  readonly places: readonly { readonly x: number; readonly z: number; readonly radius: number }[];
  /** From the edge of a place it thins out over this way (m); absent = `AIR_EDGE_M`. */
  readonly edgeM?: number;
  /** Share of the look at most (0-1); absent = all of it. */
  readonly strength?: number;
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
  /** Only from dusk to dawn (`regionDayShare`). */
  readonly dark?: true;
  /** How high open fires burn. */
  readonly fires: number;
  readonly particles: Readonly<
    Partial<Record<ParticleKind, { readonly keep?: number; readonly add?: number }>>
  >;
}

export const AIR_LOOKS: readonly { readonly look: AirLook; readonly shape: AirShape }[] = [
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
  {
    look: 'summit',
    shape: {
      weather: 0.5,
      light: 1.35,
      ambient: 2.1,
      fog: 0.7,
      exposure: 1.22,
      clouds: -0.05,
      tint: new Color('#ffb27a'),
      tintAmount: 0.16,
      grey: 0,
      dark: true,
      fires: 1,
      particles: { embers: { add: 0.2 }, mist: { keep: 0.4 } },
    },
  },
  {
    // Darker than the evening, never so dark that a mark or a face is lost: he, his marks and the hem give the light.
    look: 'guardian',
    shape: {
      weather: 0.35,
      light: 0.5,
      ambient: 0.74,
      fog: 1.5,
      exposure: 0.94,
      clouds: 0.4,
      tint: new Color('#b4461c'),
      tintAmount: 0.34,
      grey: 0.12,
      fires: 1.15,
      particles: { embers: { add: 0.75 }, ash: { add: 0.3 }, mist: { keep: 0 } },
    },
  },
  {
    look: 'released',
    shape: {
      weather: 0.25,
      light: 1.12,
      ambient: 1.1,
      fog: 0.3,
      exposure: 1.03,
      clouds: -0.25,
      tint: new Color('#c9f7ee'),
      tintAmount: 0.08,
      grey: 0,
      fires: 1,
      particles: { embers: { keep: 0 }, ash: { keep: 0 }, mist: { keep: 0.3 } },
    },
  },
  {
    look: 'lit',
    shape: {
      weather: 0.25,
      light: 1.1,
      ambient: 1.12,
      fog: 0.4,
      exposure: 1.04,
      clouds: -0.2,
      tint: new Color('#ffd9a0'),
      tintAmount: 0.1,
      grey: 0,
      fires: 1.35,
      particles: { mist: { keep: 0.2 }, fireflies: { add: 0.35 } },
    },
  },
  {
    look: 'fog',
    shape: {
      weather: 1,
      light: 0.62,
      ambient: 1.06,
      fog: 6,
      exposure: 1.02,
      clouds: 0.3,
      tint: new Color('#b9c6c4'),
      tintAmount: 0.45,
      grey: 0.4,
      fires: 0.7,
      particles: { mist: { add: 0.6 } },
    },
  },
  {
    // Everything that matters there is on the ground: dark enough to be another place, never so dark that a wet stone is lost.
    look: 'word',
    shape: {
      weather: 0.6,
      light: 0.62,
      ambient: 0.95,
      fog: 2.1,
      exposure: 1,
      clouds: 0.45,
      tint: new Color('#8fa9a6'),
      tintAmount: 0.4,
      grey: 0.45,
      fires: 0.6,
      particles: { mist: { add: 0.45 } },
    },
  },
];

export const NO_AIR: Readonly<Record<AirLook, number>> = {
  calm: 0,
  smoke: 0,
  summit: 0,
  guardian: 0,
  released: 0,
  word: 0,
  lit: 0,
  fog: 0,
};

/** How much of a look lies over (x, z): 1 inside one of its places, 0 farther than `AIR_EDGE_M` from all of them. */
export function airShare(airs: readonly Air[], look: AirLook, x: number, z: number): number {
  let best = 0;
  for (const air of airs) {
    if (air.look !== look) continue;
    for (const place of air.places) {
      const away = Math.hypot(place.x - x, place.z - z) - place.radius;
      const near = Math.min(Math.max(1 - away / (air.edgeM ?? AIR_EDGE_M), 0), 1);
      best = Math.max(best, near * near * (3 - 2 * near) * (air.strength ?? 1));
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
