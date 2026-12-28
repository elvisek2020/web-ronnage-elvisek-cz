/**
 * M6.1 quests (ADR 0051, docs/milestones/M6.1.md §4): `content/quests/*.yaml` becomes the OPTIONAL
 * bundle part `quests` (no `CONTENT_FORMAT_VERSION` bump, like `audio` and `events`).
 * `rules.yaml` holds the rules (`QuestRulesSchema`; without it there are no quests at all); every
 * other file is a `QuestFileSchema` with any of `chapters`, `quests`, `boards`, `objects`. Files are
 * concatenated in name order, so a chapter, a season or a region is one more file and no code.
 *
 * Text keys follow from the ids and are not written in YAML (`questTextKey`, `objectiveTextKey`,
 * `chapterNameKey`); they live in `content/i18n/cs.quests.yaml`.
 *
 * FINAL CONTRACT (designer, M6.1 step 0). The schemas check one entry (also: unique objective ids,
 * `chapter` exactly on main quests); references, order of stages, reachability, texts and bounds
 * against other files are checked by content-build (`checkQuests`, tools/content-build/src/quests.ts).
 */
import { z } from 'zod';
import {
  ClassId,
  ContractId,
  ItemId,
  MobId,
  NonNegativeInt,
  NpcId,
  Positive,
  PositiveInt,
  QuestId,
  Vec2,
} from './common';
import { EncounterId } from './encounters';
import { EventId } from './event-parts';
import { ClockTimeSchema } from './events';

/**
 * Bounds shared with the wire (`QUEST_LIMITS` of @ronnage/protocol; a content-build test keeps both
 * in step) and with the DB checks of migration 0015.
 */
export const QUEST_CONTENT_LIMITS = {
  /** `quest.*` and `contract.*` ids. */
  maxIdLength: 64,
  /** Quest object ids. */
  maxObjectIdLength: 32,
  /** Running quests including contracts (upper bound of `rules.max_active`). */
  maxActive: 32,
  maxQuests: 200,
  maxStages: 4,
  /** Objectives of one stage. */
  maxObjectives: 4,
  maxCount: 50,
  /** Points of one object, also the largest `use.count`. */
  maxPoints: 8,
  maxKillMobs: 8,
  maxRewardItems: 4,
  maxChoice: 6,
} as const;

/** How a quest object looks (client decoration, no collision; docs/milestones/M6.1.md §9.6). */
export const QUEST_OBJECT_MODELS = [
  'herb',
  'rune_shard',
  'rune_glow',
  'bell',
  'book',
  'chest',
  'water_ring',
  'ember_heart',
  'lantern',
  'resin',
  'wisp',
  'cone',
  'candle',
  'banner',
  // R2.2: a fire that went out, and what the Popeláři want to burn.
  'cold_fire',
  'burnt_letter',
  'burnt_toy',
  'burnt_ring',
  'burnt_board',
  // R2.4: three things Eliáš left behind, and the fire bowl on the top of Černá Hláska.
  'keeper_mug',
  'bell_strap',
  'last_page',
  'fire_bowl',
  // P2 to P5 (docs/milestones/T2.md §4.4): what lies and stands in Odlivové mělčiny.
  'lookout_lamp',
  'survey_pole',
  'oyster',
  'word_stone',
  'shrine_lantern',
  'shore_stick',
  'fish_trap',
  'dam_stones',
  'sunk_coach',
  'patrol_boat',
  'oil_jar',
  // H1: a spoon the raven carried off, kindling for the fire of a bastion, the book of service, the banner to hang up.
  'castle_spoon',
  'bastion_fire',
  'service_book',
  'banner_hook',
] as const;
export type QuestObjectModel = (typeof QUEST_OBJECT_MODELS)[number];

const snakeId = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case');
/** Chapter and board ids. */
const PartId = snakeId(QUEST_CONTENT_LIMITS.maxObjectIdLength);
export const QuestObjectId = snakeId(QUEST_CONTENT_LIMITS.maxObjectIdLength);

