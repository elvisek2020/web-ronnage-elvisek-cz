/**
 * M6.2 (docs/milestones/M6.2.md §11, ADR 0041): `content/visuals/atmosphere.yaml`, client only.
 * Day cycle, region moods, deterministic weather, height fog, clouds and post-processing looks.
 * Presentation numbers only (never game rules). Distances, on/off switches and effect quality
 * come from the graphics preset (apps/client/src/settings/quality.ts); without this file the
 * client keeps the M4.3.1 look (fixed sun from environment.yaml, linear fog, no post-processing).
 *
 * Time of day `t` is in [0, 1): 0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset. The
 * client derives it from the wall clock: t = frac((epochMs / 1000 + time_offset_s) / day_length_s)
 * (`timeOfDayAt` in apps/client/src/render/atmosphere/world-time.ts), so everybody sees the same
 * sky without any server message. The sim never knows the time of day.
 *
 * FINAL CONTRACT (designer). Shapes are frozen; additive changes only through the integrator.
 */
import { z } from 'zod';
import { HexColor, NonNegative, Positive, PositiveInt, Probability } from './common';
import { BIOMES } from './world';

/** One key of the day cycle; values between keys are interpolated (colours in linear RGB). */
export const DayKeyframeSchema = z.strictObject({
  /** Time of day of this key (0–1, strictly increasing in the list). */
  at: z.number().min(0).lt(1),
  /** Name for debugging and the photo mode (`dawn`, `noon`, `golden`, `dusk`, `night`). */
  name: z.string().regex(/^[a-z_]+$/),
  sun: z.strictObject({ color: HexColor, intensity: NonNegative }),
  /** Moon light (a second directional light opposite the sun, never casts shadows). */
  moon: z.strictObject({ color: HexColor, intensity: NonNegative }),
  hemisphere: z.strictObject({ sky: HexColor, ground: HexColor, intensity: NonNegative }),
  sky: z.strictObject({
    zenith: HexColor,
    horizon: HexColor,
    sun_glow: HexColor,
  }),
  fog_color: HexColor,
  /** Renderer exposure at this key (multiplies `environment.lighting.exposure`). */
  exposure: Positive,
  /** Star visibility 0–1. */
  stars: Probability,
  /** Night lights (windows, lanterns, campfires) brightness 0–1. */
  lights: Probability,
});
export type DayKeyframe = z.output<typeof DayKeyframeSchema>;

/** Ambient particle kinds (client pools, quality-scaled counts). */
export const PARTICLE_KINDS = [
  'fireflies',
  'pollen',
  'leaves',
  'mist',
  'ash',
  'embers',
  'snow',
] as const;
export const ParticleKindSchema = z.enum(PARTICLE_KINDS);
export type ParticleKind = z.output<typeof ParticleKindSchema>;

/** Weather states (rain draws drops around the camera and rings on water). */
export const WEATHER_KINDS = ['clear', 'cloudy', 'rain', 'fog', 'ashstorm'] as const;
export const WeatherKindSchema = z.enum(WEATHER_KINDS);
export type WeatherKind = z.output<typeof WeatherKindSchema>;

/** Look of one biome, blended over `mood_blend_m` at region borders. */
export const BiomeMoodSchema = z.strictObject({
  /** Colour multiplied into the fog colour of the day key (white = unchanged). */
  fog_tint: HexColor,
  /** Multiplier of the height fog density (1 = default). */
  fog_density: Positive,
  /** Colour grading tint mixed into the post-processing LUT (white = unchanged). */
  grade_tint: HexColor,
  /** Exposure multiplier (dark forest < 1). */
  exposure: Positive,
  /** Particles of the biome with their share of the quality's particle budget (0–1). */
  particles: z.partialRecord(ParticleKindSchema, Probability).default({}),
  /** Weather weights of the biome (normalised by the client; rain capped by `weather.max_rain_share`). */
  weather: z.partialRecord(WeatherKindSchema, NonNegative),
  /**
   * M6.3 (additive): the region's own daytime between morning and the golden hour. Colours replace
   * those of the day key, `exposure` and `sun_gain` multiply it, the rest replaces `post`.
   */
  day: z
    .strictObject({
      exposure: Positive,
      sun: HexColor,
      sun_gain: Positive,
      hemisphere: z.strictObject({ sky: HexColor, ground: HexColor, intensity: NonNegative }),
      sky: z.strictObject({ zenith: HexColor, horizon: HexColor }),
      /** Multiplier of the region's fog density by day. */
      fog: NonNegative,
      vignette: NonNegative,
      contrast: Positive,
      saturation: Positive,
      warmth: z.number().min(-1).max(1),
      split_tone: z.number().min(0).max(1),
    })
    .optional(),
  /** M6.3 (additive): the region's own night; colours replace those of the night key, gains multiply. */
  night: z
    .strictObject({
      moon: HexColor,
      moon_gain: Positive,
      hemisphere: z.strictObject({ sky: HexColor, ground: HexColor }),
      hemisphere_gain: Positive,
      sky: z.strictObject({ zenith: HexColor, horizon: HexColor }),
    })
    .optional(),
  /**
   * M6.3 (additive): the region's own sunset (between the golden hour and dusk): sky, glow and the fill of
   * the shaded sides; gains multiply.
   */
  sunset: z
    .strictObject({
      exposure: Positive,
      sun_gain: Positive,
      hemisphere: z.strictObject({ sky: HexColor, ground: HexColor }),
      hemisphere_gain: Positive,
      sky: z.strictObject({ zenith: HexColor, horizon: HexColor, sun_glow: HexColor }),
      fog_color: HexColor,
      vignette: z.number().min(0).max(2),
    })
    .optional(),
});
export type BiomeMood = z.output<typeof BiomeMoodSchema>;

