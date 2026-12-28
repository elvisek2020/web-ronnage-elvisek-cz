/**
 * M6 (ADR 0049, ADR 0050, docs/milestones/M6.md §4.1): people, dialogues and shops.
 * `content/npcs/<name>.yaml` → `bundle.npcs`, `content/dialogues/<name>.yaml` → `bundle.dialogues`,
 * `content/shops/<name>.yaml` → `bundle.shops`; a zone places people with `npcs`.
 *
 * An NPC is static content addressed by its id, not a sim entity (no state, no AOI). The schemas
 * check one document; references, reachable nodes, places and prices are checked by
 * tools/content-build (`npcs.ts`).
 */
import { z } from 'zod';
import { AppearanceId, AssetId } from './appearance';
import { BranchAnswerSchema } from './branches';
import {
  ClassId,
  DialogueId,
  HexColor,
  I18nKey,
  ItemId,
  NonNegative,
  NpcId,
  Positive,
  PositiveInt,
  Probability,
  QuestId,
  ShopId,
  Vec2,
} from './common';
import { EventId } from './event-parts';

/**
 * Bounds shared with the wire (`NPC_LIMITS` of @ronnage/protocol; content-build tests keep both in
 * step, the sim's command schemas use these).
 */
export const NPC_CONTENT_LIMITS = {
  maxIdLength: 64,
  /** Options of one dialogue node. */
  maxOptions: 6,
  /** Wares of one shop. */
  maxStock: 60,
  /** Lines of one sale. */
  maxSellLines: 40,
  maxBuyQty: 99,
  maxBuyback: 20,
} as const;

/** What a person does: cloth colour and icon of the plate and the windows (M6-UI.md §3). */
export const NPC_ROLES = [
  'weaponsmith',
  'armourer',
  'quartermaster',
  'alchemist',
  'innkeeper',
  'trader',
  'keeper',
  // M6.5: somebody of the watch, somebody on the road.
  'guard',
  'traveller',
] as const;
export type NpcRole = (typeof NPC_ROLES)[number];

/** Idle loop of the figure (client; optional clips of content/visuals/characters.yaml). */
export const NPC_IDLES = ['stand', 'fold_arms', 'lantern'] as const;
export type NpcIdle = (typeof NPC_IDLES)[number];

/** Decoration around the person (client only, no collision). */
export const NPC_KITS = ['smithy', 'armoury', 'herbs', 'inn', 'wagon', 'lore', 'none'] as const;
export type NpcKit = (typeof NPC_KITS)[number];

/**
 * Pieces of clothing worn over the outfit (client, `render/figures/garments.ts`: built around the body,
 * no model file): long skirt or robe, apron with a bib, cloak down the back, shawl over the shoulders,
 * head scarf, hair tied into a bun (its `color` is the hair colour of the person when left out).
 */
export const NPC_GARMENTS = ['skirt', 'apron', 'cloak', 'shawl', 'scarf', 'bun'] as const;
export type NpcGarment = (typeof NPC_GARMENTS)[number];

export const NpcWearSchema = z.strictObject({
  piece: z.enum(NPC_GARMENTS),
  color: HexColor.optional(),
});
export type NpcWear = z.output<typeof NpcWearSchema>;

export const NpcLookSchema = z.strictObject({
  /** Key of `appearance.outfits` (`ranger`, `peasant`). */
  outfit: AppearanceId,
  /**
   * Colour of the clothes (shirt, tunic); the whole procedural figure on quality `low`. The option
   * `outfit_color: natural` keeps the colours of the outfit's texture instead.
   */
  color: HexColor,
  /** Colour of the trousers; absent = one of a few earthy tones, always the same for the person. */
  legs: HexColor.optional(),
  /** Pieces over the outfit, each at most once. */
  wear: z
    .array(NpcWearSchema)
    .max(NPC_GARMENTS.length)
    .refine((wear) => new Set(wear.map(({ piece }) => piece)).size === wear.length, {
      error: 'every piece at most once',
    })
    .optional(),
  /** Slot → option of content/appearance.yaml; a missing slot takes its first current option. */
  appearance: z.record(AppearanceId, AppearanceId),
  /** Right / left hand; both need a `gear` mount in content/visuals/characters.yaml. */
  weapon: AssetId.optional(),
  offhand: AssetId.optional(),
});
export type NpcLook = z.output<typeof NpcLookSchema>;