const Count = PositiveInt.max(QUEST_CONTENT_LIMITS.maxCount);
/** One letter, unique in the whole quest: key of the progress and of the texts `obj.<id>`. */
export const ObjectiveId = z.string().regex(/^[a-h]$/, 'must be one letter a to h');

const KillObjective = z.strictObject({
  id: ObjectiveId,
  kind: z.literal('kill'),
  /** Any of these templates counts. */
  mobs: z.array(MobId).min(1).max(QUEST_CONTENT_LIMITS.maxKillMobs),
  count: Count,
  /** A point in the ground the words of the quest mean: the way leads there. Without it many mobs near the giver win. */
  near: Vec2.optional(),
});
/** Real items from the bag, consumed at the hand-in; only in the last stage (content-build). */
const DeliverObjective = z.strictObject({
  id: ObjectiveId,
  kind: z.literal('deliver'),
  item: ItemId,
  count: Count,
});
/**
 * R2.3: a part in an event that earned a reward: at the end of an invasion that was won, or of any step of a chain. `step`
 * = only this one; `outcome: any` counts a lost step too. Never in the main story (content-build): it must not wait for others.
 */
const EventObjective = z.strictObject({
  id: ObjectiveId,
  kind: z.literal('event'),
  event: EventId,
  step: QuestObjectId.optional(),
  outcome: z.enum(['any', 'success']),
});
/** R2.4: win a fight of its own (`content/encounters`). It waits for nobody, so the main story may ask for it. */
const EncounterObjective = z.strictObject({
  id: ObjectiveId,
  kind: z.literal('encounter'),
  encounter: EncounterId,
});
/** R3: say one's answer at the old lamp (`branches.question`). Holds for whoever has one already. */
const AnswerObjective = z.strictObject({ id: ObjectiveId, kind: z.literal('answer') });
/** Use `count` different points of the object. P3: a contract may ask for it, too; its points are free again with the next one. */
const UseObjective = z.strictObject({
  id: ObjectiveId,
  kind: z.literal('use'),
  object: QuestObjectId,
  count: PositiveInt.max(QUEST_CONTENT_LIMITS.maxPoints),
});
export const QuestObjectiveSchema = z.discriminatedUnion('kind', [
  KillObjective,
  DeliverObjective,
  z.strictObject({ id: ObjectiveId, kind: z.literal('talk'), npc: NpcId }),
  /** Enter the rectangle of a zone area (every area, not only the first match). */
  z.strictObject({ id: ObjectiveId, kind: z.literal('visit'), area: PartId }),
  /** Know the waystone (also one discovered long before). */
  z.strictObject({ id: ObjectiveId, kind: z.literal('waystone'), waystone: PartId }),
  UseObjective,
  EventObjective,
  EncounterObjective,
  AnswerObjective,
]);
export type QuestObjective = z.output<typeof QuestObjectiveSchema>;
export type QuestObjectiveKind = QuestObjective['kind'];

export const QuestRewardItemSchema = z.strictObject({ item: ItemId, qty: PositiveInt });
export const QuestRewardsSchema = z.strictObject({
  /** Fixed: no XP boost, no cut by the level difference. */
  xp: NonNegativeInt,
  sp: NonNegativeInt,
  currency: NonNegativeInt,
  items: z.array(QuestRewardItemSchema).max(QUEST_CONTENT_LIMITS.maxRewardItems).optional(),
  /**
   * Pieces for all classes; a character is offered the ones its class can wear
   * (`rewardChoice` of @ronnage/shared): one left = granted without asking, more = it picks one.
   */
  choice: z.array(ItemId).min(1).max(QUEST_CONTENT_LIMITS.maxChoice).optional(),
});
export type QuestRewards = z.output<typeof QuestRewardsSchema>;

export const QuestStageSchema = z.strictObject({
  objectives: z.array(QuestObjectiveSchema).min(1).max(QUEST_CONTENT_LIMITS.maxObjectives),
});
export type QuestStage = z.output<typeof QuestStageSchema>;

export const QUEST_CATEGORIES = ['main', 'side'] as const;
export type QuestCategory = (typeof QUEST_CATEGORIES)[number];

