/**
 * Zod schemas for content YAML (PRD §10). One file per entity in content/<collection>/*.yaml.
 * Schemas validate a single document; references between documents (drop -> item, ...) and
 * i18n keys are checked by tools/content-build.
 */
import { z } from 'zod';
import {
  ClassId,
  CurrencyId,
  DropTableId,
  I18nKey,
  ItemId,
  MobId,
  NonNegative,
  NonNegativeInt,
  Positive,
  PositiveInt,
  Probability,
  ShopId,
  SkillId,
  Vec2,
  ZoneId,
} from './common';

export const CombatStatsSchema = z.strictObject({
  hp: PositiveInt,
  mp: NonNegativeInt,
  patk: NonNegative,
  pdef: NonNegative,
  matk: NonNegative,
  mdef: NonNegative,
  /** Attacks per second. */
  atk_speed: Positive,
  /** Metres per second. */
  move_speed: Positive,
});

export const MobSchema = z.strictObject({
  id: MobId,
  name_key: I18nKey,
  level: PositiveInt,
  model: z.string().min(1),
  stats: CombatStatsSchema,
  ai: z
    .strictObject({
      type: z.enum(['passive', 'aggressive']),
      aggro_range: NonNegative,
      leash_range: Positive,
    })
    .superRefine((ai, ctx) => {
      if (ai.leash_range < ai.aggro_range) {
        ctx.addIssue({
          code: 'custom',
          path: ['leash_range'],
          message: 'leash_range must be >= aggro_range',
        });
      }
    }),
  xp: NonNegativeInt,
  sp: NonNegativeInt,
  drop_table: DropTableId.optional(),
  respawn_s: Positive,
});

export const ItemTypeSchema = z.enum(['weapon', 'armor', 'consumable', 'material']);
export const EquipSlotSchema = z.enum([
  'right_hand',
  'left_hand',
  'head',
  'chest',
  'legs',
  'hands',
  'feet',
]);
/** Own grade ladder (F2 mechanic); `none` for starter gear. */
export const GradeSchema = z.enum(['none', 'bronze', 'silver', 'gold', 'platinum']);

const EQUIPMENT_TYPES: ReadonlySet<string> = new Set(['weapon', 'armor']);

export const ItemSchema = z
  .strictObject({
    id: ItemId,
    name_key: I18nKey,
    type: ItemTypeSchema,
    slot: EquipSlotSchema.optional(),
    grade: GradeSchema.default('none'),
    stats: CombatStatsSchema.partial().optional(),
    use: z
      .strictObject({ kind: z.enum(['restore_hp', 'restore_mp']), amount: PositiveInt })
      .optional(),
    /** Base price in currency units (shops may override). */
    price: NonNegativeInt,
    stackable: z.boolean(),
    enchantable: z.boolean().default(false),
  })
  .superRefine((item, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    const equipment = EQUIPMENT_TYPES.has(item.type);
    if (equipment && !item.slot) issue('slot', `${item.type} must have a slot`);
    if (!equipment && item.slot) issue('slot', `only weapon/armor may have a slot`);
    if (!equipment && item.stats) issue('stats', `only weapon/armor may have stats`);
    if (equipment && item.stackable) issue('stackable', `${item.type} must not be stackable`);
    if (!equipment && item.enchantable) issue('enchantable', `only weapon/armor are enchantable`);
    if (item.type === 'consumable' && !item.use) issue('use', 'consumable must define use');
    if (item.type !== 'consumable' && item.use) issue('use', 'only consumables may define use');
  });

export const SkillLevelSchema = z.strictObject({
  level: PositiveInt,
  req_char_level: PositiveInt,
  mp_cost: NonNegativeInt,
  cooldown_s: NonNegative,
  cast_s: NonNegative,
  range: Positive,
  power: NonNegative,
});

export const SkillSchema = z.strictObject({
  id: SkillId,
  name_key: I18nKey,
  classes: z.array(ClassId).min(1),
  levels: z
    .array(SkillLevelSchema)
    .min(1)
    .superRefine((levels, ctx) => {
      levels.forEach((entry, index) => {
        if (entry.level !== index + 1) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'level'],
            message: `levels must be listed as 1, 2, 3, ... (expected ${index + 1})`,
          });
        }
        const previous = levels[index - 1];
        if (previous && entry.req_char_level < previous.req_char_level) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'req_char_level'],
            message: 'req_char_level must not decrease between skill levels',
          });
        }
      });
    }),
  effect: z.strictObject({
    kind: z.enum(['physical_damage', 'magic_damage', 'heal']),
    scaling: z.enum(['patk', 'matk']),
  }),
});

/** Reports an issue on `max` when `min > max`. */
function minNotAboveMax(value: { min: number; max: number }, ctx: z.RefinementCtx) {
  if (value.min > value.max) {
    ctx.addIssue({ code: 'custom', path: ['max'], message: 'max must be >= min' });
  }
}