export const NpcSchema = z.strictObject({
  id: NpcId,
  /** `npc.<name>.name`. */
  name_key: I18nKey,
  /** Icon and cloth. */
  role: z.enum(NPC_ROLES),
  /** Words on the plate and pennant (`npc.<name>.role`). */
  role_key: I18nKey,
  look: NpcLookSchema,
  idle: z.enum(NPC_IDLES).default('stand'),
  kit: z.enum(NPC_KITS).default('none'),
  dialogue: DialogueId,
  /** Opened by a dialogue option of kind `shop`; absent = no trade. */
  shop: ShopId.optional(),
  /**
   * M6.5 (ADR 0083): keeps the chests, opened by a dialogue option of kind `chest`. Never somebody with a `route`: a chest
   * is found where it was yesterday.
   */
  chest: z.literal(true).optional(),
  /** V3 (ADR 0097): tempers buckles for whoever talks to it, while `balance.buckles` is on. No option of the dialogue: the client draws a tab. */
  buckles: z.literal(true).optional(),
  /** R3 (ADR 0093, addendum): teaches the next button of an answer, while `question` of content/branches.yaml is there. A tab of the client, too. */
  answers: z.literal(true).optional(),
});
export type Npc = z.output<typeof NpcSchema>;

/** Node and option ids of a dialogue. */
export const DialogueRefId = z
  .string()
  .max(NPC_CONTENT_LIMITS.maxIdLength)
  .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case');

/**
 * When a start entry or an option applies: every given field must hold (`conditionHolds` of
 * @ronnage/shared; facts from `registerDialogueFacts` of the sim module `npc`). M6.1 added the
 * optional quest fields. At least one field, so a forgotten value never means "always".
 */
export const DialogueConditionSchema = z
  .strictObject({
    /** The character has not talked to this NPC since the zone started. */
    first_visit: z.literal(true).optional(),
    level_min: PositiveInt.optional(),
    level_max: PositiveInt.optional(),
    class: ClassId.optional(),
    /** M6.1: the character finished this quest. */
    quest_done: QuestId.optional(),
    /** H1: the character has not finished this quest (it may run); the same word as `zone.npcs[].when`. Never holds while the log is not known. */
    quest_open: QuestId.optional(),
    /** M6.1: the character has this quest in its log (running or ready to hand in). */
    quest_active: QuestId.optional(),
    /** R3: the character gave this answer (its own one, never a lent one). */
    answer: BranchAnswerSchema.optional(),
    /** M6.5: a walker stands at this stop of its route, or is on the way (`WALK_ROAD`). Never holds for somebody else. */
    at_stop: DialogueRefId.optional(),
    /**
     * R2.3: this chain of events runs (announced or running; `step` = only this step), or with `aftermath` this aftermath
     * lasts. Everybody hears the same, whether they took part or not.
     */
    event: z
      .strictObject({
        id: EventId,
        step: DialogueRefId.optional(),
        aftermath: DialogueRefId.optional(),
      })
      .refine(({ step, aftermath }) => step === undefined || aftermath === undefined, {
        error: 'either a step or an aftermath',
      })
      .optional(),
  })
  .refine((when) => Object.values(when).some((value) => value !== undefined), {
    error: 'a condition needs at least one field',
  });
export type DialogueCondition = z.output<typeof DialogueConditionSchema>;

const optionBase = {
  id: DialogueRefId,
  text_key: I18nKey,
  when: DialogueConditionSchema.optional(),
};
export const DialogueOptionSchema = z.discriminatedUnion('kind', [
  /** Shows another node of the same dialogue. */
  z.strictObject({ ...optionBase, kind: z.literal('goto'), node: DialogueRefId }),
  /** Opens the NPC's shop (the conversation stays open behind it). */
  z.strictObject({ ...optionBase, kind: z.literal('shop') }),
  /** Ends the conversation. */
  z.strictObject({ ...optionBase, kind: z.literal('end') }),
  /** M6.5: opens the chests of the character and of its account (`npc.chest`), right after the shop. */
  z.strictObject({ ...optionBase, kind: z.literal('chest') }),
]);
export type DialogueOption = z.output<typeof DialogueOptionSchema>;

export const DialogueNodeSchema = z.strictObject({
  /** What the NPC says (`npc_text.<name>.<node>`, at most 240 characters). */
  text_key: I18nKey,
  options: z.array(DialogueOptionSchema).min(1).max(NPC_CONTENT_LIMITS.maxOptions),
});
export type DialogueNode = z.output<typeof DialogueNodeSchema>;