export const QuestSchema = z
  .strictObject({
    id: QuestId,
    category: z.enum(QUEST_CATEGORIES),
    /** Id of a `chapters` entry; required for `main`, forbidden for `side`. */
    chapter: PartId.optional(),
    /** Words above the title only: made for more players / asks for a rare mob. */
    group: z.literal(true).optional(),
    rare_hunt: z.literal(true).optional(),
    /** H1: a side quest that keeps its mark in the world however far the character has outgrown it (`isTrivial` of @ronnage/shared). */
    beckons: z.literal(true).optional(),
    min_level: PositiveInt,
    classes: z.array(ClassId).min(1).optional(),
    giver: NpcId,
    /** Default: the giver (`questTurnIn`). */
    turn_in: NpcId.optional(),
    requires: z
      .strictObject({
        /** All of them done... */
        quests: z.array(QuestId).min(1),
        /** ...or the character has at least this level (nobody is locked out of a chapter). */
        or_level: PositiveInt.optional(),
      })
      .optional(),
    /**
     * Who takes the quest knows this waystone from then on, as if he had stood at it: the giver shows the way (the port of Kotvín). It stays known
     * when the quest is abandoned.
     */
    teaches: PartId.optional(),
    /** In this order; the objectives of one stage in any order. */
    stages: z.array(QuestStageSchema).min(1).max(QUEST_CONTENT_LIMITS.maxStages),
    rewards: QuestRewardsSchema,
  })
  .superRefine((quest, ctx) => {
    if ((quest.category === 'main') !== (quest.chapter !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['chapter'],
        message: 'is required for a main quest and only allowed there',
      });
    }
    if (quest.beckons && quest.category !== 'side') {
      ctx.addIssue({
        code: 'custom',
        path: ['beckons'],
        message: 'is only for a side quest: the mark of a main quest never goes',
      });
    }
    const seen = new Set<string>();
    quest.stages.forEach((stage, s) =>
      stage.objectives.forEach((objective, o) => {
        if (seen.has(objective.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['stages', s, 'objectives', o, 'id'],
            message: `duplicate objective id "${objective.id}" (unique in the whole quest)`,
          });
        }
        seen.add(objective.id);
      }),
    );
  });
export type Quest = z.output<typeof QuestSchema>;

/** Name: `quest_chapter.<id>.name`. Orders are unique and gapless from 1 (content-build). */
export const QuestChapterSchema = z.strictObject({
  id: PartId,
  order: PositiveInt.max(20),
});
export type QuestChapter = z.output<typeof QuestChapterSchema>;

/** One daily contract: a single stage with one objective, given and taken by the board's person. */
export const QuestContractSchema = z.strictObject({
  id: ContractId,
  min_level: PositiveInt,
  objective: z.discriminatedUnion('kind', [
    KillObjective,
    DeliverObjective,
    EventObjective,
    EncounterObjective,
    UseObjective,
  ]),
  rewards: QuestRewardsSchema,
});
export type QuestContract = z.output<typeof QuestContractSchema>;

export const QuestBoardSchema = z
  .strictObject({
    id: PartId,
    npc: NpcId,
    /** Contracts offered on one day (`contractsOfDay`), the same for everybody. */
    per_day: PositiveInt.max(8),
    /** Characters above this level get nothing here any more. */
    max_level: PositiveInt,
    contracts: z.array(QuestContractSchema).min(1).max(32),
  })
  .refine((board) => board.contracts.length >= board.per_day, {
    path: ['contracts'],
    error: 'must hold at least per_day contracts',
  });
export type QuestBoard = z.output<typeof QuestBoardSchema>;

