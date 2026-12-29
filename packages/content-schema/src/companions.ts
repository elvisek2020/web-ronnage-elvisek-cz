/**
 * D2 (docs/milestones/D2.md, ADR 0100): somebody who goes with whoever is alone. `balance.companions` holds the numbers, `content/companions/<name>.yaml` who it is:
 * one file with the person, the talk, the place, the quest and the lines, so that a sleeping companion leaves no trace in `npcs`, `dialogues`, `quests` and
 * `zones` (content-build puts the parts there only while `balance.companions.enabled`).
 */
import { z } from 'zod';
import {
  contentId,
  MobId,
  NonNegative,
  Positive,
  PositiveInt,
  Probability,
  QuestId,
  ZoneId,
} from './common';
import { WeatherKindSchema } from './atmosphere';
import { DialogueSchema, NpcPlacementSchema, NpcSchema } from './npcs';
import { QuestSchema } from './quests';

/** A part of the whole health. */
const Share = z.number().gt(0).max(1);

/** Bounds shared with the wire (`COMPANION_WIRE_LIMITS` of @ronnage/protocol, a content-build test keeps both in step). */
export const COMPANION_LIMITS = { maxIdLength: 48, maxRefusals: 8 } as const;

export const CompanionId = contentId('companion').refine(
  (id) => id.length <= COMPANION_LIMITS.maxIdLength,
  `at most ${COMPANION_LIMITS.maxIdLength} characters`,
);
export type CompanionId = z.output<typeof CompanionId>;

export const CompanionRulesSchema = z
  .strictObject({
    enabled: z.boolean(),
    /** Most of them on the way in one zone. */
    max_in_zone: PositiveInt.max(50),
    follow: z.strictObject({
      /** He stands still between these two distances behind his friend (m). */
      near_m: Positive.max(20),
      far_m: Positive.max(20),
      /** His own speed is that of his friend times this while he catches up. */
      catch_up: z.number().min(1).max(2),
      /** Farther than this he walks no more, he turns up beside him (m). */
      lost_m: Positive.max(200),
      /** After a stone, a portal, a boat or a ride he turns up this much later (s), out of breath. */
      late_s: NonNegative.max(120),
    }),
    /** All places are taken: whoever has neither walked nor fought for so long gives his to the next one who whistles (s). */
    idle_s: Positive.max(86_400),
    /** So far before ground he refuses he waits, and there he joins again (m). */
    waits_off_m: Positive.max(100),
    /** One pebble at an ordinary creature that is at his friend, when the friend is in trouble. */
    pebble: z.strictObject({
      below_hp: Probability,
      stagger_s: Positive.max(5),
      every_s: Positive.max(3600),
      range_m: Positive.max(40),
    }),
    /**
     * K1 (ADR 0104): what he throws to his friend himself while something is at him. Absent = he throws only pebbles. One wait and one cap for everybody who will ever help
     * this way (`helpNow` of @ronnage/shared).
     */
    food: z
      .strictObject({
        /** At most one of a kind in `every_s`, below this share of the health; it gives this share back. The bun never while a strong creature is in the fight. */
        bun: z.strictObject({ heals: Share, below_hp: Share, every_s: Positive.max(3600) }),
        loaf: z.strictObject({
          ...{ heals: Share, below_hp: Share, every_s: Positive.max(3600) },
          /** What it gives back beside a strong creature. */
          strong_heals: Share,
        }),
        /** Only for whoever has struck, cast or used a skill himself within this time (s). */
        deed_s: Positive.max(60),
        /** He throws no farther than this (m), and only at somebody he sees. */
        range_m: Positive.max(40),
        /** Only the client: words to food of one kind at most so often (s). The food itself is seen every time. */
        words_every_s: Positive.max(86_400),
      })
      .refine(
        ({ bun, loaf }) =>
          loaf.below_hp < bun.below_hp &&
          bun.every_s <= loaf.every_s &&
          loaf.strong_heals <= loaf.heals,
        {
          error:
            'the loaf is for worse times: lower below_hp, longer every_s, strong_heals <= heals',
        },
      )
      .optional(),
    /** He brings the own protected drops of his friend that lie so near to the friend (m). */
    bring_m: Positive.max(40),
    /** What only the client asks. */
    talk: z.strictObject({
      /** At most one line in this time (s). */
      gap_s: Positive.max(3600),
      /** Once he has talked for so long this evening (s) the time between two lines is this (s). */
      late_after_s: Positive.max(86_400),
      late_gap_s: Positive.max(3600),
      /** The same line not again within this time (s): an evening. */
      evening_s: Positive.max(86_400),
      /** What he says to a pebble may come back sooner (s): without a word nobody knows why the creature stopped. */
      pebble_again_s: Positive.max(86_400),
      /** So long the browser remembers what he has said: a new line goes before an old one. */
      remember_days: PositiveInt.max(90),
      show_s: Positive.max(20),
      /** So long after a fight he begins nothing (s). */
      calm_s: NonNegative.max(120),
      /** A creature is worth a word within this distance (m). */
      sight_m: Positive.max(60),
      /** A fight was narrow when the health fell below this. */
      narrow_hp: Probability,
      /** „Uhni!“ once a hostile mark has lain under the feet for so long and nobody moved (ms). */
      warn_after_ms: PositiveInt.max(5000),
    }),
  })
  .refine(({ talk }) => talk.gap_s <= talk.late_gap_s && talk.pebble_again_s <= talk.evening_s, {
    path: ['talk'],
    error: 'gap_s <= late_gap_s, pebble_again_s <= evening_s',
  })
  .refine(({ follow }) => follow.near_m < follow.far_m && follow.far_m < follow.lost_m, {
    path: ['follow'],
    error: 'near_m < far_m < lost_m',
  });
