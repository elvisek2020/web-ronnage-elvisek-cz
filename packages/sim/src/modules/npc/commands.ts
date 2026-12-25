/**
 * Commands of `npc` (docs/milestones/M6.md §9.1). Player intents (`npc.interact`, `npc.choose`,
 * `npc.close`) come from the messages of the same name; `npc.cancel` is the room's.
 */
import { NPC_CONTENT_LIMITS } from '@ronnage/content-schema';
import { z } from 'zod';
import type { CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import { isTravelling } from '../travel';
import { Dead, isInCombat } from '../vitals';
import { npcSessionOf, optionsFor } from './api';
import { NpcApproach, NpcSession } from './components';
import {
  APPROACH_RETRY_MS,
  closeSession,
  distanceToNpc,
  dropApproach,
  openSession,
  placementFor,
  planApproach,
} from './helpers';
import {
  NPC_COMMANDS,
  NPC_ERRORS,
  type NpcCancelPayload,
  type NpcChoosePayload,
  type NpcClosePayload,
  type NpcInteractPayload,
} from './types';
import { goesPast } from './walkers';

const reject = (reason: string): CommandResult => ({ ok: false, reason });

const Id = z.string().min(1).max(NPC_CONTENT_LIMITS.maxIdLength);
const InteractSchema = z.strictObject({
  npcId: Id,
  seq: z.number().int().min(0).max(0xffff_ffff).optional(),
  /** M6.5: only a keeper of the chests cares. */
  open: z.literal('chest').optional(),
});
const ChooseSchema = z.strictObject({ npcId: Id, node: Id, option: Id });
const CancelSchema = z.strictObject({ entity: z.number().int().min(1) });

/** The actor when it is a player character standing in a zone, else null. */
function talkerOf(ctx: SimContext, actor: EntityId | null): EntityId | null {
  const { world } = ctx;
  if (actor === null || !world.exists(actor)) return null;
  return world.has(actor, Player) && world.has(actor, Position) && world.has(actor, InZone)
    ? actor
    : null;
}

/**
 * `npc.interact`: opens the conversation within `talk_range_m`, else walks there first (straight
 * line up to `approach_max_m`). A refusal changes nothing, also not a running walk or conversation. Somebody who walks
 * stands from this tick on (`npc.walk`), so the way leads to where it is now.
 */
export const interactCommand: CommandHandler<NpcInteractPayload> = {
  type: NPC_COMMANDS.interact,
  handle(command, ctx) {
    const { world, content, clock } = ctx;
    const entity = talkerOf(ctx, command.actor);
    if (entity === null) return reject(NPC_ERRORS.invalid);
    const parsed = InteractSchema.safeParse(command.payload);
    if (!parsed.success) return reject(NPC_ERRORS.invalid);
    const { npcId, seq = 0, open } = parsed.data;
    const npc = placementFor(ctx, entity, npcId);
    if (!npc) return reject(NPC_ERRORS.not_found);
    if (world.has(entity, Dead)) return reject(NPC_ERRORS.dead);
    if (isTravelling(world, entity)) return reject(NPC_ERRORS.travelling);
    if (isInCombat(ctx, entity)) return reject(NPC_ERRORS.in_combat);
    const distance = distanceToNpc(ctx, entity, npc);
    if (distance > content.balance.npc.approach_max_m) return reject(NPC_ERRORS.too_far);
    if (goesPast(world, npcId)) return reject(NPC_ERRORS.walking_on);
    if (distance <= content.balance.npc.talk_range_m) {
      const error = openSession(ctx, entity, npc, open);
      return error ? reject(error) : { ok: true };
    }
    const planned = planApproach(ctx, entity, npc, seq);
    if (planned !== 'walking' && planned !== 'busy') return reject(planned);
    world.add(entity, NpcApproach, {
      npcId,
      seq,
      retryUntilMs: planned === 'busy' ? clock.nowMs + APPROACH_RETRY_MS : null,
      ...(open && { open }),
    });
    return { ok: true };
  },
};

/**
 * `npc.choose`: an option of the shown node that is visible now. `goto` shows the next node, `shop`
 * allows trading and `chest` (M6.5) moving things until the conversation ends, `end` closes it.
 */
export const chooseCommand: CommandHandler<NpcChoosePayload> = {
  type: NPC_COMMANDS.choose,
  handle(command, ctx) {
    const { world, bus, content } = ctx;
    const entity = talkerOf(ctx, command.actor);
    const parsed = ChooseSchema.safeParse(command.payload);
    if (entity === null || !parsed.success) return reject(NPC_ERRORS.invalid);
    const { npcId, node, option: optionId } = parsed.data;
    const session = npcSessionOf(world, entity);
    if (!session || session.npcId !== npcId || session.node !== node) {
      return reject(NPC_ERRORS.invalid);
    }
    const npc = content.npcs[npcId];
    const dialogue = npc && content.dialogues[npc.dialogue];
    const shown = dialogue?.nodes[node];
    if (!npc || !dialogue || !shown) return reject(NPC_ERRORS.invalid);
    const option = optionsFor(ctx, entity, npcId, shown).find(({ id }) => id === optionId);
    if (!option) return reject(NPC_ERRORS.invalid);
    if (option.kind === 'goto' && !Object.hasOwn(dialogue.nodes, option.node)) {
      return reject(NPC_ERRORS.invalid);
    }
    if (option.kind === 'shop' && npc.shop === undefined) return reject(NPC_ERRORS.invalid);

    bus.emit('npc.option_chosen', { entity, npcId, node, option: optionId });
    // A listener of the event (quests) may have ended the conversation.
    const current = npcSessionOf(world, entity);
    if (current?.npcId !== npcId || current.node !== node) return { ok: true };
    if (option.kind === 'goto') {
      world.add(entity, NpcSession, { ...current, node: option.node });
      bus.emit('npc.dialogue', { entity, npcId, node: option.node, first: false });
    } else if (option.kind === 'shop' && npc.shop !== undefined) {
      world.add(entity, NpcSession, { ...current, shop: true });
      bus.emit('npc.shop_opened', { entity, npcId, shopId: npc.shop });
    } else if (option.kind === 'chest') {
      world.add(entity, NpcSession, { ...current, chest: true });
      bus.emit('npc.chest_opened', { entity, npcId, first: false });
    } else {
      closeSession(ctx, entity, 'ended');
    }
    return { ok: true };
  },
};

/** `npc.close`: ends the own conversation; ok without one. */
export const closeCommand: CommandHandler<NpcClosePayload> = {
  type: NPC_COMMANDS.close,
  handle(command, ctx) {
    const entity = talkerOf(ctx, command.actor);
    if (entity === null) return reject(NPC_ERRORS.invalid);
    closeSession(ctx, entity, 'ended');
    return { ok: true };
  },
};

/** `npc.cancel` (trusted): ends conversation and approach; ok without either. */
export const cancelCommand: CommandHandler<NpcCancelPayload> = {
  type: NPC_COMMANDS.cancel,
  handle(command, ctx) {
    if (command.actor !== null) return reject(NPC_ERRORS.forbidden);
    const parsed = CancelSchema.safeParse(command.payload);
    if (!parsed.success) return reject(NPC_ERRORS.invalid);
    const { entity } = parsed.data;
    dropApproach(ctx, entity, true);
    closeSession(ctx, entity, 'cancelled');
    return { ok: true };
  },
};