export const AtmosphereSchema = z
  .strictObject({
    /** Length of one in-game day in real seconds (2880 = 48 min). */
    day_length_s: PositiveInt,
    /** Shift of the cycle against the Unix epoch (s). */
    time_offset_s: z.number(),
    /** Lowest allowed exposure (keeps nights readable). */
    night_exposure_floor: Positive,
    keyframes: z.array(DayKeyframeSchema).min(2),
    /** Exponential height fog (replaces three's linear fog on medium/high). */
    fog: z.strictObject({
      /** Density at height 0 (per metre). */
      density: Positive,
      /** Density falls off by e every `height_falloff_m` metres above 0. */
      height_falloff_m: Positive,
      /** Share of the sun colour added to the fog towards the sun (in-scattering, 0–1). */
      sun_scatter: Probability,
      /**
       * M6.2 round 2 (additive): distance haze at any height as a share of the ground density
       * (client default 0.07) and the aerial perspective floor: the least fog share of a point
       * 1 km away (client default 0 = off).
       */
      haze_floor: Probability.optional(),
      aerial_floor: Probability.optional(),
    }),
    clouds: z.strictObject({
      /** Sky coverage 0–1 on a `clear` day (weather raises it). */
      coverage: Probability,
      /** Cloud drift speed (m/s, also moves the cloud shadows on the ground). */
      speed_mps: NonNegative,
      /** World size of one cloud cell (m). */
      scale_m: Positive,
      /** How dark cloud shadows make the ground (0 = off). */
      shadow_strength: Probability,
    }),
    weather: z.strictObject({
      /** Seed of the deterministic weather hash (`weatherAt` in world-time.ts). */
      seed: z.number().int().min(0),
      /** One weather slot lasts this long (s); slot = floor(epochS / slot_s). */
      slot_s: PositiveInt,
      /** Cross-fade between slots (s). */
      blend_s: NonNegative,
      /** At most this share of slots may be rain in any biome (0.2 = 20 %). */
      max_rain_share: Probability,
    }),
    /** Region moods are blended over this distance across biome borders (m). */
    mood_blend_m: Positive,
    /** Every biome needs a mood (content-build checks all `BIOMES`). */
    moods: z.partialRecord(z.enum(BIOMES), BiomeMoodSchema),
    /** Post-processing looks (which passes run comes from the quality preset). */
    post: z.strictObject({
      bloom: z.strictObject({
        strength: NonNegative,
        radius: NonNegative,
        threshold: NonNegative,
      }),
      vignette: z.strictObject({ offset: NonNegative, darkness: NonNegative }),
      /** Generated LUT (no file): contrast, saturation, warmth (−1..1), lift of the shadows. */
      grade: z.strictObject({
        contrast: Positive,
        saturation: Positive,
        warmth: z.number().min(-1).max(1),
        lift: z.number().min(-0.2).max(0.2),
        /**
         * M6.2 round 3: complementary split tone (0 = off): cool blue-violet shadows, warm
         * highlights; the client strengthens it under a low sun (golden hour, sunset).
         */
        split_tone: z.number().min(0).max(1).optional(),
      }),
    }),
  })
  .superRefine((atmosphere, ctx) => {
    for (let i = 1; i < atmosphere.keyframes.length; i++) {
      if ((atmosphere.keyframes[i]?.at ?? 0) <= (atmosphere.keyframes[i - 1]?.at ?? 0)) {
        ctx.addIssue({
          code: 'custom',
          path: ['keyframes', i, 'at'],
          message: 'keyframes must be in strictly increasing `at` order',
        });
      }
    }
  });
export type Atmosphere = z.output<typeof AtmosphereSchema>;
