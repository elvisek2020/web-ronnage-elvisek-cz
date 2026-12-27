/**
 * Voices of the creatures (`creatures` in content/audio.yaml, docs/modules/client-creatures.md): one kind for every shape of a creature, how
 * near, how loud and how often. Only the client reads it. People (`person`) have shouts instead (content/voices.yaml).
 */
import { z } from 'zod';
import { AudioFilePath } from './audio-file';
import { MobId, Positive, Probability } from './common';
import type { MobModel } from './schemas';

/** Shapes with a voice of their own (`appearance.model`). */
export const CREATURE_KINDS = [
  'wolf',
  'fox',
  'boar',
  'bull',
  'stag',
  'deer',
  'frog',
  'snake',
  'spider',
  'beetle',
  'wasp',
  /** Hares, voles and the like. */
  'critter',
] as const satisfies readonly MobModel[];
export type CreatureKind = (typeof CREATURE_KINDS)[number];

/** It turns against somebody, a blow lands, it is beaten, it is at peace; the strong ones have two of their own. */
export const CREATURE_MOMENTS = [
  'notice',
  'hurt',
  'fall',
  'calm',
  'strong_notice',
  'strong_fall',
] as const;
export type CreatureMoment = (typeof CREATURE_MOMENTS)[number];

/** Two at least: the same clip is never heard twice in a row. */
const Files = z.array(AudioFilePath).min(2).max(6);

const MomentSchema = z.strictObject({
  /** Gain before the distance and the bus; never more than that of the ordinary hit. */
  volume: Probability,
  chance: Probability,
  /** So long after one of this kind the next one of it may do the same (ms): a pack is no choir. */
  kind_gap_ms: z.number().int().min(0),
  /** The same creature does it again after this time. */
  again_s: z.number().min(0),
  /** What had to wait for a free voice longer than this is not heard at all. */
  late_ms: z.number().int().min(0).max(2000),
});

/** The server tells everybody at least this far around (3 × 3 cells of the AOI): what is heard is always known. */
export const CREATURE_MAX_M = 32;

export const CreatureRulesSchema = z.strictObject({
  /** Full volume up to here, silence from `max_m` on. */
  ref_m: Positive,
  max_m: Positive.max(CREATURE_MAX_M),
  /** What goes on between a creature and somebody else: heard only up to here, and as this part of the volume. */
  others_max_m: Positive,
  others_volume: Probability,
  /** The voices of a kind are fetched once one of it is this near. */
  load_m: Positive,
  /** At most so many voices at once, and this many more for the strong ones. */
  max_voices: z.number().int().min(1).max(8),
  /** …of which the fights of the others take no more than this. */
  others_voices: z.number().int().min(0).max(8),
  strong_voices: z.number().int().min(0).max(4),
  /**
   * Speed (and pitch) = scale ^ −`by_scale` × 1 ± `spread`, within `min` and `max`. The clips of the strong ones are deep already: they are
   * meant for a creature of `strong_scale`.
   */
  pitch: z.strictObject({
    by_scale: z.number().min(0).max(2),
    strong_scale: Positive,
    spread: z.number().min(0).max(0.3),
    min: z.number().min(0.25).max(1),
    max: z.number().min(1).max(4),
  }),
  /** Volume × scale ^ `volume_by_scale`, never above that of the ordinary hit. */
  volume_by_scale: z.number().min(0).max(1),
  notice: MomentSchema,
  hurt: MomentSchema,
  fall: MomentSchema,
  calm: MomentSchema.extend({
    /** One of the creatures up to here… */
    radius_m: Positive,
    /** …once in so many seconds, from–to. */
    every_s: z.tuple([Positive, Positive]),
  }),
});
export type CreatureRules = z.output<typeof CreatureRulesSchema>;

export const CreatureSoundsSchema = z
  .strictObject({
    rules: CreatureRulesSchema,
    /** Who sounds like a strong one besides the rare ones, by id. */
    strong: z.array(MobId).default([]),
    /** Who knowingly has no voice, by id. Everybody else but the people needs a shape of `CREATURE_KINDS` (content:check). */
    silent: z.array(MobId).default([]),
    kinds: z.record(
      z.enum(CREATURE_KINDS),
      z.strictObject({
        notice: Files,
        hurt: Files,
        fall: Files,
        calm: Files,
        /** Without them the ordinary ones, only deeper (`pitch.by_scale`). */
        strong_notice: Files.optional(),
        strong_fall: Files.optional(),
      }),
    ),
  })
  .superRefine(({ rules, silent, strong }, ctx) => {
    const wrong = (path: string[], message: string) =>
      ctx.addIssue({ code: 'custom', path: ['rules', ...path], message });
    for (const id of silent.filter((one) => strong.includes(one)))
      ctx.addIssue({ code: 'custom', path: ['silent'], message: `${id} is strong, too` });
    if (rules.max_m <= rules.ref_m) wrong(['max_m'], 'must be greater than ref_m');
    if (rules.others_max_m > rules.max_m) wrong(['others_max_m'], 'must not be greater than max_m');
    if (rules.others_voices > rules.max_voices)
      wrong(['others_voices'], 'must not be greater than max_voices');
    const [from, to] = rules.calm.every_s;
    if (from > to) wrong(['calm', 'every_s'], 'must be [from, to]');
  });
export type CreatureSounds = z.output<typeof CreatureSoundsSchema>;
export type CreatureKindSounds = CreatureSounds['kinds'][CreatureKind];

const isCreatureKind = (model: string): model is CreatureKind =>
  (CREATURE_KINDS as readonly string[]).includes(model);

/** What a creature sounds like: its shape, and whether as a strong one. Null = no voice: people, and whoever is `silent`. */
export function creatureVoiceOf(
  { silent, strong }: { readonly silent: readonly string[]; readonly strong: readonly string[] },
  mob: { readonly id: string; readonly model: string; readonly rare: boolean },
): { readonly kind: CreatureKind; readonly strong: boolean } | null {
  if (!isCreatureKind(mob.model) || silent.includes(mob.id)) return null;
  return { kind: mob.model, strong: mob.rare || strong.includes(mob.id) };
}