export type CompanionRules = z.output<typeof CompanionRulesSchema>;

/** Id of a line and of a refusal. */
const PartId = z
  .string()
  .max(32)
  .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case');

const lineBase = {
  id: PartId,
  /** Only for whom this holds; every given field must. */
  when: z
    .strictObject({
      min_level: PositiveInt.optional(),
      max_level: PositiveInt.optional(),
      quest_done: QuestId.optional(),
      quest_open: QuestId.optional(),
    })
    .refine((when) => Object.values(when).some((value) => value !== undefined), {
      error: 'a condition needs at least one field',
    })
    .optional(),
};

/**
 * Moments that need nothing but themselves. `any` = nothing special; `sits` = his friend sat down; `narrow` = a narrow fight is won; `level` = a new level;
 * `got_up` = his friend fell and is back; `brings` = he picked something up. The others are ANSWERS (`COMPANION_ANSWERS`).
 */
export const COMPANION_PLAIN_MOMENTS = [
  'any',
  'sits',
  'narrow',
  'level',
  'got_up',
  'brings',
  'pebble',
  'bun',
  'loaf',
  'watches',
  'whistled',
  'waits',
  'follows',
  'goes_home',
  'on_foot',
  'back',
  'company',
] as const;
/** Said at once, whatever `talk.gap_s` says, and also in a fight; the gap begins anew. The rest waits for its turn. */
export const COMPANION_ANSWERS = [
  'pebble',
  'bun',
  'loaf',
  'watches',
  'whistled',
  'waits',
  'follows',
  'goes_home',
  'on_foot',
  'back',
  'company',
  'refuses',
] as const;
/** K1: only somebody with `balance.companions.food` has anything to say about these. `watches` = a fight in which he helps nobody. */
export const COMPANION_FOOD_ANSWERS = ['bun', 'loaf', 'watches'] as const;

export const CompanionLineSchema = z.discriminatedUnion('on', [
  z.strictObject({ ...lineBase, on: z.enum(COMPANION_PLAIN_MOMENTS) }),
  /** The character is in one of these areas of the zone (their rectangle, not only the first match). */
  z.strictObject({ ...lineBase, on: z.literal('area'), areas: z.array(PartId).min(1).max(8) }),
  /** One of these creatures is alive within `talk.sight_m`, and nobody fights. */
  z.strictObject({ ...lineBase, on: z.literal('creature'), mobs: z.array(MobId).min(1).max(12) }),
  z.strictObject({
    ...lineBase,
    on: z.literal('weather'),
    weather: z.array(WeatherKindSchema).min(1),
  }),
  /** Hours of the game day; `from` > `to` goes over midnight. */
  z.strictObject({
    ...lineBase,
    on: z.literal('hours'),
    from: z.number().min(0).lt(24),
    to: z.number().min(0).lt(24),
  }),
  /** He stays behind: `refuses[].id`. */
  z.strictObject({ ...lineBase, on: z.literal('refuses'), refusal: PartId }),
]);
export type CompanionLine = z.output<typeof CompanionLineSchema>;
export type CompanionMoment = CompanionLine['on'];

/** Ground he does not enter: any of the areas, or the camps of any of the bands (circles of their `zone.spawns`). */
export const CompanionRefusalSchema = z
  .strictObject({
    id: PartId,
    areas: z.array(PartId).min(1).optional(),
    /** `ai.pack_call.band`. */
    bands: z.array(PartId).min(1).optional(),
  })
  .refine(({ areas, bands }) => areas !== undefined || bands !== undefined, {
    error: 'needs areas or bands',
  });
export type CompanionRefusal = z.output<typeof CompanionRefusalSchema>;

export const CompanionSchema = z.strictObject({
  id: CompanionId,
  /** Who he is while he sits at home; his figure on the way wears the same (`look`) and has the same name. */
  person: NpcSchema,
  dialogue: DialogueSchema,
  /** His home. For his friend he is not there while he is on the way (`registerElsewhere` of the module `npc`). */
  home: NpcPlacementSchema.omit({ npc: true, route: true, when: true }).extend({ zone: ZoneId }),
  /** Who has finished it may whistle. It is given by `person`. */
  quest: QuestSchema,
  /** Once this quest is done a thing of his looks out of the bag he carries (only the picture knows it). */
  keepsake: QuestId.optional(),
  refuses: z.array(CompanionRefusalSchema).max(COMPANION_LIMITS.maxRefusals),
  /** Texts follow from the ids (`companionLineKey`). */
  lines: z.array(CompanionLineSchema).max(400),
});
export type Companion = z.output<typeof CompanionSchema>;

/** `companion_line.<name>.<line>`. */
export const companionLineKey = (companionId: string, lineId: string): string =>
  `companion_line.${companionId.replace(/^companion\./, '')}.${lineId}`;
