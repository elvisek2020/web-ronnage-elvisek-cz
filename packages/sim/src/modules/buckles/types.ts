/** V3 (docs/milestones/V3.md, ADR 0097, docs/modules/buckles.md): names and payloads of the module `buckles`. */
import type { EquipSlot } from '@ronnage/content-schema';

export const BUCKLES_MODULE_ID = 'buckles';

export const BUCKLES_COMMANDS = {
  /** = protocol `buckle_temper` (`actor` = the player's entity). */
  temper: 'buckles.temper',
} as const;

export interface BuckleTemperPayload {
  slot: EquipSlot;
  /** The step whose price the player saw; it must be exactly the next one. */
  step: number;
  /** That price in gold. */
  total: number;
}

/** Reasons of a refused or failed step in the order of the checks (= `BUCKLE_REJECT_REASONS` of the protocol, a server test compares them). */
export const BUCKLES_ERRORS = {
  invalid: 'invalid',
  unavailable: 'unavailable',
  dead: 'dead',
  no_session: 'no_session',
  out_of_range: 'out_of_range',
  busy: 'busy',
  level_too_low: 'level_too_low',
  not_next: 'not_next',
  price_changed: 'price_changed',
  not_enough_gold: 'not_enough_gold',
  not_enough_grains: 'not_enough_grains',
  /** The transaction failed, or nobody knows: the view is read again. */
  failed: 'failed',
} as const;
export type BucklesError = (typeof BUCKLES_ERRORS)[keyof typeof BUCKLES_ERRORS];
