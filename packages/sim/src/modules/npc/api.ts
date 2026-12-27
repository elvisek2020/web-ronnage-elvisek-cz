import type { ContentBundle, DialogueNode, DialogueOption } from '@ronnage/content-schema';
import { visibleOptions } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { isBot } from '../presence';
import { Position } from '../spatial';
import { NpcSession } from './components';
import { dialogueFactsOf } from './facts';
import { placeFor } from './walkers';

/** The running conversation of a player, undefined without one. */
export function npcSessionOf(world: World, entity: EntityId): NpcSession | undefined {
  return world.exists(entity) ? world.get(entity, NpcSession) : undefined;
}

/**
 * M6.5 (ADR 0083): this person opens the chests for this character: it keeps them (`npc.chest`), they are switched on
 * (`balance.chest.enabled`), and the character is no bot. Otherwise nobody sees anything of them.
 */
export function keepsChestsFor(
  { world, content }: SimContext,
  entity: EntityId,
  npcId: string,
): boolean {
  if (content.balance.chest?.enabled !== true || isBot(world, entity)) return false;
  return Object.hasOwn(content.npcs, npcId) && content.npcs[npcId]?.chest === true;
}

/** @internal The options of a node this character may choose now. */
export function optionsFor(
  ctx: SimContext,
  entity: EntityId,
  npcId: string,
  node: Pick<DialogueNode, 'options'>,
): DialogueOption[] {
  const options = visibleOptions(node, dialogueFactsOf(ctx, entity, npcId));
  return keepsChestsFor(ctx, entity, npcId)
    ? options
    : options.filter(({ kind }) => kind !== 'chest');
}

/** What the client shows of a conversation (`npc_dialogue`). */
export interface DialogueView {
  npcId: string;
  node: string;
  textKey: string;
  options: DialogueOption[];
}

/** The current node of the entity's conversation with the options visible now (server adapter). */
export function dialogueViewOf(ctx: SimContext, entity: EntityId): DialogueView | undefined {
  const session = npcSessionOf(ctx.world, entity);
  if (!session) return undefined;
  const { npcs, dialogues } = ctx.content;
  const npc = Object.hasOwn(npcs, session.npcId) ? npcs[session.npcId] : undefined;
  const node = npc && dialogues[npc.dialogue]?.nodes[session.node];
  if (!node) return undefined;
  return {
    npcId: session.npcId,
    node: session.node,
    textKey: node.text_key,
    options: optionsFor(ctx, entity, session.npcId, node),
  };
}

/**
 * Whether the entity may trade with `npcId` now: `no_session` without an open shop of exactly this
 * NPC, `out_of_range` beyond `balance.npc.leave_range_m` (the leash closes it within a tick). Somebody who walks stands
 * for as long as the shop is open, also on the road.
 */
export function tradeStateOf(
  world: World,
  content: ContentBundle,
  entity: EntityId,
  npcId: string,
): 'ok' | 'no_session' | 'out_of_range' {
  return openStateOf('shop', world, content, entity, npcId);
}

/**
 * V3 (ADR 0097): whether the entity talks to somebody who tempers buckles, near enough. Nothing has to be opened first: the client draws the tab of its own
 * accord, so any running conversation with such a person counts.
 */
export function smithStateOf(
  world: World,
  content: ContentBundle,
  entity: EntityId,
): 'ok' | 'no_session' | 'out_of_range' {
  return craftState('buckles', world, content, entity);
}

/** R3 (ADR 0093, addendum): the same about somebody who teaches the buttons of an answer. */
export function teacherStateOf(
  world: World,
  content: ContentBundle,
  entity: EntityId,
): 'ok' | 'no_session' | 'out_of_range' {
  return craftState('answers', world, content, entity);
}

function craftState(
  what: 'buckles' | 'answers',
  world: World,
  content: ContentBundle,
  entity: EntityId,
): 'ok' | 'no_session' | 'out_of_range' {
  const npcId = npcSessionOf(world, entity)?.npcId ?? '';
  if (!Object.hasOwn(content.npcs, npcId) || content.npcs[npcId]?.[what] !== true)
    return 'no_session';
  return nearState(world, content, entity, npcId);
}

/** M6.5: the same about the open chests of exactly this keeper. */
export function chestStateOf(
  world: World,
  content: ContentBundle,
  entity: EntityId,
  npcId: string,
): 'ok' | 'no_session' | 'out_of_range' {
  return openStateOf('chest', world, content, entity, npcId);
}

function openStateOf(
  what: 'shop' | 'chest',
  world: World,
  content: ContentBundle,
  entity: EntityId,
  npcId: string,
): 'ok' | 'no_session' | 'out_of_range' {
  const session = npcSessionOf(world, entity);
  if (!session?.[what] || session.npcId !== npcId) return 'no_session';
  return nearState(world, content, entity, npcId);
}

function nearState(
  world: World,
  content: ContentBundle,
  entity: EntityId,
  npcId: string,
): 'ok' | 'no_session' | 'out_of_range' {
  const position = world.get(entity, Position);
  const placement = placeFor({ world, content }, entity, npcId);
  if (!placement || !position) return 'no_session';
  const distance = Math.hypot(position.x - placement.x, position.z - placement.z);
  return distance <= content.balance.npc.leave_range_m ? 'ok' : 'out_of_range';
}

/** `tradeStateOf` as a yes/no question. */
export function isTradingWith(
  world: World,
  content: ContentBundle,
  entity: EntityId,
  npcId: string,
): boolean {
  return tradeStateOf(world, content, entity, npcId) === 'ok';
}
