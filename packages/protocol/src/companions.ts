/**
 * D2 (docs/milestones/D2.md, ADR 0100): somebody of the story who goes with whoever is alone. Additive in v11. Everything goes to his friend only: nobody else sees him
 * or hears of him. What he says is no message: the client chooses the words. While `balance.companions.enabled` is false the server sends none of it and answers
 * `companion` with `companion_rejected unavailable`.
 */
import { z } from 'zod';

/** Bounds of the wire (`COMPANION_LIMITS` of @ronnage/content-schema, a content-build test keeps them in step). */
export const COMPANION_WIRE_LIMITS = { maxIdLength: 48 } as const;

/** `whistle` = come along (from home, or to me if he waits somewhere); `wait` = stay where you are; `come` = go on with me; `home` = go home. */
export const COMPANION_ORDERS = ['whistle', 'wait', 'come', 'home'] as const;
export type CompanionOrder = (typeof COMPANION_ORDERS)[number];

/** One-spread maps for client-messages.ts. No text and no id: there is one companion, and he is one's own. */
export const COMPANION_CLIENT_MESSAGE_SCHEMAS = {
  companion: z.strictObject({ do: z.enum(COMPANION_ORDERS) }),
} as const;
export const COMPANION_CLIENT_MESSAGE_RATE_LIMITS = {
  companion: 1,
} as const satisfies Record<keyof typeof COMPANION_CLIENT_MESSAGE_SCHEMAS, number>;

/**
 * What he does now. `home` = he sits at home and can be whistled for; `comes` = on the way, not to be seen yet (`leftMs`); `with` = he goes along; `waits` = he was told to;
 * `stays_out` = he does not enter this ground (`refusal`) and comes back by himself. Only with the last three he has a place (`companion_body`).
 */
export const COMPANION_MOODS = ['home', 'comes', 'with', 'waits', 'stays_out'] as const;
export type CompanionMood = (typeof COMPANION_MOODS)[number];

/** Why he is somewhere else than a moment ago, for the words of the client. Missing after `self` and when nothing of it happened. */
export const COMPANION_REASONS = [
  /** An own order was done. */
  'order',
  /** After a stone, a portal, a boat or a ride, or when he got lost on the way: he comes on foot. */
  'on_foot',
  /** The ground he refuses begins or is over. */
  'refuses',
  'back',
  /** A second person goes along: he went to sit at home. */
  'company',
] as const;
export type CompanionReason = (typeof COMPANION_REASONS)[number];

const Id = z.string().min(1).max(COMPANION_WIRE_LIMITS.maxIdLength);
const Left = z.number().int().nonnegative();
const Metres = z.number().nonnegative().max(4096);

/**
 * S->C `companion_state` (his friend only): after every `self` and on every change, always whole. `own: null` = nobody goes with this character (the quest is not finished);
 * sent only after `self`.
 */
export const CompanionStateSchema = z.strictObject({
  own: z
    .strictObject({
      /** `companion.<name>` of the content. */
      id: Id,
      mood: z.enum(COMPANION_MOODS),
      reason: z.enum(COMPANION_REASONS).optional(),
      /** With `comes`: until he is there. */
      leftMs: Left.optional(),
      /** With `stays_out`: which ground (`companion.refuses[].id`). */
      refusal: z.string().min(1).max(32).optional(),
      /** K1, only with `with`: his friend is in a fight nobody helps in (one's own, an invasion, a chain), so he only watches. */
      watches: z.literal(true).optional(),
      /** Until he has a pebble again; absent = now. */
      pebbleMs: Left.optional(),
    })
    .nullable(),
});
export type CompanionStateMessage = z.output<typeof CompanionStateSchema>;

/**
 * S->C `companion_body` (his friend only): where he is, once per step while it changes and after every `self`, always behind the `companion_state` that lets him have a place.
 * Null = he is not to be seen. He is no entity of the state: nobody can select, strike or count him.
 */
export const CompanionBodySchema = z.strictObject({
  body: z
    .strictObject({
      x: Metres,
      z: Metres,
      /** Radians, 0 = +Z, a quarter turn = +X. */
      heading: z.number(),
      moving: z.boolean(),
    })
    .nullable(),
});
export type CompanionBodyMessage = z.output<typeof CompanionBodySchema>;

/** S->C `companion_pebble` (his friend only): it flies from him to this creature, which stands still from this step on. */
export const CompanionPebbleSchema = z.strictObject({ target: z.number().int().positive() });
export type CompanionPebbleMessage = z.output<typeof CompanionPebbleSchema>;

/** K1 (ADR 0104): what he gives to eat. */
export const COMPANION_FOODS = ['bun', 'loaf'] as const;
export type CompanionFoodKind = (typeof COMPANION_FOODS)[number];
/** S->C `companion_food` (his friend only): it flies from him to his friend, who has `amount` more health since this step. Nobody else hears of it, `combat_events` neither. */
export const CompanionFoodSchema = z.strictObject({
  kind: z.enum(COMPANION_FOODS),
  amount: z.number().int().positive(),
});
export type CompanionFoodMessage = z.output<typeof CompanionFoodSchema>;

/** S->C `companion_brought` (his friend only): a drop the friend could not reach is in the friend's bag, he fetched it. Always behind the `inventory_delta` with it. */
export const CompanionBroughtSchema = z.strictObject({});
export type CompanionBroughtMessage = z.output<typeof CompanionBroughtSchema>;

/** Why an order was refused, in the order of the checks. */
export const COMPANION_REJECT_REASONS = {
  /** Malformed, no controllable character, or a bot. */
  invalid: { i18nKey: 'error.invalid_message' },
  /** Companions are asleep. */
  unavailable: { i18nKey: 'error.companion.unavailable' },
  /** The quest is not finished. */
  unknown: { i18nKey: 'error.companion.unknown' },
  dead: { i18nKey: 'error.you_are_dead' },
  /** Only `whistle` from home. */
  in_combat: { i18nKey: 'error.companion.in_combat' },
  /** A second person goes along. */
  company: { i18nKey: 'error.companion.company' },
  /** `max_in_zone` are on the way. */
  full: { i18nKey: 'error.companion.full' },
  /** `wait`, `come` or `home`, but he sits at home. */
  not_here: { i18nKey: 'error.companion.not_here' },
} as const satisfies Record<string, { i18nKey: string }>;
export type CompanionRejectReason = keyof typeof COMPANION_REJECT_REASONS;

/** S->C `companion_rejected` (who asked): exactly one per refused order. An order that changes nothing is no refusal: the state is said again. */
export interface CompanionRejectedMessage {
  do: CompanionOrder;
  reason: CompanionRejectReason;
  i18nKey: string;
}

/** Client-side checks (null = ignore the message). */
const checked =
  <T>(schema: z.ZodType<T>) =>
  (value: unknown): T | null =>
    schema.safeParse(value).data ?? null;
export const parseCompanionState = checked(CompanionStateSchema);
export const parseCompanionBody = checked(CompanionBodySchema);
export const parseCompanionPebble = checked(CompanionPebbleSchema);
export const parseCompanionFood = checked(CompanionFoodSchema);
export const parseCompanionBrought = checked(CompanionBroughtSchema);

/** Extended by `ServerMessages` (server-messages.ts). */
export interface CompanionServerMessages {
  companion_state: CompanionStateMessage;
  companion_body: CompanionBodyMessage;
  companion_pebble: CompanionPebbleMessage;
  companion_food: CompanionFoodMessage;
  companion_brought: CompanionBroughtMessage;
  companion_rejected: CompanionRejectedMessage;
}
