/**
 * M6.5 (ADR 0086): `content/voices.yaml` → the optional bundle part `voices` (client only): which texts are spoken and
 * how. What is spoken is always one unbroken piece of the text on the screen (`tools/content-build/src/voices.ts`), so the
 * written line is the subtitle. The clip of a line follows from its key (`voiceAssetId` of voice-catalog.ts).
 */
import { z } from 'zod';
import {
  I18nKey,
  NonNegative,
  NonNegativeInt,
  Positive,
  PositiveInt,
  Probability,
  QuestId,
} from './common';
import { EventId } from './event-parts';
import { NPC_ROLES } from './npcs';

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

/** What a creature may say beside a fight, once in a long while: it gave the character up, it beat it, the character put out its fire. */
export const VOICE_MOMENTS = ['lost', 'won', 'doused'] as const;
export type VoiceMoment = (typeof VOICE_MOMENTS)[number];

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
  /** Whole sentences beside a fight. Absent = nobody says them. */
  moments: z
    .strictObject({
      /** Whoever gave up the chase is farther away than whoever begins a fight (m). */
      radius_m: Positive,
      chance: z.record(z.enum(VOICE_MOMENTS), Probability),
      /** After one of them nobody says another one for this long (s). */
      pause_s: NonNegative,
      show_s: Positive,
    })
    .optional(),
});
export type VoiceCallRules = z.output<typeof VoiceCallRulesSchema>;

/** How an event has to have ended for a line (`npc_text.<name>.event_won`). */
export const VoiceEventSchema = z.union([
  /** A chain: while this aftermath of it lasts, for whoever has the level to take part. */
  z.strictObject({ id: EventId, aftermath: z.string().min(1) }),
  /** An invasion leaves nothing behind that the server would tell of: so long after the end the client saw (s). */
  z.strictObject({ id: EventId, outcome: z.enum(['success', 'failure']), for_s: Positive }),
]);
export type VoiceEvent = z.output<typeof VoiceEventSchema>;

/** What must be true for one line, beside what its name says. */
export const VoiceWhenSchema = z.strictObject({
  event: VoiceEventSchema.optional(),
  quest_done: QuestId.optional(),
  /** Not finished yet, also not begun: like `zone.npcs[].when`. */
  quest_open: QuestId.optional(),
});
export type VoiceWhen = z.output<typeof VoiceWhenSchema>;

const Hour = z.number().min(0).max(24);

/** When a person says something to somebody who walks past (`npc_text.<name>.pass…`). The client alone decides, nothing goes over the wire. */
export const VoicePassingRulesSchema = z
  .strictObject({
    /** The character comes this near (m) … */
    radius_m: Positive,
    /** The same for people of some roles: the watch stands beside a road and calls to whoever runs along its middle. */
    radius_of: z.partialRecord(z.enum(NPC_ROLES), Positive).optional(),
    /** … and has to have been this far away before the same person looks up again (m). */
    again_m: Positive,
    /** Chance that somebody says anything, once per time the character comes by. */
    chance: Probability,
    /** The same for people of some roles (`NpcSchema.role`): the watch at a gate speaks nearly always. */
    chance_of: z.partialRecord(z.enum(NPC_ROLES), Probability).optional(),
    /** After one nobody else begins for this long (s). */
    gap_s: NonNegative,
    /** The same person again only after this time (s) … */
    person_s: NonNegative,
    /** … and with the same words only after this one, however often the character walks by (s). */
    words_s: NonNegative,
    /** So long after a fight, a talk or an alarm nobody jokes (s). */
    calm_s: NonNegative,
    /** How long the words stand over the head (s). */
    show_s: Positive,
    /** Hours of the day of the world in which the lines `evening` are true; `from` > `to` goes over midnight. */
    evening: z.strictObject({ from: Hour, to: Hour }).optional(),
    /** Text key of a line said in passing → when it is true. */
    when: z.record(I18nKey, VoiceWhenSchema).optional(),
  })
  .refine(
    ({ again_m, radius_m, radius_of = {} }) =>
      again_m > Math.max(radius_m, ...Object.values(radius_of)),
    {
      error: 'must be more than radius_m and every radius_of',
      path: ['again_m'],
    },
  );
export type VoicePassingRules = z.output<typeof VoicePassingRulesSchema>;

export const VoicesContentSchema = z.strictObject({
  rules: VoiceRulesSchema,
  /** R2.2: absent = creatures say nothing. */
  calls: VoiceCallRulesSchema.optional(),
  /** Absent = nobody says anything to somebody who walks past. */
  passing: VoicePassingRulesSchema.optional(),
  /** Text key → the spoken words. */
  lines: z.record(I18nKey, z.string().min(1).max(160)),
});
export type VoicesContent = z.output<typeof VoicesContentSchema>;
