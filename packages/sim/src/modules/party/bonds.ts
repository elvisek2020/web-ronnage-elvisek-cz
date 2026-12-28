/** @internal Cards, joining and leaving. Every way in is a yes of both; nobody leads. */
import type { EntityId, SimContext, World } from '../../core';
import { Player } from '../presence';
import { bondOf, idsOf, inviteTo, partyStateOf, type Bond, type Member } from './state';
import type { PartyInviteEnd, PartyInviteView, PartyLeaveReason } from './types';

/** May this character come into the bond of that one? By character id. */
export type BondGate = (hostId: string, newcomerId: string) => boolean;
const gates = new WeakMap<World, BondGate>();

/** Who knows of blocks between accounts: the server (like `registerStepGate`). Asked at every yes, so also for a card that is older than the bond it leads to. */
export function registerBondGate(world: World, gate: BondGate): void {
  gates.set(world, gate);
}

export const mayJoin = (world: World, hostId: string, newcomerId: string): boolean =>
  gates.get(world)?.(hostId, newcomerId) ?? true;

export function endInvite(
  { world, bus }: SimContext,
  invite: PartyInviteView,
  end: PartyInviteEnd,
) {
  const { invites } = partyStateOf(world);
  if (invites.get(invite.toCharacterId) !== invite) return;
  invites.delete(invite.toCharacterId);
  bus.emit('party.invite_ended', { ...invite, end });
}

/** Cards from and to somebody who left the game or found a bond without them. */
export function endInvitesOf(ctx: SimContext, characterId: string, ways: 'to' | 'both'): void {
  for (const invite of [...partyStateOf(ctx.world).invites.values()]) {
    const isHis =
      invite.toCharacterId === characterId ||
      (ways === 'both' && invite.fromCharacterId === characterId);
    if (isHis) endInvite(ctx, invite, 'gone');
  }
}

function addMember(
  { world }: SimContext,
  bond: Bond,
  entity: EntityId,
  invitedBy: string | null,
): Member {
  const state = partyStateOf(world);
  const { characterId, name, classId } = world.require(entity, Player);
  let seat = 0;
  while (bond.members.some((one) => one.seat === seat)) seat += 1;
  const member: Member = {
    member: ++state.lastMember,
    ...{ seat, characterId, name, classId, awayUntilMs: null, invitedBy },
  };
  bond.members = [...bond.members, member].sort((a, b) => a.seat - b.seat);
  return member;
}

export function changed({ bus }: SimContext, characterIds: string[]): void {
  bus.emit('party.changed', { characterIds });
}

/** `newcomer` comes to `host`, who has a bond with a free place or none yet. Both are here. */
export function join(
  ctx: SimContext,
  host: EntityId,
  newcomer: EntityId,
  { again = false }: { again?: boolean } = {},
): void {
  const { world, bus } = ctx;
  const { characterId: hostId } = world.require(host, Player);
  let bond = bondOf(world, hostId);
  if (!bond) {
    bond = { members: [] };
    partyStateOf(world).bonds.add(bond);
    addMember(ctx, bond, host, null);
    // Whoever asks two friends one after the other keeps the second card; a card that waits for himself is over.
    endInvitesOf(ctx, hostId, 'to');
  }
  const { characterId } = addMember(ctx, bond, newcomer, again ? null : hostId);
  endInvitesOf(ctx, characterId, 'both');
  bus.emit('party.joined', {
    characterId,
    others: idsOf(bond).filter((id) => id !== characterId),
    ...(again ? { again: true as const } : {}),
  });
  changed(ctx, idsOf(bond));
}

/** Somebody is out; one alone is no bond. Who is in step with whom, `watchSteps` sees in the next tick. */
export function part(ctx: SimContext, characterId: string, reason: PartyLeaveReason): void {
  const { world, bus } = ctx;
  const bond = bondOf(world, characterId);
  const gone = bond?.members.find((one) => one.characterId === characterId);
  if (!bond || !gone) return;
  bond.members = bond.members.filter((one) => one !== gone);
  const others = idsOf(bond);
  if (others.length < 2) partyStateOf(world).bonds.delete(bond);
  bus.emit('party.left', { characterId, name: gone.name, others, reason });
  changed(ctx, [characterId, ...others]);
}

/** Left the game (his place waits), or came back. */
export function setPresence(
  ctx: SimContext,
  characterId: string,
  awayUntilMs: number | null,
  name?: string,
): void {
  const { world, bus } = ctx;
  const bond = bondOf(world, characterId);
  const member = bond?.members.find((one) => one.characterId === characterId);
  if (!bond || !member) return;
  member.awayUntilMs = awayUntilMs;
  if (name !== undefined) member.name = name;
  bus.emit('party.presence', {
    ...{ characterId, name: member.name, here: awayUntilMs === null },
    others: idsOf(bond).filter((id) => id !== characterId),
  });
  changed(ctx, idsOf(bond));
}

/** Cards nobody answered, and places of those who did not come back. */
export function sweep(ctx: SimContext): void {
  const { world, clock } = ctx;
  const { bonds, invites } = partyStateOf(world);
  for (const invite of [...invites.values()]) {
    if (clock.nowMs >= invite.expiresAtMs) endInvite(ctx, invite, 'expired');
  }
  for (const { members } of [...bonds]) {
    for (const { characterId, awayUntilMs } of members) {
      if (awayUntilMs !== null && clock.nowMs >= awayUntilMs) part(ctx, characterId, 'gone');
    }
  }
}

/** Is this the card that waits for him? */
export const waitingInvite = (
  { world }: SimContext,
  characterId: string,
  id: number,
): PartyInviteView | null => {
  const invite = inviteTo(world, characterId);
  return invite?.id === id ? invite : null;
};
