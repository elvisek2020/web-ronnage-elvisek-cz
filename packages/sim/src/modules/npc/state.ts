import type { ChainFacts, DialogueFacts } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';

/** Facts about `entity` talking to `npcId`; only the fields the provider knows. */
export type DialogueFactsProvider = (
  ctx: SimContext,
  entity: EntityId,
  npcId: string,
) => Partial<DialogueFacts>;

/**
 * Module-private memory of one simulation (M6.md §9.1), kept by character id outside the entity:
 * it survives a rejoin, not a restart, and is never saved.
 */
export interface NpcState {
  /** Character id → NPC ids it has talked to (condition `first_visit`). */
  met: Map<string, Set<string>>;
  /** Fact providers in registration order; later ones override earlier fields. */
  providers: DialogueFactsProvider[];
  /** R2.3: the chains of events something goes on with (chain-facts.ts). */
  events: Map<string, ChainFacts>;
}

const states = new WeakMap<World, NpcState>();

/** The world's NPC memory, created on first use. */
export function npcStateOf(world: World): NpcState {
  let state = states.get(world);
  if (!state) {
    state = { met: new Map(), providers: [], events: new Map() };
    states.set(world, state);
  }
  return state;
}
