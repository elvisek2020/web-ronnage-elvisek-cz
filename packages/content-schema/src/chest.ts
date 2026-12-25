/** `balance.chest` (M6.5, ADR 0083): the chest of a character and the shared chest of its account. */
import { z } from 'zod';
import { Positive, PositiveInt } from './common';

export const CHEST_CONTENT_LIMITS = {
  /** = `CHEST_LIMITS.maxSlots` of @ronnage/protocol (content-build test). */
  maxSlots: 100,
  /** = `CHEST_LIMITS.maxLines` of @ronnage/protocol: things of one move (content-build test). */
  maxLines: 40,
} as const;

const Slots = PositiveInt.max(CHEST_CONTENT_LIMITS.maxSlots);

export const ChestRulesSchema = z.strictObject({
  /** False: keepers have no row for it and nobody has a chest. */
  enabled: z.boolean(),
  own_slots: Slots,
  shared_slots: Slots,
  /**
   * Level from which a character may PUT into the shared chest; taking is free for everybody. Otherwise the starter kits
   * of deleted characters would be worth more than hunting.
   */
  shared_put_min_level: PositiveInt,
  /** Budget of ledger rows per account: this many at once … */
  ledger_burst: PositiveInt,
  /** … and this many more per second. */
  ledger_per_s: Positive,
});
export type ChestRules = z.output<typeof ChestRulesSchema>;