export const DialogueSchema = z.strictObject({
  id: DialogueId,
  /** First entry whose `when` holds; the last one has no `when` (content-build). */
  start: z
    .array(z.strictObject({ when: DialogueConditionSchema.optional(), node: DialogueRefId }))
    .min(1),
  nodes: z.record(DialogueRefId, DialogueNodeSchema),
});
export type Dialogue = z.output<typeof DialogueSchema>;

export const ShopSchema = z.strictObject({
  id: ShopId,
  name_key: I18nKey,
  /** Multiplies the base price of every ware (small posts 1.15); selling is the same everywhere. */
  price_factor: z.number().min(1).max(2).default(1),
  /** Unlimited stock; the order has no meaning (the client sorts by usefulness). */
  stock: z
    .array(z.strictObject({ item: ItemId }))
    .min(1)
    .max(NPC_CONTENT_LIMITS.maxStock),
});
export type Shop = z.output<typeof ShopSchema>;

// --- M6.5: people who walk (ADR 0085, docs/milestones/M6.5.md §3.3) --------------------------------

/** Value of the condition `at_stop` between two stops; no stop may have this id. */
export const WALK_ROAD = 'road';
/** Slowest and fastest walk (m/s): slower looks like a stroll in a dream, faster like flight. */
export const WALK_SPEED_MPS = { min: 1.2, max: 2.6 } as const;
/** Animals that walk with somebody. */
export const WALK_ANIMALS = ['donkey'] as const;
export type WalkAnimal = (typeof WALK_ANIMALS)[number];

export const NpcRouteStopSchema = z.strictObject({
  id: DialogueRefId.refine((id) => id !== WALK_ROAD, { error: `"${WALK_ROAD}" is not a stop` }),
  x: z.number(),
  z: z.number(),
  /** Point it looks at while it waits. */
  face: Vec2,
  /** Name of the place (atlas: „na cestě do: …“). */
  name_key: I18nKey,
});
export type NpcRouteStop = z.output<typeof NpcRouteStopSchema>;

/** From where the trip before it ended to the stop `to`. */
export const NpcRouteTripSchema = z.strictObject({
  to: DialogueRefId,
  /** Hour of the game day (`visuals.atmosphere`), 6.5 = 6:30. */
  departs: z.number().min(0).lt(24),
  /** Points it must pass, in this order (a round, a detour with a view). */
  via: z.array(Vec2).min(1).max(12).optional(),
});
export type NpcRouteTrip = z.output<typeof NpcRouteTripSchema>;

/** Who walks behind it on the same path (client only). */
export const NpcCompanionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('animal'),
    model: z.enum(WALK_ANIMALS),
    behind_m: z.number().min(1).max(6),
  }),
  z.strictObject({
    kind: z.literal('person'),
    look: NpcLookSchema,
    behind_m: z.number().min(1).max(6),
  }),
]);
export type NpcCompanion = z.output<typeof NpcCompanionSchema>;

/**
 * A timetable of one game day, compiled by content-build into `bundle.walks` (walks.ts). The day ends at the first stop,
 * where the next one begins.
 */
export const NpcRouteSchema = z
  .strictObject({
    speed_mps: z.number().min(WALK_SPEED_MPS.min).max(WALK_SPEED_MPS.max),
    /** Where it can be met („mezi Lipovcem a Smolnou hutí“). */
    name_key: I18nKey,
    /** The first one is the place of the placement itself. */
    stops: z.array(NpcRouteStopSchema).min(1).max(8),
    trips: z.array(NpcRouteTripSchema).min(1).max(24),
    companion: NpcCompanionSchema.optional(),
  })
  .superRefine(({ stops, trips }, ctx) => {
    const issue = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const first = stops[0]?.id;
    let from = first;
    stops.forEach(({ id }, i) => {
      if (stops.findIndex((other) => other.id === id) !== i)
        issue(['stops', i, 'id'], `duplicate stop "${id}"`);
      if (!trips.some((trip) => trip.to === id))
        issue(['stops', i, 'id'], `no trip goes to "${id}"`);
    });
    trips.forEach(({ to, departs, via }, i) => {
      if (!stops.some(({ id }) => id === to)) issue(['trips', i, 'to'], `unknown stop "${to}"`);
      else if (to === from && !via) issue(['trips', i, 'to'], `it is at "${to}" already`);
      if (i > 0 && departs <= (trips[i - 1]?.departs ?? 0))
        issue(['trips', i, 'departs'], 'must be later than the trip before');
      from = to;
    });
    if (from !== first && stops.some(({ id }) => id === from))
      issue(['trips', trips.length - 1, 'to'], `the day must end at the first stop "${first}"`);
  });
