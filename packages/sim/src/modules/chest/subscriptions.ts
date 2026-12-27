import type { CommandHandler, EntityId, EventBus, SimContext } from '../../core';
import { changedSlots, inventoryOf, itemsBySlot, registerDeferrable } from '../inventory';
import { npcSessionOf } from '../npc';
import { requestLoad } from './api';
import { moveCommand, putCommand, sortCommand, takeCommand } from './commands';
import { ChestView } from './components';
import { chestStateIn, noteRevision } from './state';
import { CHEST_ERRORS } from './types';

/**
 * docs/modules/chest.md „Simulace“. The window opens with `npc.chest_opened` and goes with the conversation. An open picture changes
 * only by the next revision of a committed move; whoever cannot follow it reads the chests anew.
 */
export function subscribeChest(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  registerDeferrable(world, [
    putCommand,
    takeCommand,
    moveCommand,
    sortCommand,
  ] as CommandHandler[]);
  const state = chestStateIn(world);
  const reread = (entity: EntityId): void => {
    const session = npcSessionOf(world, entity);
    if (session?.chest) requestLoad(ctx, entity, session.npcId);
  };
  const close = (entity: EntityId): void => {
    if (world.exists(entity) && world.has(entity, ChestView)) world.remove(entity, ChestView);
  };

  bus.on('npc.chest_opened', ({ entity, npcId }) => requestLoad(ctx, entity, npcId));
  bus.on('npc.closed', ({ entity }) => close(entity));
  // The talk began anew at the same keeper: no `npc.closed`, but the chests are shut.
  bus.on('npc.dialogue', ({ entity }) => {
    if (!npcSessionOf(world, entity)?.chest) close(entity);
  });
  bus.on('presence.player_left', ({ entity }) => state.reading.delete(entity));

  bus.on('inventory.committed', ({ mutation, entity, chest: after }) => {
    if (!mutation.chest) return;
    const { chestId, kind, revision: planned } = mutation.chest.before;
    // The database compared it, so this is what the chest has now.
    const revision = planned + 1;
    noteRevision(state, chestId, revision);
    for (const viewer of world.query(ChestView)) {
      const view = world.require(viewer, ChestView);
      const before = view[kind];
      if (before.chestId !== chestId || before.revision >= revision) continue;
      // Nobody applied it (its character left), or one is missing in between.
      if (!after || before.revision !== planned) {
        reread(viewer);
        continue;
      }
      world.add(viewer, ChestView, { ...view, [kind]: after });
      const [old, now] = [itemsBySlot(before.items), itemsBySlot(after.items)];
      const changed = changedSlots(old, now);
      bus.emit('chest.changed', {
        entity: viewer,
        mine: viewer === entity,
        change: {
          kind,
          revision,
          upserted: changed.flatMap((slot) => now[slot] ?? []),
          removed: changed.filter((slot) => !now[slot]),
          ...(after.currency !== before.currency && { currency: after.currency }),
        },
      });
    }
  });

  bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    const { chest, entity, sourceRef: npcId = '' } = mutation;
    if (!chest) return;
    const changed = reason === 'chest_conflict';
    // G1: over the budget of a guest; the server did not even ask the database.
    const tooFast = reason === 'too_fast';
    bus.emit('chest.rejected', {
      entity,
      npcId,
      action: chest.action,
      reason: changed
        ? CHEST_ERRORS.changed
        : tooFast
          ? CHEST_ERRORS.too_fast
          : CHEST_ERRORS.failed,
    });
    if (tooFast) return;
    if (changed) noteRevision(state, chest.before.chestId, chest.before.revision + 1);
    // A stale bag is reloaded by the inventory of the room.
    if (changed || reason === 'conflict') return reread(entity);
    // Everything else says nothing about what the database has. The answer to whoever moved reaches the others, too …
    if (inventoryOf(world, entity)) return requestLoad(ctx, entity, npcId, true);
    // … and when it left, they look themselves.
    for (const viewer of world.query(ChestView)) {
      if (world.require(viewer, ChestView)[chest.before.kind].chestId === chest.before.chestId) {
        reread(viewer);
      }
    }
  });
}
