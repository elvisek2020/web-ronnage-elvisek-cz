/**
 * V3 (docs/modules/client-buckles.md): what the tab „Přezky“ and the window „Postava“ say about the buckles: the step of a place, what the next one adds and
 * costs, why it cannot be pressed now. Pure; the server decides, with the same rules of `@ronnage/shared`.
 */
import type { BuckleRules, ItemStats } from '@ronnage/content-schema';
import {
  BUCKLE_REJECT_REASONS,
  EQUIP_SLOTS,
  type BuckleRejectReason,
  type BucklesMessage,
  type EquipSlotName,
} from '@ronnage/protocol';
import { buckleBonusOf, buckleStepOf, nextBuckleStep } from '@ronnage/shared';
import { ITEM_STAT_KEYS, statLines, type TooltipStat } from '../inventory/tooltip-model';
import type { MessageParams } from '../i18n/translator';

export type OwnSteps = BucklesMessage['steps'];

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'] as const;
/** „II“; '' for no step. */
export const stepName = (step: number): string => ROMAN[step] ?? String(step);

export interface NextStep {
  readonly step: number;
  readonly gold: number;
  readonly grains: number;
  /** What it adds to the steps before. */
  readonly adds: TooltipStat[];
}

export interface BucklePlace {
  readonly slot: EquipSlotName;
  readonly step: number;
  /** Null = its buckle has every step. */
  readonly next: NextStep | null;
}

export function placeOf(
  rules: BuckleRules,
  classId: string,
  steps: OwnSteps,
  slot: EquipSlotName,
): BucklePlace {
  const price = nextBuckleStep(rules, steps, slot);
  const added = Object.entries(rules.bonus).find(([id]) => id === classId)?.[1][slot];
  return {
    slot,
    step: buckleStepOf(steps, slot),
    next: price && { ...price, adds: statLines({ stats: added?.[price.step - 1] ?? null }) },
  };
}

/** What several steps add together, in the lines of an item. */
function sumOf(bonus: readonly ItemStats[]): TooltipStat[] {
  const stats: Partial<Record<keyof ItemStats, number>> = {};
  for (const one of bonus)
    for (const key of ITEM_STAT_KEYS) stats[key] = (stats[key] ?? 0) + (one[key] ?? 0);
  return statLines({ stats });
}

/** Everything the buckles add now, or only that of one place; no lines = nothing. */
export function buckleSum(
  rules: BuckleRules,
  classId: string,
  steps: OwnSteps,
  slot?: EquipSlotName,
): TooltipStat[] {
  const counted = slot === undefined ? steps : { [slot]: buckleStepOf(steps, slot) };
  return sumOf(buckleBonusOf({ rules, classId, steps: counted }));
}

/** The place that is lit first: the least tempered one, among equals the weapon. */
export function leadingPlace(rules: BuckleRules, steps: OwnSteps): EquipSlotName {
  const open = EQUIP_SLOTS.filter((slot) => nextBuckleStep(rules, steps, slot) !== null);
  const least = Math.min(...open.map((slot) => buckleStepOf(steps, slot)));
  return open.find((slot) => buckleStepOf(steps, slot) === least) ?? 'right_hand';
}

export interface Purse {
  readonly gold: number;
  readonly grains: number;
  readonly level: number;
}

/** Why the next step cannot be asked for, in the words and the order of the server; null = it can. */
export function buckleObstacle(
  rules: Pick<BuckleRules, 'min_level'>,
  next: Pick<NextStep, 'gold' | 'grains'>,
  { gold, grains, level }: Purse,
): { i18nKey: string; params: MessageParams } | null {
  const because = (reason: BuckleRejectReason, params: MessageParams) => ({
    i18nKey: BUCKLE_REJECT_REASONS[reason].i18nKey,
    params,
  });
  if (level < rules.min_level) return because('level_too_low', { level: rules.min_level });
  if (gold < next.gold) return because('not_enough_gold', { missing: next.gold - gold });
  if (grains < next.grains) return because('not_enough_grains', { missing: next.grains - grains });
  return null;
}
