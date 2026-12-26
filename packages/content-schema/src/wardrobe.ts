/**
 * M6.5 (ADR 0084, docs/modules/client-armour.md): `content/visuals/wardrobe.yaml` → `ContentBundle.visuals.wardrobe`:
 * which model draws the family (`look`) an armour item belongs to. Client only, the server never reads it.
 */
import { z } from 'zod';
import { AppearanceId, AssetId } from './appearance';
import { ClassId, HexColor, ItemId } from './common';

/** The simple clothes every class has: what an empty slot shows (a bare head shows the hair). */
export const PLAIN_LOOK = 'plain';

/** Family of an armour item (`look`): snake_case like the options of the appearance. */
export const LookId = AppearanceId;

/** Slots a piece of clothing covers, head to feet. */
export const WEAR_SLOTS = ['head', 'chest', 'legs', 'hands', 'feet'] as const;
export type WearSlot = (typeof WEAR_SLOTS)[number];

/** How the `low` preset recolours its procedural figure. */
export const WardrobeLowSchema = z.strictObject({
  /** Mixed into the class colour of the body. Absent = no armour: the class colour with the chosen cloth colour. */
  cloth: HexColor.optional(),
  /** Shoulders. Absent = a darker shade of the body. */
  trim: HexColor.optional(),
  /** Cap of a character with something on its head. Absent = the family has nothing for the head. */
  head: HexColor.optional(),
});
export type WardrobeLow = z.output<typeof WardrobeLowSchema>;

/** R2.4 (ADR 0092): how the lines of a family breathe on somebody who wears all five pieces: brightness, 1 = as painted. */
export const WardrobeBreathSchema = z
  .strictObject({
    period_s: z.number().positive(),
    low: z.number().positive(),
    high: z.number().positive().max(3),
  })
  .refine(({ low, high }) => low <= high, { error: 'low must not be above high', path: ['low'] });
export type WardrobeBreath = z.output<typeof WardrobeBreathSchema>;

export const WardrobeClassSchema = z.strictObject({
  /** Texture shared by every family of the class (alpha = surface). */
  atlas: AssetId,
  /** Family (`look` of an item) → its model: the slots of the family for every body in one file. */
  families: z.record(
    LookId,
    z.strictObject({
      asset: AssetId,
      low: WardrobeLowSchema,
      breath: WardrobeBreathSchema.optional(),
    }),
  ),
});
export type WardrobeClass = z.output<typeof WardrobeClassSchema>;

export const WardrobeSchema = z.strictObject({
  classes: z.record(ClassId, WardrobeClassSchema),
  /** Item → class whose set draws it, whoever wears it: the thing exists in one class only. */
  drawn_by: z.record(ItemId, ClassId).default({}),
});
export type Wardrobe = z.output<typeof WardrobeSchema>;
