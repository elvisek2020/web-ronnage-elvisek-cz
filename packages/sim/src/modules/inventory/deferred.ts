/**
 * M4.10 (ADR 0035 §7, review correctness-1): player intents first. A player inventory command that
 * arrived while only the automatic loot pickup's BACKGROUND mutation was pending waits as
 * `DeferredIntent` (see `deferBehindBackground`) and runs here as soon as no mutation is pending.
 * M6: commands of other modules wait the same way after `registerDeferrable`.
 */
import type { Command, CommandHandler, SystemDef } from '../../core';
import { destroyCommand, equipCommand, moveCommand, unequipCommand, useCommand } from './commands';
import { DeferredIntent, PendingMutation } from './components';
import { inventoryStateOf } from './state';

/** The bag commands that may wait; `subscribeInventory` registers them first. */
export const INVENTORY_DEFERRABLE = [
  equipCommand,
  unequipCommand,
  moveCommand,
  destroyCommand,
  useCommand,
] as readonly CommandHandler[];

/**
 * `inventory.resume_deferred` (phase `update`, order 19: before `loot.approach` (20) and
 * `loot.auto_pickup` (21), so the deferred intent takes the free mutation slot of this tick before
 * the automatic pickup can claim the next drop). For every entity with `DeferredIntent` (ascending
 * id) and no pending mutation: remove the intent and run its command handler with the original
 * payload (all checks again: dead, not found, cooldown …). A refusal is emitted as
 * `inventory.intent_rejected` (server: `inventory_rejected`). An intent keeps waiting while any
 * mutation is pending (a GM grant or reward may take the slot first); it never times out, because
 * every pending mutation settles (commit, failure or the entity leaving the world).
 */
export const resumeDeferredSystem: SystemDef = {
  id: 'inventory.resume_deferred',
  phase: 'update',
  order: 19,
  run(ctx) {
    const { world, bus } = ctx;
    const waiting = world.query(DeferredIntent);
    if (waiting.length === 0) return;
    for (const entity of [...waiting].sort((a, b) => a - b)) {
      if (!world.exists(entity) || world.has(entity, PendingMutation)) continue;
      const intent = world.require(entity, DeferredIntent);
      world.remove(entity, DeferredIntent);
      const handler = inventoryStateOf(world).deferrable.get(intent.type);
      if (!handler) continue;
      const command: Command = { type: intent.type, actor: entity, payload: intent.payload };
      const result = handler.handle(command, ctx);
      if (!result.ok) {
        bus.emit('inventory.intent_rejected', {
          entity,
          type: intent.type,
          payload: intent.payload,
          reason: result.reason,
        });
      }
    }
  },
};
