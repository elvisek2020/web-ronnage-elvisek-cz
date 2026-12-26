/**
 * M6.5 (ADR 0086): `content/voices.yaml` → the optional bundle part `voices` (client only): which texts are spoken and
 * how. What is spoken is always one unbroken piece of the text on the screen (`tools/content-build/src/voices.ts`), so the
 * written line is the subtitle. The clip of a line follows from its key (`voiceAssetId` of voice-catalog.ts).
 */
import { z } from 'zod';
import { I18nKey, NonNegative, NonNegativeInt, Positive, PositiveInt, Probability } from './common';

export const VoiceRulesSchema = z.strictObject({
  /** The same person says nothing again within this time (s). */
  repeat_s: NonNegative,
  /** A clip that is not there after this time is not played any more: late is worse than none (ms). */
  max_wait_ms: PositiveInt,
  /** A voice that is cut off fades this long (ms). */
  fade_ms: NonNegativeInt,
  /** Volume of the clips below the slider „Hlasy“. */
  volume: Probability,
  /** Music and surroundings step back while somebody speaks. */
  duck: z.strictObject({
    music: Probability,
    ambient: Probability,
    in_ms: PositiveInt,
    out_ms: PositiveInt,
  }),
  /** Decoded clips kept in memory. */
  keep_clips: PositiveInt,
});
export type VoiceRules = z.output<typeof VoiceRulesSchema>;

/** R2.2: when creatures that are people shout (`MobPerson.calls`). The client alone decides, nothing goes over the wire. */
export const VoiceCallRulesSchema = z.strictObject({
  /** Nobody farther than this is heard or read (m). */
  radius_m: Positive,
  /** Chance that somebody shouts when it finds an enemy. */
  chance: Probability,
  /** After one shout nobody else begins for this long (s); whoever flees may always. */
  gap_s: NonNegative,
  /** How long the words stand over the head (s). */
  show_s: Positive,
});
export type VoiceCallRules = z.output<typeof VoiceCallRulesSchema>;

export const VoicesContentSchema = z.strictObject({
  rules: VoiceRulesSchema,
  /** R2.2: absent = creatures say nothing. */
  calls: VoiceCallRulesSchema.optional(),
  /** Text key → the spoken words. */
  lines: z.record(I18nKey, z.string().min(1).max(160)),
});
export type VoicesContent = z.output<typeof VoicesContentSchema>;
