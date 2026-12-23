import type { ContentBundle, DialogueOption, NpcPlacement, Zone } from '@ronnage/content-schema';
import { visibleOptions } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { InZone, Position } from '../spatial';
import { NpcSession } from './components';
import { dialogueFactsOf } from './facts';

/** The running conversation of a player, undefined without one. */
export function npcSessionOf(world: World, entity: EntityId): NpcSession | undefined {
  return world.exists(entity) ? world.get(entity, NpcSession) : undefined;
}

/** Where `npcId` stands in the zone, undefined when it is not placed there. */
export function npcAt(zone: Pick<Zone, 'npcs'>, npcId: string): NpcPlacement | undefined {
  return zone.npcs.find((placement) => placement.npc === npcId);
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
    options: visibleOptions(node, dialogueFactsOf(ctx, entity, session.npcId)),
  };
}

/**
 * Whether the entity may trade with `npcId` now: `no_session` without an open shop of exactly this
 * NPC, `out_of_range` beyond `balance.npc.leave_range_m` (the leash closes it within a tick).
 */
export function tradeStateOf(
  world: World,
  content: ContentBundle,
  entity: EntityId,
  npcId: string,
): 'ok' | 'no_session' | 'out_of_range' {
  const session = npcSessionOf(world, entity);
  if (!session?.shop || session.npcId !== npcId) return 'no_session';
  const zoneId = world.get(entity, InZone)?.zoneId;
  const position = world.get(entity, Position);
  const zone =
    zoneId !== undefined && Object.hasOwn(content.zones, zoneId)
      ? content.zones[zoneId]
      : undefined;
  const placement = zone && npcAt(zone, npcId);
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