export type NpcRoute = z.output<typeof NpcRouteSchema>;

/** Where a person stands in a zone (`zone.npcs`), on walkable ground; NPCs have no collision. */
export const NpcPlacementSchema = z.strictObject({
  npc: NpcId,
  x: z.number(),
  z: z.number(),
  /** Point the NPC looks at when nobody talks to it. */
  face: Vec2,
  /** M6.5: it walks; `x`, `z` and `face` are then its first stop. */
  route: NpcRouteSchema.optional(),
  /**
   * P4: it stands here only for whoever has finished this quest, or has not (`isPlacedFor` of @ronnage/shared, asked by both sides about the log of
   * the one who looks). A person may have two such rows, one of each kind for the same quest, never with a `route`.
   */
  when: z
    .strictObject({ quest_done: QuestId.optional(), quest_open: QuestId.optional() })
    .refine(
      ({ quest_done, quest_open }) => (quest_done === undefined) !== (quest_open === undefined),
      {
        error: 'either quest_done or quest_open',
      },
    )
    .optional(),
  /** What it says under the name here instead of `role_key` of the person: after a story one may be somebody else. */
  role_key: I18nKey.optional(),
});
export type NpcPlacement = z.output<typeof NpcPlacementSchema>;

/** `balance.npc.walk`: how people on the road wait for those who talk to them (M6.5). */
export const NpcWalkRulesSchema = z.strictObject({
  /** Shortest stay at a stop, also for somebody who is late (s). */
  min_stay_s: Positive,
  /** Somebody on the road can be held this long in one piece … (s) */
  hold_max_s: Positive,
  /** … and then not for this long (s). */
  hold_pause_s: Positive,
  /** A hold lasts at least this long, however fast the talk is over (s). */
  hold_min_s: Positive,
  /** Later than this nobody can stop it on the road until it has caught up (s). */
  late_max_s: Positive,
  /** Nobody this near when it arrives: it is on time again (m). */
  reset_range_m: Positive,
  /** Whoever stands this near to an announced or running invasion does not set off (m). */
  raid_range_m: Positive,
  /** A larger error of the clock is set right at once … (s) */
  clock_jump_s: Positive,
  /** … a smaller one by at most this much a tick (ms). */
  clock_slew_ms: Positive,
});
export type NpcWalkRules = z.output<typeof NpcWalkRulesSchema>;

/** `balance.npc`: distances of a conversation (m). */
export const NpcRulesSchema = z
  .strictObject({
    /** A conversation opens within this distance. */
    talk_range_m: Positive,
    /** A farther NPC up to this straight distance is walked to first, else refused. */
    approach_max_m: Positive,
    /** Beyond it the conversation (and trade) ends. */
    leave_range_m: Positive,
    /** Client: the talk prompt and the key `G` reach this far. */
    prompt_range_m: Positive,
    /** M6.5, optional: needed as soon as somebody has a `route` (content-build). */
    walk: NpcWalkRulesSchema.optional(),
  })
  .superRefine((rules, ctx) => {
    if (rules.leave_range_m <= rules.talk_range_m) {
      ctx.addIssue({
        code: 'custom',
        path: ['leave_range_m'],
        message: 'must be greater than talk_range_m',
      });
    }
    if (rules.approach_max_m < rules.prompt_range_m) {
      ctx.addIssue({
        code: 'custom',
        path: ['approach_max_m'],
        message: 'must be at least prompt_range_m',
      });
    }
  });
export type NpcRules = z.output<typeof NpcRulesSchema>;

/** `balance.shop`: prices and limits of trading (ADR 0050). */
export const ShopRulesSchema = z.strictObject({
  /** Share of `item.price` a shop pays, by item type (`sellUnitPrice`). */
  sell_factor: z.strictObject({
    material: Probability,
    weapon: Probability,
    armor: Probability,
    consumable: Probability,
  }),
  /** Most pieces of a stackable ware in one purchase. */
  max_buy_qty: PositiveInt.max(NPC_CONTENT_LIMITS.maxBuyQty),
  /** Sold lines a character can take back. */
  buyback_slots: PositiveInt.max(NPC_CONTENT_LIMITS.maxBuyback),
  /** They are kept this long after the character left the zone (s). */
  buyback_keep_s: NonNegative,
  /** Client: a double click asks before spending more than this share of the money. */
  confirm_price_share: Probability,
});
export type ShopRules = z.output<typeof ShopRulesSchema>;
