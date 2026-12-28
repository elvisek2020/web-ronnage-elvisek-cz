import { z } from 'zod';
import type { Command, CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import { findPlayerEntity, isBot, Player } from '../presence';
import { endInvite, join, mayJoin, part, waitingInvite } from './bonds';
import { bondOf, inviteTo, partyStateOf, rulesOf } from './state';
import { refuseParty } from './step';
import {
  PARTY_COMMANDS,
  type PartyAgainPayload,
  type PartyAnswerPayload,
  type PartyError,
  type PartyInvitePayload,
  type PartyInviteView,
  type PartyRemovePayload,
  type PartyRequestName,
} from './types';

const OK: CommandResult = { ok: true };
const CharacterId = z.string().min(1);
const Counter = z.number().int().min(1);
const InviteSchema = z.strictObject({ characterId: CharacterId });
const AnswerSchema = z.strictObject({ id: Counter, yes: z.boolean() });
const LeaveSchema = z.strictObject({});
const RemoveSchema = z.strictObject({ member: Counter });
const AgainSchema = z.strictObject({ characterIds: z.tuple([CharacterId, CharacterId]) });

/** The checks every request of a client begins with. Without a character there is nobody to answer. */
function asked<T>(
  ctx: SimContext,
  { actor, payload }: Command<unknown>,
  request: PartyRequestName,
  schema: z.ZodType<T>,
  answer: (own: {
    actor: EntityId;
    characterId: string;
    payload: T;
    refuse: (reason: PartyError) => CommandResult;
  }) => CommandResult,
): CommandResult {
  const { world } = ctx;
  const own = actor !== null && world.exists(actor) ? world.get(actor, Player) : undefined;
  if (actor === null || !own) return { ok: false, reason: 'invalid' };
  const refuse = (reason: PartyError) => refuseParty(ctx, actor, request, reason);
  const parsed = schema.safeParse(payload);
  if (!parsed.success || own.bot) return refuse('invalid');
  if (!rulesOf(ctx)) return refuse('unavailable');
  return answer({ actor, characterId: own.characterId, payload: parsed.data, refuse });
}

/** Has the bond of this character a free place (he may have none yet)? */
function hasRoom(ctx: SimContext, characterId: string): boolean {
  const members = bondOf(ctx.world, characterId)?.members.length ?? 1;
  return members < (rulesOf(ctx)?.max ?? 0);
}

/** A yes to this card, null = he is in. */
function accept(ctx: SimContext, own: EntityId, invite: PartyInviteView): PartyError | null {
  const { world } = ctx;
  const host = findPlayerEntity(world, invite.fromCharacterId);
  const refusal =
    host === undefined
      ? 'expired'
      : bondOf(world, invite.toCharacterId)
        ? 'taken'
        : !hasRoom(ctx, invite.fromCharacterId)
          ? 'full'
          : mayJoin(world, invite.fromCharacterId, invite.toCharacterId)
            ? null
            : 'expired';
  endInvite(ctx, invite, refusal === null ? 'accepted' : 'gone');
  if (refusal === null && host !== undefined) join(ctx, host, own);
  return refusal;
}

export const inviteCommand: CommandHandler<PartyInvitePayload> = {
  type: PARTY_COMMANDS.invite,
  handle: (command, ctx) =>
    asked(ctx, command, 'invite', InviteSchema, ({ actor, characterId, payload, refuse }) => {
      const { world, bus, clock } = ctx;
      const toCharacterId = payload.characterId;
      const target = findPlayerEntity(world, toCharacterId);
      // The server has just looked for him by name.
      if (target === undefined) return refuse('away');
      if (isBot(world, target)) return refuse('bot');
      if (toCharacterId === characterId) return refuse('self');
      const bond = bondOf(world, characterId);
      if (bond?.members.some((one) => one.characterId === toCharacterId)) return refuse('together');
      if (!hasRoom(ctx, characterId)) return refuse('full');
      // Two who ask each other have both said yes.
      const his = inviteTo(world, characterId);
      if (his?.fromCharacterId === toCharacterId) {
        const refusal = accept(ctx, actor, his);
        return refusal === null ? OK : refuse(refusal);
      }
      if (bondOf(world, toCharacterId)) return refuse('taken');
      if (inviteTo(world, toCharacterId)) return refuse('asked');
      const state = partyStateOf(world);
      const invite: PartyInviteView = {
        id: ++state.lastInvite,
        fromCharacterId: characterId,
        toCharacterId,
        expiresAtMs: clock.nowMs + (rulesOf(ctx)?.invite.answer_s ?? 0) * 1000,
      };
      state.invites.set(toCharacterId, invite);
      bus.emit('party.invited', { ...invite });
      return OK;
    }),
};

export const answerCommand: CommandHandler<PartyAnswerPayload> = {
  type: PARTY_COMMANDS.answer,
  handle: (command, ctx) =>
    asked(ctx, command, 'answer', AnswerSchema, ({ actor, characterId, payload, refuse }) => {
      const invite = waitingInvite(ctx, characterId, payload.id);
      if (!invite) return refuse('expired');
      if (!payload.yes) {
        endInvite(ctx, invite, 'declined');
        return OK;
      }
      const refusal = accept(ctx, actor, invite);
      return refusal === null ? OK : refuse(refusal);
    }),
};

export const leaveCommand: CommandHandler<Record<string, never>> = {
  type: PARTY_COMMANDS.leave,
  handle: (command, ctx) =>
    asked(ctx, command, 'leave', LeaveSchema, ({ characterId, refuse }) => {
      if (!bondOf(ctx.world, characterId)) return refuse('no_member');
      part(ctx, characterId, 'left');
      return OK;
    }),
};

export const removeCommand: CommandHandler<PartyRemovePayload> = {
  type: PARTY_COMMANDS.remove,
  handle: (command, ctx) =>
    asked(ctx, command, 'remove', RemoveSchema, ({ characterId, payload, refuse }) => {
      const members = bondOf(ctx.world, characterId)?.members ?? [];
      const member = members.find((one) => one.member === payload.member);
      if (!member) return refuse('no_member');
      if (member.invitedBy !== characterId) return refuse('not_yours');
      part(ctx, member.characterId, 'removed');
      return OK;
    }),
};

/** Trusted: nobody is refused aloud, the answer is for the server alone. */
export const againCommand: CommandHandler<PartyAgainPayload> = {
  type: PARTY_COMMANDS.again,
  handle({ actor, payload }, ctx) {
    const { world } = ctx;
    const reject = (reason: string): CommandResult => ({ ok: false, reason });
    if (actor !== null) return reject('forbidden');
    const parsed = AgainSchema.safeParse(payload);
    if (!parsed.success) return reject('invalid');
    if (!rulesOf(ctx)) return reject('unavailable');
    const [a, b] = parsed.data.characterIds;
    if (a === b) return reject('self');
    const [one, other] = [findPlayerEntity(world, a), findPlayerEntity(world, b)];
    if (one === undefined || other === undefined) return reject('away');
    if (isBot(world, one) || isBot(world, other)) return reject('bot');
    const [bondA, bondB] = [bondOf(world, a), bondOf(world, b)];
    if (bondA && bondB) return reject(bondA === bondB ? 'together' : 'taken');
    // Whoever has a bond already is the one the other comes to.
    const [host, hostId, newcomer] = bondB ? [other, b, one] : [one, a, other];
    if (!hasRoom(ctx, hostId)) return reject('full');
    if (!mayJoin(world, hostId, hostId === a ? b : a)) return reject('taken');
    join(ctx, host, newcomer, { again: true });
    return OK;
  },
};
