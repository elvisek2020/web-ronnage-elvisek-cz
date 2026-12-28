/** @internal The bonds and invitations of one simulation: in memory only, by character, so they outlive the entity. */
import { activeParty } from '@ronnage/shared';
import type { SimContext, World } from '../../core';
import type { PartyInviteView } from './types';

export interface Member {
  member: number;
  seat: number;
  characterId: string;
  name: string;
  classId: string;
  awayUntilMs: number | null;
  invitedBy: string | null;
}

export interface Bond {
  /** By seat. */
  members: Member[];
}

/** Whose turn it was last, by character id: the smallest `at` is the longest ago. */
interface Turns {
  count: number;
  money: Map<string, { at: number; atMs: number }>;
  thing: Map<string, { at: number; atMs: number }>;
}

interface PartyState {
  bonds: Set<Bond>;
  /** By the character that was asked: at most one card waits for somebody. */
  invites: Map<string, PartyInviteView>;
  /** When somebody of a bond last did something himself in any fight (`clock.nowMs`), by character. */
  deeds: Map<string, number>;
  turns: Turns;
  lastMember: number;
  lastInvite: number;
}

const states = new WeakMap<World, PartyState>();

export function partyStateOf(world: World): PartyState {
  let state = states.get(world);
  if (!state) {
    state = {
      ...{ bonds: new Set(), invites: new Map(), deeds: new Map() },
      turns: { count: 0, money: new Map(), thing: new Map() },
      ...{ lastMember: 0, lastInvite: 0 },
    };
    states.set(world, state);
  }
  return state;
}

/** Without creating a state: a world without any bond stays one. */
export function bondOf(world: World, characterId: string): Bond | undefined {
  for (const bond of states.get(world)?.bonds ?? []) {
    if (bond.members.some((one) => one.characterId === characterId)) return bond;
  }
  return undefined;
}

export const inviteTo = (world: World, characterId: string): PartyInviteView | undefined =>
  states.get(world)?.invites.get(characterId);

export const rulesOf = ({ content }: Pick<SimContext, 'content'>) => activeParty(content.balance);

export const idsOf = ({ members }: Bond): string[] => members.map(({ characterId }) => characterId);
