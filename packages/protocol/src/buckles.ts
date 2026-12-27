/**
 * V3 (docs/milestones/V3.md, ADR 0097): the seven buckles that Radim tempers. Additive in v11. Asleep (`balance.buckles.enabled` false) the server sends
 * none of it and refuses `buckle_temper` as `unavailable`. Prices and what a step adds are content, the wire carries only steps.
 */
import { z } from 'zod';
import { EQUIP_SLOTS, EquipSlotNameSchema, type EquipSlotName } from './inventory';

/** = `BUCKLE_MAX_STEPS` of @ronnage/content-schema (a content-build test compares them) and the check of `character_buckle`. */
export const BUCKLE_WIRE_LIMITS = { maxSteps: 9 } as const;
const Step = z.number().int().min(1).max(BUCKLE_WIRE_LIMITS.maxSteps);

/**
 * C->S `buckle_temper {slot, step, total}`: one step more for the buckle of a place, in a conversation with a smith who does it. `step` = the one the
 * player saw the price of and must be exactly the next one, `total` = that price in gold (the grains are the same content). Answered by
 * `inventory_delta` (reason `temper`) and then `buckles`, or by `buckle_rejected`.
 */
export const BuckleTemperSchema = z.strictObject({
  slot: EquipSlotNameSchema,
  step: Step,
  total: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
export type BuckleTemperMessage = z.output<typeof BuckleTemperSchema>;

/** One-spread maps for client-messages.ts. */
export const BUCKLE_CLIENT_MESSAGE_SCHEMAS = { buckle_temper: BuckleTemperSchema } as const;
/** It also draws from `INVENTORY_MUTATION_RATE_LIMIT` (inventory.ts). */
export const BUCKLE_CLIENT_MESSAGE_RATE_LIMITS = {
  buckle_temper: 1,
} as const satisfies Record<keyof typeof BUCKLE_CLIENT_MESSAGE_SCHEMAS, number>;

/**
 * S->C `buckles {steps}` (owner only): after every `self` and on every change, always all of them; a place that is missing has no step. Never sent
 * while buckles are asleep.
 */
export const BucklesSchema = z.strictObject({ steps: z.partialRecord(EquipSlotNameSchema, Step) });
export type BucklesMessage = z.output<typeof BucklesSchema>;

/** Client-side check (null = ignore the message). */
export function parseBuckles(value: unknown): BucklesMessage | null {
  const parsed = BucklesSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Why a `buckle_temper` was refused or failed, in the order of the checks. */
export const BUCKLE_REJECT_REASONS = {
  /** Malformed, no controllable character, or a bot. */
  invalid: { i18nKey: 'error.invalid_message' },
  /** Buckles are asleep, or the class has none. */
  unavailable: { i18nKey: 'error.buckles.unavailable' },
  dead: { i18nKey: 'error.you_are_dead' },
  /** No conversation with somebody who tempers buckles. */
  no_session: { i18nKey: 'error.buckles.no_session' },
  out_of_range: { i18nKey: 'error.buckles.no_session' },
  /** Another change of the player is still being saved. */
  busy: { i18nKey: 'error.inventory.busy' },
  /** `params.level`. */
  level_too_low: { i18nKey: 'error.buckles.level_too_low' },
  /** The buckle has this step already, or an earlier one is missing. */
  not_next: { i18nKey: 'error.buckles.not_next' },
  price_changed: { i18nKey: 'error.buckles.price_changed' },
  /** `params.missing` = gold still needed. */
  not_enough_gold: { i18nKey: 'error.buckles.not_enough_gold' },
  /** `params.missing` = grains still needed in the bag. */
  not_enough_grains: { i18nKey: 'error.buckles.not_enough_grains' },
  /** The database refused or did not answer; `inventory` and `buckles` say what it has. */
  failed: { i18nKey: 'error.buckles.failed' },
} as const satisfies Record<string, { i18nKey: string }>;
export type BuckleRejectReason = keyof typeof BUCKLE_REJECT_REASONS;

/** S->C `buckle_rejected` (owner only): exactly one per refused or failed `buckle_temper`. */
export interface BuckleRejectedMessage {
  /** The place that was asked for; null when the message named none. */
  slot: EquipSlotName | null;
  reason: BuckleRejectReason;
  i18nKey: string;
  params?: { level?: number; missing?: number };
}

/** Extended by `ServerMessages` (server-messages.ts). */
export interface BuckleServerMessages {
  buckles: BucklesMessage;
  buckle_rejected: BuckleRejectedMessage;
}

// --- `PlayerState.buckles`: what everybody sees ------------------------------------------------------

/** One digit per place in the order of `EQUIP_SLOTS` (`3000100`), '' = no buckle at all. */
export function encodeBuckles(steps: BucklesMessage['steps']): string {
  const digits = EQUIP_SLOTS.map((slot) => {
    const step = steps[slot] ?? 0;
    return Number.isInteger(step) && step > 0 && step <= BUCKLE_WIRE_LIMITS.maxSteps ? step : 0;
  });
  return digits.every((digit) => digit === 0) ? '' : digits.join('');
}

/** Inverse of `encodeBuckles`. Never throws: whatever does not fit is no buckle. */
export function decodeBuckles(text: string): BucklesMessage['steps'] {
  const steps: Partial<Record<EquipSlotName, number>> = {};
  if (typeof text !== 'string' || text.length !== EQUIP_SLOTS.length || !/^[0-9]+$/.test(text))
    return steps;
  EQUIP_SLOTS.forEach((slot, i) => {
    const step = Number(text[i]);
    if (step > 0) steps[slot] = step;
  });
  return steps;
}
