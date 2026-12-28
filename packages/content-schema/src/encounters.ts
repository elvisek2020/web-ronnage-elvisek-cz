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
  /** So many encounters in the content: each has an id of its own in the client (`PICK_IDS.encounter`, a test of the client keeps both in step). */
  maxEncounters: 16,
  /** Creatures of encounters never sleep and stand outside the places `MAX_ZONE_MOBS` counts. Raised with HN and PV1, the tick was measured. */
  maxRunning: 16,
  /** So many of all fights together belong to the characters of one account, or one person would hold every place of a story fight. */
  maxPerAccount: 2,
  /** Most of the maximum health one mark takes (`damage.hp_share`): two in a row must never be the end. */
  maxHpShare: 0.49,
  /** V1: most a whole flood takes from somebody who stands in it from the blow to its last moment (`hp_share` and its glow). */
  maxFloodShare: 0.5,
  /** HN: most ropes in one arena, and most places marks come out of at once. */
  maxDrops: 6,
  /** The id of a rope goes over the wire as the object of a `quest_use`. */
  maxDropIdLength: 32,
  maxPlaces: 8,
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
  // HN: the ninth stand of armour, one lays a hand on it. PV1: the stag of stone.
  'armour_stand',
  'stone_stag',
] as const;
export type EncounterObjectModel = (typeof ENCOUNTER_OBJECT_MODELS)[number];

/** One turn of the creature: skills one after another. */
export const EncounterMoveSchema = z.strictObject({
  /** Each with a `ground`; the next begins `gap_s` after the one before has ended. */
  skills: z.array(SkillId).min(1).max(4),
  gap_s: NonNegative.max(5).default(0),
});
export type EncounterMove = z.output<typeof EncounterMoveSchema>;

/** HN: a place and where whoever stands there looks: the origin and the heading of a mark that no hand of the creature lays. */
export const MarkPlaceSchema = z
  .strictObject({ at: Vec2, face: Vec2 })
  .refine(({ at, face }) => at.x !== face.x || at.z !== face.z, {
    path: ['face'],
    error: 'must be another place than at',
  });
export type MarkPlace = z.output<typeof MarkPlaceSchema>;

/**
 * PV1 (ADR 0103): „Ruce pryč.“ For `fade_s` it grows quiet, for `listen_s` the creature listens, stands and strikes nobody. Noise is a new step or a new
 * skill while it listens (docs/modules/encounters.md). Who was quiet opens its skin, who was not is struck by the wave.
 */
export const EncounterHushSchema = z.strictObject({
  fade_s: Positive.min(1).max(5),
  listen_s: Positive.min(1).max(6),
  /** Noise at the beginning of the listening that does not count yet (s): what was on its way already. At least a step of the server. */
  forgive_s: z.number().min(0.1).max(1),
  /** After the wave he begins no move for so long (s). */
  rest_s: NonNegative.max(5).default(0),
  /** The blow for whoever was loud: an instant skill that takes a share of the health and nothing else. */
  wave: SkillId,
});
export type EncounterHush = z.output<typeof EncounterHushSchema>;

/** Something bigger that comes by its own clock and goes before the moves: a skill of the creature or a hush. */
export const EncounterSpecialSchema = z
  .strictObject({
    skill: SkillId.optional(),
    /** PV1: instead of a skill. */
    hush: EncounterHushSchema.optional(),
    /** From the beginning of the phase to the first one, then from one to the next (s). */
    first_s: NonNegative,
    every_s: Positive,
    /** Only for an `interruptible` skill: broken, it kneels so long and takes so much more damage meanwhile. */
    broken: z
      .strictObject({ kneel_s: Positive.max(10), takes: z.number().gt(1).max(2) })
      .optional(),
    /**
     * HN: the mark of the skill comes out of these places, all at once, and not from the hands of the creature: it casts nothing and goes on walking and
     * striking plainly, but begins no other mark until they have struck.
     */
    from: z.array(MarkPlaceSchema).min(1).max(ENCOUNTER_LIMITS.maxPlaces).optional(),
  })
  .superRefine(({ broken, every_s, from, hush, skill }, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if ((skill === undefined) === (hush === undefined)) issue('skill', 'needs a skill or a hush');
    if (hush && (broken ?? from)) issue('hush', 'nothing of a hush can be broken or has a place');
    if (broken && from) issue('from', 'nobody casts it, so nobody can break it');
    if (hush && every_s <= hush.fade_s + hush.listen_s)
      issue('every_s', 'must be longer than the hush itself');
  });
export type EncounterSpecial = z.output<typeof EncounterSpecialSchema>;

/** HN, PV1: only a part of every blow goes through the creature, until a hush or a drop opens it for a while. */
export const EncounterSkinSchema = z.strictObject({
  /** Share of every blow while it is shut, poison too. */
  takes: z.number().gt(0).lt(1),
  opened: z.strictObject({
    s: Positive.max(60),
    /** Share of every blow while it is open. */
    takes: z.number().min(1).max(2),
    /** First it kneels so long and does nothing. */
    kneel_s: NonNegative.max(10),
    /** A mark that hits the character shuts it at once. */
    shuts_on_mark: z.literal(true).optional(),
  }),
});
export type EncounterSkin = z.output<typeof EncounterSkinSchema>;

