import type { NpcPlacement } from '@ronnage/content-schema';
import { startNodeOf } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { stopAutoAttack } from '../combat';
import { MovePath, planMove, stopMoving, stopSteering } from '../movement';
import { Player } from '../presence';
import { cancelCast } from '../skills';
import { Position } from '../spatial';
import { keepsChestsFor } from './api';
import { NpcApproach, NpcSession } from './components';
import { dialogueFactsOf } from './facts';
import { npcStateOf } from './state';
import { NPC_ERRORS, NPC_MODULE_ID, type NpcError, type SimNpcCloseReason } from './types';
import { placeFor } from './walkers';

/** An accepted walk keeps asking for a path this long while the search has no credit (`busy`). */
export const APPROACH_RETRY_MS = 1000;

/** Where `npcId` is now for the entity, in its zone; undefined when it is not placed there. */
export const placementFor = (
  ctx: SimContext,
  entity: EntityId,
  npcId: string,
): NpcPlacement | undefined =>
  Object.hasOwn(ctx.content.npcs, npcId) ? placeFor(ctx, entity, npcId) : undefined;

/** Distance in the XZ plane from the entity to the NPC (infinite without a position). */
export function distanceToNpc(ctx: SimContext, entity: EntityId, npc: NpcPlacement): number {
  const position = ctx.world.get(entity, Position);
  return position ? Math.hypot(npc.x - position.x, npc.z - position.z) : Number.POSITIVE_INFINITY;
}

/** Ends the entity's conversation and its trade; false (no event) without one. */
export function closeSession(
  ctx: SimContext,
  entity: EntityId,
  reason: SimNpcCloseReason,
): boolean {
  const { world, bus } = ctx;
  const session = world.exists(entity) ? world.get(entity, NpcSession) : undefined;
  if (!session) return false;
  world.remove(entity, NpcSession);
  bus.emit('npc.closed', { entity, npcId: session.npcId, reason });
  return true;
}

/** P4: a quest was finished, and whoever the character talks to may stand somewhere else for it now: that talk ends first. */
export function endTalkWithNobody(ctx: SimContext, entity: EntityId): void {
  const npcId = ctx.world.get(entity, NpcSession)?.npcId;
  if (npcId !== undefined && !placementFor(ctx, entity, npcId)) closeSession(ctx, entity, 'left');
}

/** Drops the entity's walk to an NPC silently; `halt` also stops the path it planned. */
export function dropApproach(ctx: SimContext, entity: EntityId, halt = false): void {
  const { world } = ctx;
  if (!world.exists(entity) || !world.has(entity, NpcApproach)) return;
  world.remove(entity, NpcApproach);
  if (halt && world.get(entity, MovePath)?.by === NPC_MODULE_ID) stopMoving(ctx, entity, 'halted');
}

/** Ends an accepted walk to an NPC for `reason` and says so (`npc.approach_failed`). */
export function failApproach(ctx: SimContext, entity: EntityId, reason: NpcError): void {
  const { npcId, seq } = ctx.world.require(entity, NpcApproach);
  dropApproach(ctx, entity, true);
  ctx.bus.emit('npc.approach_failed', { entity, npcId, reason, seq });
}

/** Turns the entity to the NPC (seated characters too). */
function face(ctx: SimContext, entity: EntityId, npc: NpcPlacement): void {
  const position = ctx.world.require(entity, Position);
  const dx = npc.x - position.x;
  const dz = npc.z - position.z;
  if (dx === 0 && dz === 0) return;
  const heading = Math.atan2(dx, dz);
  if (heading !== position.heading) {
    ctx.world.add(entity, Position, { x: position.x, z: position.z, heading });
  }
}

/**
 * Opens the conversation with an NPC in talk range: stops everything the character was doing (like a
 * waystone channel does), turns it to the NPC and shows the start node. A conversation with another
 * NPC ends with `ended` first; one with the same NPC restarts (no second `npc.talked`). `invalid`
 * when no start entry holds (content-build forbids it).
 *
 * M6.5: `open: 'chest'` at a keeper opens the chests without a word: `npc.chest_opened` instead of `npc.dialogue`, no
 * `npc.talked` (a quest that wants the words waits for them), and the first greeting is still to come (`met`). Anybody
 * else is talked to as ever.
 */
export function openSession(
  ctx: SimContext,
  entity: EntityId,
  npc: NpcPlacement,
  open?: 'chest',
): NpcError | null {
  const { world, bus, content } = ctx;
  const npcId = npc.npc;
  const template = content.npcs[npcId];
  const dialogue = template && content.dialogues[template.dialogue];
  const player = world.get(entity, Player);
  if (!dialogue || !player) return NPC_ERRORS.invalid;

  const running = world.get(entity, NpcSession);
  const restarted = running?.npcId === npcId;
  if (running && !restarted) closeSession(ctx, entity, 'ended');
  // Without the running session the facts come from the memory: a restart is no first visit.
  world.remove(entity, NpcSession);
  const facts = dialogueFactsOf(ctx, entity, npcId);
  const node = startNodeOf(dialogue, facts);
  if (node === null || !Object.hasOwn(dialogue.nodes, node)) {
    if (running && restarted) world.add(entity, NpcSession, running);
    return NPC_ERRORS.invalid;
  }

  dropApproach(ctx, entity);
  cancelCast(ctx, entity, 'moved');
  stopAutoAttack(ctx, entity, 'command');
  stopMoving(ctx, entity, 'halted');
  stopSteering(ctx, entity, 'superseded');
  face(ctx, entity, npc);

  // After the stops, so their events never end the new conversation.
  const session: NpcSession = { npcId, node, shop: false, firstVisit: facts.firstVisit };
  // Words said before the click on the chest still count.
  const spoken = restarted && running.silent !== true;
  if (open === 'chest' && keepsChestsFor(ctx, entity, npcId)) {
    world.add(entity, NpcSession, { ...session, chest: true, ...(!spoken && { silent: true }) });
    bus.emit('npc.chest_opened', { entity, npcId, first: true });
  } else {
    const { met } = npcStateOf(world);
    const known = met.get(player.characterId) ?? new Set<string>();
    known.add(npcId);
    met.set(player.characterId, known);
    world.add(entity, NpcSession, session);
    bus.emit('npc.dialogue', { entity, npcId, node, first: true });
    if (!spoken) bus.emit('npc.talked', { entity, npcId });
  }
  return null;
}

/**
 * Plans the walk to the NPC. `walking`, `busy` (no search credit now, try again) or the refusal of
 * M6.md §9.1. An error never touches a running path.
 */
export function planApproach(
  ctx: SimContext,
  entity: EntityId,
  npc: NpcPlacement,
  seq: number,
): 'walking' | 'busy' | NpcError {
  const planned = planMove(ctx, entity, { x: npc.x, z: npc.z }, { seq, by: NPC_MODULE_ID });
  if (planned.ok) return 'walking';
  switch (planned.reason) {
    case 'busy':
      return 'busy';
    case 'held':
      return NPC_ERRORS.sitting;
    case 'immobile':
      return NPC_ERRORS.immobile;
    case 'detour':
    case 'too_far':
    case 'out_of_bounds':
      return NPC_ERRORS.too_far;
    case 'blocked':
    case 'unreachable':
      return NPC_ERRORS.unreachable;
    default:
      return NPC_ERRORS.invalid;
  }
}
