import type { DialogueFacts } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { ownAnswerOf } from '../branches';
import { Player } from '../presence';
import { Level } from '../progression';
import { NpcSession } from './components';
import { npcStateOf, type DialogueFactsProvider } from './state';
import { stopOf } from './walkers';

/**
 * Adds a source of dialogue facts (M6.1: the `quests` module from its own `subscribe`, so `npc` never
 * imports it). Providers run on every evaluation, after the built-in one; keep them cheap and pure.
 */
export function registerDialogueFacts(world: World, provider: DialogueFactsProvider): void {
  npcStateOf(world).providers.push(provider);
}

/** @internal All facts of a character in front of an NPC (built-in ones first). */
export function dialogueFactsOf(ctx: SimContext, entity: EntityId, npcId: string): DialogueFacts {
  const { world } = ctx;
  const player = world.get(entity, Player);
  const state = npcStateOf(world);
  const session = world.get(entity, NpcSession);
  const atStop = stopOf(world, npcId);
  const answer = ownAnswerOf(world, entity); // R3
  let facts: DialogueFacts = {
    level: world.get(entity, Level)?.level ?? 1,
    classId: player?.classId ?? '',
    // A running conversation keeps the answer it opened with: `met` is already marked then.
    firstVisit:
      session?.npcId === npcId
        ? session.firstVisit === true
        : !player || !state.met.get(player.characterId)?.has(npcId),
    ...(atStop !== undefined && { atStop }),
    ...(state.events.size > 0 && { events: state.events }),
    ...(answer !== null && { answer }),
  };
  for (const provider of state.providers) facts = { ...facts, ...provider(ctx, entity, npcId) };
  return facts;
}