/**
 * HN: something hangs over the arena, each on a rope of its own. A pull (`quest_use` with the id of the place, like every other thing one works at) lets it
 * fall; when the creature stands under it, its skin opens.
 */
export const EncounterDropsSchema = z.strictObject({
  /** The client draws it. */
  model: z.enum(['chandelier']),
  /** What the fall does to the creature: an instant skill with a share of its health, and nothing else. */
  skill: SkillId,
  /** Round its place (m): whoever has the middle of his feet in there is under it. */
  r: Positive.max(10),
  use_radius_m: Positive.max(5),
  /** The character pulls so long by itself; a step breaks it, a plain blow does not. */
  pull_s: Positive.max(5),
  /** From the end of the pull to the ground (s). */
  fall_s: NonNegative.max(3),
  /** From the end of the pull until it hangs there again (s). */
  again_s: Positive.max(120),
  /** A mark that hits the character takes every rope from its hands for so long (s). */
  slips_s: NonNegative.max(30),
  places: z
    .array(
      z.strictObject({
        /** snake_case, unlike every object of a quest, lamp or other rope of the game. */
        id: z
          .string()
          .max(ENCOUNTER_LIMITS.maxDropIdLength)
          .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case'),
        /** The middle of the place it falls on, and where one stands to pull. */
        at: Vec2,
        rope: Vec2,
      }),
    )
    .min(1)
    .max(ENCOUNTER_LIMITS.maxDrops),
});
export type EncounterDrops = z.output<typeof EncounterDropsSchema>;

/** PV1: how strong the creature is against a caller of this level. */
export const EncounterLevelSchema = z.strictObject({
  level: PositiveInt,
  hp: PositiveInt,
  patk: NonNegative,
  pdef: NonNegative,
  mdef: NonNegative,
});
export type EncounterLevel = z.output<typeof EncounterLevelSchema>;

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
     * PV1: the creature has the level of whoever begins the fight and the numbers of that row; everything else is the template's. Nobody below the
     * first row may begin it (`too_low`). Absent = the template, for everybody.
     */
    level: z.literal('caller').optional(),
    /** One row for each level, without a gap up to the highest of the game: between two measured ones a fight is another one. */
    levels: z.array(EncounterLevelSchema).min(1).max(100).optional(),
    /** PV1: so many draughts go down in one fight, whatever they restore. Absent = as many as the bag holds. */
    draughts: z.number().int().min(0).max(20).optional(),
    skin: EncounterSkinSchema.optional(),
    drops: EncounterDropsSchema.optional(),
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
  .superRefine((encounter, ctx) => {
    const { asleep, drops, free_after, hurry, level, levels, limit_s, phases, skin } = encounter;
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
    if ((level === undefined) !== (levels === undefined))
      issue(['levels'], 'belongs to level: caller');
    levels?.forEach((row, i) => {
      const before = levels[i - 1]?.level;
      if (before !== undefined && row.level !== before + 1)
        issue(['levels', i, 'level'], `must be ${before + 1}, one row for each level`);
    });
    const opens = drops !== undefined || phases.some(({ special }) => special?.hush);
    if (opens && !skin) issue(['skin'], 'a hush and a drop open a skin, there is none');
    if (skin && !opens) issue(['skin'], 'nothing opens it: neither a hush nor a drop');
    if (skin && !drops)
      phases.forEach(({ special }, i) => {
        if (!special?.hush) issue(['phases', i, 'special'], 'nothing opens the skin here');
      });
    drops?.places.forEach(({ id }, i) => {
      if (drops.places.findIndex((other) => other.id === id) !== i)
        issue(['drops', 'places', i, 'id'], `duplicate place "${id}"`);
    });
  });
export type Encounter = z.output<typeof EncounterSchema>;

/** Every skill the encounter uses, each once, in the order of its phases; the blow of a thing that falls comes last. */
export const encounterSkillsOf = ({
  drops,
  phases,
}: Pick<Encounter, 'phases' | 'drops'>): SkillId[] => [
  ...new Set([
    ...phases.flatMap(({ moves, special }) => [
      ...moves.flatMap(({ skills }) => skills),
      ...(special?.skill === undefined ? [] : [special.skill]),
      ...(special?.hush ? [special.hush.wave] : []),
    ]),
    ...(drops ? [drops.skill] : []),
  ]),
];

/** HN, PV1: those of them nobody casts: the wave of a hush and the blow of a thing that falls. */
export const encounterBlowsOf = ({ drops, phases }: Pick<Encounter, 'phases' | 'drops'>) => [
  ...new Set([
    ...phases.flatMap(({ special }) => (special?.hush ? [special.hush.wave] : [])),
    ...(drops ? [drops.skill] : []),
  ]),
];

/** PV1: the row of a caller; above the last one that one, null below the first or without rows. */
export const encounterLevelOf = (
  { levels = [] }: Pick<Encounter, 'levels'>,
  level: number,
): EncounterLevel | null => levels.findLast((row) => row.level <= level) ?? null;
