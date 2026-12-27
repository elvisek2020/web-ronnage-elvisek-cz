/**
 * V3 (docs/milestones/V3.md, ADR 0097): the seven buckles. A step belongs to a character and a place of the paper doll, never to the piece that is worn
 * there. Pure and one for all: the simulation plans and applies with it, both repositories of the server decide with it, the window shows it.
 */
import type { BuckleRules, EquipSlot, ItemStats } from '@ronnage/content-schema';
import { EQUIP_SLOTS } from '@ronnage/content-schema';

/** Place → how many steps its buckle has (1 upwards); a place that is missing has none. */
export type BuckleSteps = Readonly<Partial<Record<EquipSlot, number>>>;

/** Whose buckles, for `gearBonusOf`. */
export interface OwnBuckles {
  /** `balance.buckles`; without it or asleep no step counts, whatever is stored. */
  rules: BuckleRules | undefined;
  classId: string;
  steps: BuckleSteps | undefined;
}

/** The rules while they are on, undefined for a content without buckles or with sleeping ones. */
export const activeBuckles = (balance: {
  buckles?: BuckleRules | undefined;
}): BuckleRules | undefined => (balance.buckles?.enabled ? balance.buckles : undefined);

export const buckleStepOf = (steps: BuckleSteps | undefined, slot: EquipSlot): number =>
  steps?.[slot] ?? 0;

/** What the next step of a place costs, null when its buckle has all of them. */
export function nextBuckleStep(
  { steps: prices }: Pick<BuckleRules, 'steps'>,
  steps: BuckleSteps | undefined,
  slot: EquipSlot,
): { step: number; gold: number; grains: number } | null {
  const step = buckleStepOf(steps, slot) + 1;
  const price = prices[step - 1];
  return price ? { step, gold: price.gold, grains: price.grains } : null;
}

/** The steps after one more: only exactly the next one of its place, otherwise null. So the same change can never go through twice. */
export function temperedBuckles(
  steps: BuckleSteps | undefined,
  { slot, step }: { slot: EquipSlot; step: number },
): BuckleSteps | null {
  return step === buckleStepOf(steps, slot) + 1 ? { ...steps, [slot]: step } : null;
}

/** What the buckles add, one entry for every step that counts. Steps the content does not know (any more) add nothing. */
export function buckleBonusOf({ rules, classId, steps }: OwnBuckles): ItemStats[] {
  if (!rules?.enabled || !steps) return [];
  const places = Object.entries(rules.bonus).find(([id]) => id === classId)?.[1];
  if (!places) return [];
  return EQUIP_SLOTS.flatMap((slot) => places[slot].slice(0, buckleStepOf(steps, slot)));
}

/** Whether two sets of steps are the same. */
export const sameBuckles = (a: BuckleSteps | undefined, b: BuckleSteps | undefined): boolean =>
  EQUIP_SLOTS.every((slot) => buckleStepOf(a, slot) === buckleStepOf(b, slot));
