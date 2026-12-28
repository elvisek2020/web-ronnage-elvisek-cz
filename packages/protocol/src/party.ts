/**
 * D1 (docs/milestones/D1.md, ADR 0099): „Družina“, a bond of up to three without a leader. Additive in v11. Everything goes to the owner or to members,
 * nothing to anybody else. No message carries free text: names are names of characters, a call is an id. While `balance.party.enabled` is false the server
 * sends none of it and answers every request with `party_rejected unavailable`.
 */
import { z } from 'zod';
import { CharacterNameRefSchema } from './chat';

/** Bounds of the wire, wider than the content (`PARTY_LIMITS` of @ronnage/content-schema, a content-build test keeps them in step). */
export const PARTY_WIRE_LIMITS = {
  /** Most characters of one bond, the own one included; the game has three. */
  maxMembers: 5,
  /** Most rows of `party_list`. */
  maxPeople: 100,
} as const;

/** At most this often a member hears `party_state`; places, health and mana alone at most once in `PARTY_PLACES_INTERVAL_MS`. */
export const PARTY_STATE_INTERVAL_MS = 250;
export const PARTY_PLACES_INTERVAL_MS = 1000;

/** Number of a member, the same for everybody in the bond, never used again. No entity (it changes with every join) and no id of a character. */
const MemberNo = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const InviteNo = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** What one tap says (`ui.party.call.<id>`): „Sem!“ · „Počkej!“ · „Pozor!“ · „Jdeme!“ · „Dík!“ · „Mám hlad.“ */
export const PARTY_CALLS = ['here', 'wait', 'watch_out', 'go', 'thanks', 'hungry'] as const;
export const PartyCallIdSchema = z.enum(PARTY_CALLS);
export type PartyCallId = z.output<typeof PartyCallIdSchema>;

const None = z.strictObject({});

/** One-spread maps for client-messages.ts. */
export const PARTY_CLIENT_MESSAGE_SCHEMAS = {
  /** By name, from the list or from the menu of a player: the client never lets anybody type one. */
  party_invite: z.strictObject({ name: CharacterNameRefSchema }),
  /** `id` of `party_invited`. */
  party_answer: z.strictObject({ id: InviteNo, yes: z.boolean() }),
  party_leave: None,
  /** Only somebody the own character invited (`PartyMember.mine`). */
  party_remove: z.strictObject({ member: MemberNo }),
  /** „Srovnat krok“ with a weaker member; null = the own strength again. */
  party_step: z.strictObject({ member: MemberNo.nullable() }),
  /** „Sejít se“: a channel, then the known stone nearest to that member. */
  party_meet: z.strictObject({ member: MemberNo }),
  party_call: z.strictObject({ call: PartyCallIdSchema }),
  /** Who is in the game; answered by `party_list`. */
  party_people: None,
  /** After a restart of the server: with whom this character was together. Never refused by name, silence means nobody else asked yet. */
  party_again: z.strictObject({
    names: z
      .array(CharacterNameRefSchema)
      .min(1)
      .max(PARTY_WIRE_LIMITS.maxMembers - 1),
  }),
} as const;
export const PARTY_CLIENT_MESSAGE_RATE_LIMITS = {
  party_invite: 1,
  party_answer: 2,
  party_leave: 1,
  party_remove: 1,
  party_step: 1,
  party_meet: 1,
  party_call: 1,
  party_people: 1,
  party_again: 1,
} as const satisfies Record<keyof typeof PARTY_CLIENT_MESSAGE_SCHEMAS, number>;

export type PartyRequest = keyof typeof PARTY_CLIENT_MESSAGE_SCHEMAS extends `party_${infer Name}`
  ? Name
  : never;
export const PARTY_REQUESTS = [
  'invite',
  'answer',
  'leave',
  'remove',
  'step',
  'meet',
  'call',
  'people',
  'again',
] as const satisfies readonly PartyRequest[];

/**
 * One sign at a time, the first that holds: `away` = left the game, his place is kept for `leftMs`; `lost` = the connection is gone, `leftMs` until the
 * character goes; `fell`; `travels` = a channel at a stone, at a portal or to a member; `fights`; `sits`.
 */
