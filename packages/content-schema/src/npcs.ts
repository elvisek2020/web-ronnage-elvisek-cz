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
    /** M6.1: the character has this quest in its log (running or ready to hand in). */
    quest_active: QuestId.optional(),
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

/** Where a person stands in a zone (`zone.npcs`), on walkable ground; NPCs have no collision. */
export const NpcPlacementSchema = z.strictObject({
  npc: NpcId,
  x: z.number(),
  z: z.number(),
  /** Point the NPC looks at when nobody talks to it. */
  face: Vec2,
});
export type NpcPlacement = z.output<typeof NpcPlacementSchema>;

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
