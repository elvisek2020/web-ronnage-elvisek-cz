/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): `content/sets.yaml` → the OPTIONAL bundle part `sets`: pieces of clothes that give
 * something more when several of them are worn. How much, says `setBonusOf` of @ronnage/shared, one function for the
 * simulation, the window „Postava“, the shop and the tests.
 */
import { z } from 'zod';
import { ClassId, contentId, I18nKey, ItemId, PositiveInt } from './common';
import { ItemStatsSchema } from './schemas';

export const GearSetId = contentId('set');
export type GearSetId = z.output<typeof GearSetId>;

/** What so many worn pieces add: the same for everybody (`stats`) or for each class its own (`by_class`). */
export const GearSetBonusSchema = z
  .strictObject({
    worn: PositiveInt.min(2),
    stats: ItemStatsSchema.optional(),
    by_class: z.record(ClassId, ItemStatsSchema).optional(),
  })
  .refine(({ stats, by_class }) => (stats === undefined) !== (by_class === undefined), {
    error: 'needs either stats or by_class',
  });
export type GearSetBonus = z.output<typeof GearSetBonusSchema>;

export const GearSetSchema = z
  .strictObject({
    id: GearSetId,
    /** `set.<name>.name`. */
    name_key: I18nKey,
    /** The pieces of each class, at most one per slot. A piece both classes wear stands in both lists. */
    pieces: z.record(ClassId, z.array(ItemId).min(2)),
    /** From the smallest number of pieces up. They add up: whoever wears five has all lines. */
    bonus: z.array(GearSetBonusSchema).min(1).max(5),
  })
  .superRefine(({ bonus, pieces }, ctx) => {
    const issue = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    for (const [classId, items] of Object.entries(pieces)) {
      items.forEach((item, i) => {
        if (items.indexOf(item) !== i) issue(['pieces', classId, i], `duplicate piece "${item}"`);
      });
    }
    bonus.forEach(({ worn, by_class }, i) => {
      if (worn <= (bonus[i - 1]?.worn ?? 0))
        issue(['bonus', i, 'worn'], 'must be more pieces than in the line before');
      for (const [classId, items] of Object.entries(pieces)) {
        if (worn > items.length)
          issue(['bonus', i, 'worn'], `${classId} has only ${items.length} pieces`);
        if (!by_class) continue;
        if (!Object.hasOwn(by_class, classId))
          issue(['bonus', i, 'by_class'], `says nothing for ${classId}`);
        // With pieces of everybody alone nobody could say whose line counts.
        const shared = items.filter((item) =>
          Object.entries(pieces).some(([other, own]) => other !== classId && own.includes(item)),
        );
        if (worn <= shared.length)
          issue(['bonus', i, 'worn'], `${shared.length} pieces belong to more than one class`);
      }
      for (const classId of Object.keys(by_class ?? {})) {
        if (!Object.hasOwn(pieces, classId))
          issue(['bonus', i, 'by_class', classId], 'has no pieces in this set');
      }
    });
  });
export type GearSet = z.output<typeof GearSetSchema>;

/** `content/sets.yaml`. */
export const GearSetsSchema = z.array(GearSetSchema).superRefine((sets, ctx) => {
  const owners = new Map<string, string>();
  sets.forEach(({ id, pieces }, i) => {
    if (sets.findIndex((other) => other.id === id) !== i)
      ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `duplicate set "${id}"` });
    for (const item of new Set(Object.values(pieces).flat())) {
      const owner = owners.get(item);
      if (owner !== undefined)
        ctx.addIssue({
          code: 'custom',
          path: [i, 'pieces'],
          message: `"${item}" belongs to "${owner}" already`,
        });
      owners.set(item, id);
    }
  });
});