export const PARTY_SIGNS = ['away', 'lost', 'fell', 'travels', 'fights', 'sits'] as const;
export type PartySign = (typeof PARTY_SIGNS)[number];

const Level = z.number().int().positive().max(1000);
const Percent = z.number().int().min(0).max(100);
const Metres = z.number().int().nonnegative().max(4096);
const Left = z.number().int().nonnegative();

export const PartyMemberSchema = z.strictObject({
  member: MemberNo,
  /** Place in the bond from 0: the colour of the frame, of the dot and of the plate. Stays while others come and go. */
  seat: z
    .number()
    .int()
    .min(0)
    .max(PARTY_WIRE_LIMITS.maxMembers - 1),
  name: z.string().min(1).max(64),
  classId: z.string().min(1).max(64),
  /** The real one. */
  level: Level,
  /** The level of the body while he is in step with somebody („20 → 4“). */
  body: Level.optional(),
  sign: z.enum(PARTY_SIGNS).optional(),
  /** Only with `away` and `lost`. */
  leftMs: Left.optional(),
  /** The own character invited him and may take him out again. */
  mine: z.literal(true).optional(),
  /** All four are missing while he is `away`. In sight the state of the zone is newer. */
  entity: z.number().int().positive().optional(),
  hpPct: Percent.optional(),
  mpPct: Percent.optional(),
  /** Whole metres. */
  at: z.strictObject({ x: Metres, z: Metres }).optional(),
});
export type PartyMember = z.output<typeof PartyMemberSchema>;

/**
 * S->C `party_state` (members only, each his own): the whole bond, after every `self` while there is one and on change (`PARTY_STATE_INTERVAL_MS`).
 * `own: null` = no bond any more, sent once.
 */
export const PartyStateSchema = z.strictObject({
  own: z
    .strictObject({
      member: MemberNo,
      seat: PartyMemberSchema.shape.seat,
      /** The own body while in step, and with whom. */
      step: z.strictObject({ member: MemberNo, body: Level }).optional(),
      /** Until „Sejít se“ works again; absent = now. */
      meetMs: Left.optional(),
    })
    .nullable(),
  /** The others, by `seat`. */
  members: z.array(PartyMemberSchema).max(PARTY_WIRE_LIMITS.maxMembers - 1),
});
export type PartyStateMessage = z.output<typeof PartyStateSchema>;

/** S->C `party_invited` (the invited one): the card, also after every `self` while it waits; null = it is gone, whatever the reason. At most one waits. */
export const PartyInvitedSchema = z.strictObject({
  invite: z
    .strictObject({
      id: InviteNo,
      name: PartyMemberSchema.shape.name,
      classId: PartyMemberSchema.shape.classId,
      level: Level,
      leftMs: Left,
    })
    .nullable(),
});
export type PartyInvitedMessage = z.output<typeof PartyInvitedSchema>;

/**
 * S->C `party_list`, the answer to `party_people`: players in the game by name. Never a place, never a bot, nobody who blocked the asking account or is
 * blocked by it.
 */
export const PartyListSchema = z.strictObject({
  people: z
    .array(
      z.strictObject({
        name: PartyMemberSchema.shape.name,
        classId: PartyMemberSchema.shape.classId,
        level: Level,
        /** Goes with somebody already. */
        taken: z.literal(true).optional(),
      }),
    )
    .max(PARTY_WIRE_LIMITS.maxPeople),
});
export type PartyListMessage = z.output<typeof PartyListSchema>;

/** S->C `party_called` (every member, the caller too). `at` only with `here`: the mark on their maps for `balance.party.calls.mark_s`. */
export const PartyCalledSchema = z.strictObject({
  member: MemberNo,
  call: PartyCallIdSchema,
  at: z.strictObject({ x: Metres, z: Metres }).optional(),
});
export type PartyCalledMessage = z.output<typeof PartyCalledSchema>;

/** S->C `party_loot` (the other members): somebody picked up a drop of the group. Never money. A quiet line of the Deník. */
export const PartyLootSchema = z.strictObject({
  member: MemberNo,
  itemId: z.string().min(1).max(64),
  qty: z.number().int().positive(),
});
export type PartyLootMessage = z.output<typeof PartyLootSchema>;

