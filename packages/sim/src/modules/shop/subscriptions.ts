import type { CommandHandler, EventBus, SimContext } from '../../core';
import { registerDeferrable } from '../inventory';
import { findPlayerEntity } from '../presence';
import { buybackCommand, buyCommand, sellCommand } from './commands';
import { isExpired, listFor, shopStateOf } from './state';
import { SHOP_ERRORS } from './types';

/**
 * M6.md §9.2. The buy-back list follows the DB: it changes only when a trade COMMITTED (or its entry
 * turned out to be claimed), by character id, whatever `applied` says and whether or not the
 * character is still in the zone. A failed transaction answers with one `shop.rejected`.
 */
export function subscribeShop(bus: EventBus, ctx: SimContext): void {
  const { world, content, clock } = ctx;
  registerDeferrable(world, [buyCommand, sellCommand, buybackCommand] as CommandHandler[]);
  const state = shopStateOf(world);
  const { buyback_slots: slots, buyback_keep_s: keepS } = content.balance.shop;

  const changed = (characterId: string): void => {
    const entity = findPlayerEntity(world, characterId) ?? null;
    bus.emit('shop.buyback_changed', { characterId, entity });
  };
  const removeEntry = (characterId: string, entryId: string): void => {
    const list = state.buyback.get(characterId);
    if (!list?.entries.some((entry) => entry.entryId === entryId)) return;
    list.entries = list.entries.filter((entry) => entry.entryId !== entryId);
    if (list.entries.length === 0) state.buyback.delete(characterId);
    changed(characterId);
  };

  bus.on('inventory.committed', ({ mutation }) => {
    const { shop, characterId, mutationId } = mutation;
    if (!shop) return;
    if (shop.kind === 'buyback' && shop.entryId !== undefined) {
      removeEntry(characterId, shop.entryId);
    } else if (shop.kind === 'sell' && shop.lines && shop.lines.length > 0) {
      const present = findPlayerEntity(world, characterId) !== undefined;
      const list = listFor(state, characterId, present ? null : clock.nowMs);
      shop.lines.forEach((line, n) => {
        list.entries.unshift({ entryId: `${mutationId}-${n}`, ...line });
      });
      list.entries.length = Math.min(list.entries.length, slots);
      changed(characterId);
    }
  });

  bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    const { shop, entity, characterId, sourceRef } = mutation;
    if (!shop) return;
    // Another transaction took the entry back already; its commit may still be on the way.
    const gone = shop.kind === 'buyback' && reason === 'already_claimed';
    if (gone && shop.entryId !== undefined) removeEntry(characterId, shop.entryId);
    const told = reason === 'too_fast' ? SHOP_ERRORS.too_fast : SHOP_ERRORS.failed;
    bus.emit('shop.rejected', {
      entity,
      action: shop.kind,
      npcId: sourceRef ?? '',
      reason: gone ? SHOP_ERRORS.buyback_gone : told,
    });
  });

  bus.on('presence.player_left', ({ characterId }) => {
    const list = state.buyback.get(characterId);
    if (list) list.leftAtMs = clock.nowMs;
  });
  bus.on('presence.player_entered', ({ characterId }) => {
    const list = state.buyback.get(characterId);
    if (!list) return;
    if (isExpired(list, clock.nowMs, keepS)) state.buyback.delete(characterId);
    else list.leftAtMs = null;
  });
}
