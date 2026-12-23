/**
 * Movement speed composition shared by the sim (`movement.setSpeedFactor`) and the client's
 * steering prediction (M4.15, docs/milestones/M4.15.md §6.3). Both sides must produce the SAME
 * double, so the order of the multiplications is part of the contract: the sim multiplies the
 * factors of its sources in source-id order starting from 1 (`effects`, `gm`, `locomotion`), clamps
 * the product to `SPEED_FACTOR_LIMITS` and multiplies the base speed by it.
 */

/** Allowed range of a single factor and of the composed product (movement `SpeedFactor`). */
export const SPEED_FACTOR_LIMITS = { min: 0.1, max: 6 } as const;

/** The known speed sources; absent = 1. Keys are the sim's source ids in their sort order. */
export interface SpeedFactors {
  /** Buffs, slows (`effects.moveFactor`). */
  effects?: number;
  /** Staff super mode (`super_state.speedFactor`). */
  gm?: number;
  /** Running (`welcome.runFactor` while running and not locked). */
  locomotion?: number;
}

const factorOf = (value: number | undefined): number =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : 1;

/** `((1 × effects) × gm) × locomotion`, clamped. A malformed factor counts as 1. */
export function composeSpeedFactor(factors: SpeedFactors): number {
  const product = factorOf(factors.effects) * factorOf(factors.gm) * factorOf(factors.locomotion);
  return Math.min(SPEED_FACTOR_LIMITS.max, Math.max(SPEED_FACTOR_LIMITS.min, product));
}

/** Speed in m/s: `baseMps × composeSpeedFactor(factors)` (this exact expression on both sides). */
export function composeSpeedMps(baseMps: number, factors: SpeedFactors): number {
  return baseMps * composeSpeedFactor(factors);
}