/** Why a request was refused. Which reason goes with which request and in which order: docs/milestones/D1.md §4.3. */
export const PARTY_REJECT_REASONS = {
  /** Malformed, no controllable character, or a bot asks. */
  invalid: { i18nKey: 'error.invalid_message' },
  /** `balance.party` is missing or asleep, or the content leaves this part out (`meet`, `calls`). */
  unavailable: { i18nKey: 'error.party.unavailable' },
  /** The account may not write: it may be invited, but neither invite nor call. */
  muted: { i18nKey: 'error.party.muted' },
  /** `params.seconds`: too many invitations, or two „Teď ne“ in a row. */
  too_many: { i18nKey: 'error.party.too_many' },
  /** Nobody of that name is in the game. Somebody who blocked the account is no `not_found`: he simply never answers. */
  not_found: { i18nKey: 'error.party.not_found' },
  self: { i18nKey: 'error.party.self' },
  bot: { i18nKey: 'error.party.bot' },
  /** Is in the own bond already. */
  together: { i18nKey: 'error.party.together' },
  /** Has a bond of his own. */
  taken: { i18nKey: 'error.party.taken' },
  full: { i18nKey: 'error.party.full' },
  /** Another invitation waits for his answer. */
  asked: { i18nKey: 'error.party.asked' },
  /** The invitation is not there any more. */
  expired: { i18nKey: 'error.party.expired' },
  /** The own character has no bond, or that member is not in it any more. */
  no_member: { i18nKey: 'error.party.no_member' },
  /** Somebody else invited him. */
  not_yours: { i18nKey: 'error.party.not_yours' },
  dead: { i18nKey: 'error.you_are_dead' },
  in_combat: { i18nKey: 'error.party.in_combat' },
  /** The member is not in the world now. */
  away: { i18nKey: 'error.party.away' },
  /** Farther than `balance.party.step.range_m`. */
  too_far: { i18nKey: 'error.party.too_far' },
  /** His level is not below the own one. */
  not_weaker: { i18nKey: 'error.party.not_weaker' },
  /** A fight of the own character alone runs. */
  private_fight: { i18nKey: 'error.party.private_fight' },
  /** Staff test mode. */
  super_mode: { i18nKey: 'error.party.super_mode' },
  sitting: { i18nKey: 'error.sit_stand_first' },
  /** Travels already. */
  busy: { i18nKey: 'error.party.busy' },
  /** `params.seconds`. */
  cooldown: { i18nKey: 'error.party.cooldown' },
  /** He stands beside him (`balance.party.meet.near_m`): a trip would only cost its rest. */
  near: { i18nKey: 'error.party.near' },
  /** No known stone lies nearer to him than the own character stands. */
  no_closer: { i18nKey: 'error.party.no_closer' },
} as const satisfies Record<string, { i18nKey: string }>;
export type PartyRejectReason = keyof typeof PARTY_REJECT_REASONS;

/** S->C `party_rejected` (owner only): exactly one per refused request. */
export interface PartyRejectedMessage {
  request: PartyRequest;
  reason: PartyRejectReason;
  i18nKey: string;
  params?: { seconds?: number };
}

/** Client-side checks (null = ignore the message). */
const checked =
  <T>(schema: z.ZodType<T>) =>
  (value: unknown): T | null =>
    schema.safeParse(value).data ?? null;
export const parsePartyState = checked(PartyStateSchema);
export const parsePartyInvited = checked(PartyInvitedSchema);
export const parsePartyList = checked(PartyListSchema);
export const parsePartyCalled = checked(PartyCalledSchema);
export const parsePartyLoot = checked(PartyLootSchema);

/** Extended by `ServerMessages` (server-messages.ts). */
export interface PartyServerMessages {
  party_state: PartyStateMessage;
  party_invited: PartyInvitedMessage;
  party_list: PartyListMessage;
  party_called: PartyCalledMessage;
  party_loot: PartyLootMessage;
  party_rejected: PartyRejectedMessage;
}
