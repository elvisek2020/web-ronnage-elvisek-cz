/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): `content/encounters/*.yaml` → the OPTIONAL bundle part `encounters`: a fight that
 * belongs to one character. Nobody else sees the creature, its marks or its numbers (`presence.Private`), so nobody waits
 * for anybody. A new encounter of the same kind is one more file and no code.
 *
 * The creature is an ordinary template, but its skills stand here by phases and not in `mob.skills`. The schema checks one
 * encounter, content-build (tools/content-build/src/encounters.ts) the references, the ground and the warnings.
 */
import { z } from 'zod';
import { BranchAnswerSchema } from './branches';
import {
  contentId,
  I18nKey,
  MobId,
  NonNegative,
  Positive,
  PositiveInt,
  QuestId,
  SkillId,
  Vec2,
  ZoneId,
} from './common';

/** Bounds shared with the wire (`ENCOUNTER_WIRE_LIMITS` of @ronnage/protocol, a content-build test keeps both in step). */
export const ENCOUNTER_LIMITS = {
  maxIdLength: 64,
  maxPhases: 5,
  /** Creatures of encounters never sleep and stand outside the places `MAX_ZONE_MOBS` counts. */
  maxRunning: 8,
  /** So many of all fights together belong to the characters of one account, or one person would hold every place of a story fight. */
  maxPerAccount: 2,
  /** Most of the maximum health one mark takes (`damage.hp_share`): two in a row must never be the end. */
  maxHpShare: 0.49,
  /** V1: most a whole flood takes from somebody who stands in it from the blow to its last moment (`hp_share` and its glow). */
  maxFloodShare: 0.5,
} as const;

export const EncounterId = contentId('encounter').refine(
  (id) => id.length <= ENCOUNTER_LIMITS.maxIdLength,
  'at most 64 characters',
);
export type EncounterId = z.output<typeof EncounterId>;

/** What starts it; the client draws it (`encounterGuideOf`). */
export const ENCOUNTER_OBJECT_MODELS = [
  'fire_bowl',
  'old_lamp',
  // P3, P4: the cabin of the Bludice half in the sand, one knocks; the stone at the end of the chain, which stands there anyway.
  'crab_cabin',
  'word_stone',
  // V1: no thing at all, only warm ground that breathes light. One of them for every dream.
  'warm_ground',
] as const;
export type EncounterObjectModel = (typeof ENCOUNTER_OBJECT_MODELS)[number];

/** One turn of the creature: skills one after another. */
export const EncounterMoveSchema = z.strictObject({
  /** Each with a `ground`; the next begins `gap_s` after the one before has ended. */
  skills: z.array(SkillId).min(1).max(4),
  gap_s: NonNegative.max(5).default(0),
});
export type EncounterMove = z.output<typeof EncounterMoveSchema>;

/** Something bigger that comes by its own clock and goes before the moves. */
export const EncounterSpecialSchema = z.strictObject({
  skill: SkillId,
  /** From the beginning of the phase to the first one, then from one to the next (s). */
  first_s: NonNegative,
  every_s: Positive,
  /** Only for an `interruptible` skill: broken, it kneels so long and takes so much more damage meanwhile. */
  broken: z.strictObject({ kneel_s: Positive.max(10), takes: z.number().gt(1).max(2) }).optional(),
});
export type EncounterSpecial = z.output<typeof EncounterSpecialSchema>;

export const EncounterPhaseSchema = z.strictObject({
  /** snake_case, unique in the encounter. */
  id: z
    .string()
    .max(32)
    .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case'),
  /** On the banner. */
  name_key: I18nKey,
  /** Lasts until the health of the creature falls to this share; the last one says 0. */
  until_hp: z.number().min(0).lt(1),
  /** From the beginning of one move to the next (s). */
  every_s: Positive,
  /** In this order, again and again. */
  moves: z.array(EncounterMoveSchema).min(1).max(6),
  special: EncounterSpecialSchema.optional(),
});
export type EncounterPhase = z.output<typeof EncounterPhaseSchema>;

export const EncounterSchema = z
  .strictObject({
    id: EncounterId,
    name_key: I18nKey,
    zone: ZoneId,
    mob: MobId,
    /** Whoever leaves it ends the fight; the creature never does. */
    arena: z.strictObject({ center: Vec2, radius: Positive.max(40) }),
    /** Where the creature appears and what it looks at. */
    spawn: z.strictObject({ at: Vec2, face: Vec2 }),
    /**
     * A character begins it here, alive and out of a fight, when a quest or a contract of its own waits for it (an open
     * objective of the kind `encounter`). Nothing else begins it.
     */
    object: z.strictObject({
      model: z.enum(ENCOUNTER_OBJECT_MODELS),
      at: Vec2,
      use_radius_m: Positive.max(10),
    }),
    /**
     * P4: the creature takes no step and never turns: no walk to its opponent, no plain blow beyond its reach. What it looks at when a mark begins at
     * it (`at: self`) is the opponent all the same.
     */
    stands: z.literal(true).optional(),
    /** From the start until the creature may strike and be struck (s). */
    prelude_s: NonNegative.max(15),
    phases: z.array(EncounterPhaseSchema).min(1).max(ENCOUNTER_LIMITS.maxPhases),
    /** After `after_s` the pauses between the moves last `factor` of their time. The warnings never get shorter. */
    hurry: z.strictObject({ after_s: Positive, factor: z.number().gt(0).lt(1) }).optional(),
    /** Then the creature sits down again and the fight is over (s). */
    limit_s: Positive,
    /** How long a character without a connection is waited for (s). */
    absent_s: Positive,
    /** So many at the same time in the zone, whoever comes next is asked to wait. */
    max_running: PositiveInt.max(ENCOUNTER_LIMITS.maxRunning),
    /**
     * R3: while it runs the character has this answer with its first rank (`branches`, `lent.by: trial`), whatever its own one is. Only with
     * content/branches.yaml.
     */
    lends: BranchAnswerSchema.optional(),
    /**
     * V1: only staff may begin it, whenever it likes and without an objective; the server reads the role from the database. For everybody else
     * there is neither the place nor the start (`unknown`). To wake it for all: delete this line.
     */
    asleep: z.literal(true).optional(),
    /** R3: whoever finished this quest may begin it whenever it likes, without an open objective. */
    free_after: QuestId.optional(),
  })
  .superRefine(({ asleep, free_after, hurry, limit_s, phases }, ctx) => {
    const issue = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    phases.forEach(({ id, until_hp }, i) => {
      if (phases.findIndex((other) => other.id === id) !== i)
        issue(['phases', i, 'id'], `duplicate phase "${id}"`);
      const before = phases[i - 1]?.until_hp ?? 1;
      if (until_hp >= before)
        issue(['phases', i, 'until_hp'], `must be below the phase before it (${before})`);
      if ((until_hp === 0) !== (i === phases.length - 1))
        issue(['phases', i, 'until_hp'], 'the last phase, and only that one, ends at 0');
    });
    if (hurry && hurry.after_s >= limit_s)
      issue(['hurry', 'after_s'], `must be below limit_s (${limit_s})`);
    if (asleep && free_after !== undefined)
      issue(['asleep'], 'free_after would open it to players');
  });
export type Encounter = z.output<typeof EncounterSchema>;

/** Every skill the encounter uses, each once, in the order of its phases. */
export const encounterSkillsOf = ({ phases }: Pick<Encounter, 'phases'>): SkillId[] => [
  ...new Set(
    phases.flatMap(({ moves, special }) => [
      ...moves.flatMap(({ skills }) => skills),
      ...(special ? [special.skill] : []),
    ]),
  ),
];
