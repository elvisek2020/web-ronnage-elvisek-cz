import { z } from 'zod';

const SNAKE = '[a-z0-9]+(?:_[a-z0-9]+)*';

/** Content id like `mob.forest_wolf`: `<prefix>.<snake_case>`. */
export const contentId = <const P extends string>(prefix: P) =>
  z
    .string()
    .regex(new RegExp(`^${prefix}\\.${SNAKE}$`), `must look like "${prefix}.some_name"`)
    .transform((value) => value as `${P}.${string}`);

export const MobId = contentId('mob');
export const ItemId = contentId('item');
export const SkillId = contentId('skill');
export const DropTableId = contentId('drop');
export const ZoneId = contentId('zone');
export const ClassId = contentId('class');
export const ShopId = contentId('shop');
export const CurrencyId = contentId('currency');
/** M6: people and their dialogues (npcs.ts). */
export const NpcId = contentId('npc');
export const DialogueId = contentId('dialogue');
/** M6.1: quests and daily contracts (quests.ts); at most 64 characters (wire and DB). */
export const QuestId = contentId('quest').refine((id) => id.length <= 64, 'at most 64 characters');
export const ContractId = contentId('contract').refine(
  (id) => id.length <= 64,
  'at most 64 characters',
);

export type MobId = z.output<typeof MobId>;
export type ItemId = z.output<typeof ItemId>;
export type SkillId = z.output<typeof SkillId>;
export type DropTableId = z.output<typeof DropTableId>;
export type ZoneId = z.output<typeof ZoneId>;
export type ClassId = z.output<typeof ClassId>;
export type ShopId = z.output<typeof ShopId>;
export type CurrencyId = z.output<typeof CurrencyId>;
export type NpcId = z.output<typeof NpcId>;
export type DialogueId = z.output<typeof DialogueId>;
export type QuestId = z.output<typeof QuestId>;
export type ContractId = z.output<typeof ContractId>;

/** Dotted i18n key, e.g. `mob.forest_wolf.name`; must exist in content/i18n/cs.yaml. */
export const I18nKey = z
  .string()
  .regex(new RegExp(`^${SNAKE}(?:\\.${SNAKE})+$`), 'must be a dotted snake_case i18n key');
export type I18nKey = z.output<typeof I18nKey>;

export const NonNegative = z.number().nonnegative();
export const Positive = z.number().positive();
export const NonNegativeInt = z.number().int().nonnegative();
export const PositiveInt = z.number().int().positive();
export const Probability = z.number().min(0).max(1);

/** CSS hex colour `#rrggbb` (lower or upper case). */
export const HexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'must be a hex colour like "#a1b2c3"');

export const Vec2 = z.strictObject({ x: z.number(), z: z.number() });
export type Vec2 = z.output<typeof Vec2>;