export const DropEntrySchema = z
  .strictObject({
    item: ItemId,
    min: PositiveInt,
    max: PositiveInt,
    /** Relative weight inside its group (one entry is picked per successful group roll). */
    weight: PositiveInt,
  })
  .superRefine(minNotAboveMax);

export const DropTableSchema = z.strictObject({
  id: DropTableId,
  currency: z
    .strictObject({ min: NonNegativeInt, max: NonNegativeInt, chance: Probability })
    .superRefine(minNotAboveMax)
    .optional(),
  /** Each group rolls independently with `chance`. */
  groups: z.array(z.strictObject({ chance: Probability, items: z.array(DropEntrySchema).min(1) })),
});

export const ZoneSchema = z
  .strictObject({
    id: ZoneId,
    name_key: I18nKey,
    /** Tiled map file under content/maps (optional until M2). */
    map: z.string().min(1).optional(),
    /** Zone extent in metres; coordinates run from (0, 0) to (width, depth). */
    size: z.strictObject({ width: Positive, depth: Positive }),
    spawn_point: Vec2,
    spawns: z.array(
      z.strictObject({ mob: MobId, count: PositiveInt, center: Vec2, radius: NonNegative }),
    ),
    npcs: z
      .array(z.strictObject({ name_key: I18nKey, position: Vec2, shop: ShopId.optional() }))
      .default([]),
  })
  .superRefine((zone, ctx) => {
    const inside = (point: Vec2, path: PropertyKey[]) => {
      const { width, depth } = zone.size;
      if (point.x < 0 || point.x > width || point.z < 0 || point.z > depth) {
        ctx.addIssue({
          code: 'custom',
          path,
          message: `must lie inside the zone (0..${width}, 0..${depth})`,
        });
      }
    };
    inside(zone.spawn_point, ['spawn_point']);
    zone.spawns.forEach((spawn, i) => inside(spawn.center, ['spawns', i, 'center']));
    zone.npcs.forEach((npc, i) => inside(npc.position, ['npcs', i, 'position']));
  });

export const BaseAttributesSchema = z.strictObject({
  str: PositiveInt,
  dex: PositiveInt,
  con: PositiveInt,
  int: PositiveInt,
  wis: PositiveInt,
  will: PositiveInt,
});

export const ClassSchema = z.strictObject({
  id: ClassId,
  name_key: I18nKey,
  attributes: BaseAttributesSchema,
  base_hp: PositiveInt,
  base_mp: NonNegativeInt,
  hp_per_level: NonNegative,
  mp_per_level: NonNegative,
  starting_zone: ZoneId,
  starting_items: z.array(ItemId).default([]),
});

export const ShopSchema = z.strictObject({
  id: ShopId,
  name_key: I18nKey,
  /** `price` overrides the item's base price in this shop. */
  items: z.array(z.strictObject({ item: ItemId, price: NonNegativeInt.optional() })).min(1),
  /** Fraction of item price paid when a player sells to this shop. */
  sell_ratio: Probability,
});

/** content/balance.yaml: tunable constants used by @ronnage/shared formulas and the sim. */
export const BalanceSchema = z.strictObject({
  /** xp_to_next(L) = round(base * L^exponent), levels 1..max_level. */
  xp_curve: z.strictObject({
    base: Positive,
    exponent: Positive,
    max_level: z.number().int().min(2),
  }),
  inventory: z.strictObject({ slots: PositiveInt }),
  /** The single in-game currency (MVP): dropped by mobs, used by shops. */
  currency: z.strictObject({ id: CurrencyId, name_key: I18nKey }),
});

/**
 * content/i18n/<locale>.yaml after flattening: dotted key -> ICU MessageFormat string.
 * (The YAML may nest keys; content-build flattens `a: { b: x }` to `a.b: x`.)
 */
export const I18nCatalogSchema = z.record(I18nKey, z.string().min(1));

export type CombatStats = z.output<typeof CombatStatsSchema>;
export type Mob = z.output<typeof MobSchema>;
export type ItemType = z.output<typeof ItemTypeSchema>;
export type EquipSlot = z.output<typeof EquipSlotSchema>;
export type Grade = z.output<typeof GradeSchema>;
export type Item = z.output<typeof ItemSchema>;
export type SkillLevel = z.output<typeof SkillLevelSchema>;
export type Skill = z.output<typeof SkillSchema>;
export type DropEntry = z.output<typeof DropEntrySchema>;
export type DropTable = z.output<typeof DropTableSchema>;
export type Zone = z.output<typeof ZoneSchema>;
export type BaseAttributes = z.output<typeof BaseAttributesSchema>;
export type CharacterClass = z.output<typeof ClassSchema>;
export type Shop = z.output<typeof ShopSchema>;
export type Balance = z.output<typeof BalanceSchema>;
export type XpCurve = Balance['xp_curve'];
export type I18nCatalog = z.output<typeof I18nCatalogSchema>;