/** Something to use in the world. The client draws it, the server only checks the distance. */
export const QuestObjectSchema = z.strictObject({
  id: QuestObjectId,
  model: z.enum(QUEST_OBJECT_MODELS),
  points: z.array(Vec2).min(1).max(QUEST_CONTENT_LIMITS.maxPoints),
  /**
   * P3: it can be seen and used only while the tide stands over it, at least `balance.tide.wade_from_m` deep (`isUnderWater` of @ronnage/shared, asked
   * by both sides). Never for the main story (content-build): that waits for no phase.
   */
  under_water: z.literal(true).optional(),
  /**
   * H1: tracker, compass and maps lead to the points in the order they are written, not to the nearest one. For things on floors of another height: what is
   * nearest as the crow flies lies behind a wall and five metres up. They may still be used in any order.
   */
  in_order: z.literal(true).optional(),
});
export type QuestObject = z.output<typeof QuestObjectSchema>;

/** `content/quests/rules.yaml`. */
export const QuestRulesSchema = z.strictObject({
  /** Running quests including contracts. */
  max_active: PositiveInt.max(QUEST_CONTENT_LIMITS.maxActive),
  /** A kill counts from this share of the damage... */
  credit_min_share: z.number().gt(0).max(1),
  /** ...(or for the last blow) within this distance of the corpse (m). */
  credit_radius_m: Positive,
  use_radius_m: Positive,
  /** Channel of a quest object (s). */
  use_s: Positive,
  /** A side quest more than this many levels below the character gets no mark in the world. */
  trivial_levels: PositiveInt,
  /** A quest is announced this many levels ahead (`soon`). */
  soon_levels: NonNegativeInt,
  /** A hand-in waits this long for a running inventory change, then `busy` (s). */
  turn_in_wait_s: Positive,
  daily: z.strictObject({
    /** IANA zone of `reset_at` (content-build checks it with Intl). */
    timezone: z.string().min(1).max(64),
    /** Wall-clock time at which the contract day changes. */
    reset_at: ClockTimeSchema,
    /** Contracts accepted on one day over all boards (abandoned ones do not count). */
    max_per_day: PositiveInt.max(QUEST_CONTENT_LIMITS.maxActive),
  }),
});
export type QuestRules = z.output<typeof QuestRulesSchema>;

const fileParts = {
  chapters: z.array(QuestChapterSchema),
  quests: z.array(QuestSchema),
  boards: z.array(QuestBoardSchema),
  objects: z.array(QuestObjectSchema),
};
/** One file of `content/quests/` besides `rules.yaml`. */
export const QuestFileSchema = z
  .strictObject({
    chapters: fileParts.chapters.optional(),
    quests: fileParts.quests.optional(),
    boards: fileParts.boards.optional(),
    objects: fileParts.objects.optional(),
  })
  .refine((file) => Object.values(file).some((part) => part !== undefined), {
    error: 'needs at least one of chapters, quests, boards, objects',
  });
export type QuestFile = z.output<typeof QuestFileSchema>;

/** Bundle part `quests`: the rules and all files concatenated in name order. */
export const QuestsContentSchema = z.strictObject({ rules: QuestRulesSchema, ...fileParts });
export type QuestsContent = z.output<typeof QuestsContentSchema>;

// --- small pure lookups (sim, server and client) --------------------------------------------------

/** Whether an id names a daily contract (`contract.*`) and not a quest. */
export const isContractId = (id: string): boolean => id.startsWith('contract.');

/** Who takes the finished quest. */
export const questTurnIn = (quest: Pick<Quest, 'giver' | 'turn_in'>): NpcId =>
  quest.turn_in ?? quest.giver;

// --- text keys ------------------------------------------------------------------------------------

export type QuestText = 'name' | 'summary' | 'offer' | 'progress' | 'complete';
/** `quest.<id>.<text>`; contracts only have `name` and `summary`. */
export const questTextKey = (id: string, text: QuestText): string => `${id}.${text}`;
/** Own words of an objective: `visit`, `use` (also of a contract), `event`, `encounter`, `answer` and a `kill` of more than two templates have them. */
export const objectiveTextKey = (id: string, objective: string): string => `${id}.obj.${objective}`;
/** What the person says when a `talk` objective completes (optional text). */
export const questSayKey = (id: string, objective: string): string => `${id}.say.${objective}`;
export const chapterNameKey = (id: string): string => `quest_chapter.${id}.name`;
