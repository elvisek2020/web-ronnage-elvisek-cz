/** D1: what others ask about a bond (docs/milestones/D1.md §4.5). Asleep, or for somebody alone, every answer is the one of today. */
import type { EntityId, SimContext, World } from '../../core';
import { findPlayerEntity } from '../presence';
import { StepsWith } from './components';
import { crewAt, handsOf } from './hands';
import { bondOf, inviteTo } from './state';
import type { PartyInviteView, PartyMemberView } from './types';

/** Everybody in the bond of this character by seat, himself included; empty = he has none. */
export function partyOf(world: World, characterId: string): readonly PartyMemberView[] {
  return (bondOf(world, characterId)?.members ?? []).map((one) => ({
    ...one,
    entity: one.awayUntilMs === null ? (findPlayerEntity(world, one.characterId) ?? null) : null,
  }));
}

/** The card that waits for his answer, null = none. */
export function partyInviteOf(world: World, characterId: string): PartyInviteView | null {
  const invite = inviteTo(world, characterId);
  return invite ? { ...invite } : null;
}

/**
 * Character ids of the bond that fights this creature, as it was when the bond gave it the first blow, for one of them. Null = he fights for himself: the
 * rules of today. Whoever was taken out at the last blow is still in it, whoever came later is not.
 */
export function crewOf(
  ctx: SimContext,
  mob: EntityId,
  characterId: string,
): readonly string[] | null {
  return crewAt(ctx, mob, characterId)?.characterIds ?? null;
}

/**
 * The present ones of `crewOf` who had a hand in it (`balance.party.hand`), dead or alive, by character id. Fewer than two = the rules of today, for everybody who asks:
 * a bond never costs somebody who fights alone.
 */
export function withAHand(
  ctx: SimContext,
  mob: EntityId,
  characterId: string,
): readonly EntityId[] {
  return handsOf(ctx, mob, characterId);
}

/** Beside whom he is in step (character id), null = nobody. The level is not known here: `bodyLevelOf` of `progression`. */
export function stepsWith(world: World, entity: EntityId): string | null {
  return (world.exists(entity) && world.get(entity, StepsWith)?.characterId) || null;
}
