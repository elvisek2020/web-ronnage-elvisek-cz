import type { EntityId, EventBus, SimContext } from '../../core';
import { MovePath } from '../movement';
import { Player } from '../presence';
import { Mob } from '../spawn';
import { lootOf } from './api';
import { DamageTally, Loot, LootApproach } from './components';
import { dropLoot, removeLoot } from './drops';
import { lootStateOf } from './state';
import { LOOT_ERRORS, LOOT_MODULE_ID } from './types';

/**
 * M5.md §4.3: `vitals.damaged` (mob hit by a player) → DamageTally; `spawn.mob_killed` → roll the
 * drop table with a derived Rng and drop; `inventory.committed` / `inventory.mutation_failed` of a
 * loot mutation → remove the drop / release the claim; own movement, stop, steering, attack,
 * sitting down, starting a cast or death → drop `LootApproach` silently.
 */
export function subscribeLoot(bus: EventBus, ctx: SimContext): void {
  const { world, clock } = ctx;
  const { lastHp } = lootStateOf(world);

  bus.on('vitals.damaged', ({ entity, source, amount, hp, maxHp }) => {
    if (!world.exists(entity) || !world.has(entity, Mob)) return;
    // Effective damage: a killing blow counts only the HP the mob still had (no overkill).
    const before = lastHp.get(entity) ?? maxHp;
    lastHp.set(entity, hp);
    const effective = hp > 0 ? amount : Math.min(amount, Math.max(0, before));
    if (source === null || !world.exists(source) || effective <= 0) return;
    const player = world.get(source, Player);
    if (!player) return;
    const tally = world.get(entity, DamageTally) ?? { byCharacter: {} };
    const previous = Object.hasOwn(tally.byCharacter, player.characterId)
      ? tally.byCharacter[player.characterId]
      : undefined;
    world.add(entity, DamageTally, {
      byCharacter: {
        ...tally.byCharacter,
        [player.characterId]: {
          damage: (previous?.damage ?? 0) + effective,
          reachedTick: clock.tick,
          entity: source,
        },
      },
    });
  });

  bus.on('spawn.mob_killed', ({ entity, templateId, killer, x, z }) => {
    if (!world.exists(entity)) return;
    dropLoot(ctx, entity, templateId, killer, x, z);
  });

  bus.on('inventory.committed', ({ mutation }) => {
    if (!mutation.loot) return;
    const { lootId } = mutation.loot;
    const loot = lootOf(world, lootId);
    if (!loot || loot.claimMutationId !== mutation.mutationId) return;
    bus.emit('loot.picked_up', {
      entity: lootId,
      by: mutation.entity,
      characterId: mutation.characterId,
      itemId: loot.itemId,
      qty: loot.qty,
    });
    removeLoot(ctx, lootId, 'picked_up');
  });

  bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    if (!mutation.loot) return;
    const { lootId } = mutation.loot;
    const loot = lootOf(world, lootId);
    const ours = loot !== undefined && loot.claimMutationId === mutation.mutationId;
    if (reason === 'already_claimed') {
      // Somebody else's transaction holds the loot key: the drop is gone for good.
      if (ours) removeLoot(ctx, lootId, 'evicted');
      bus.emit('loot.pickup_failed', {
        entity: mutation.entity,
        lootId,
        reason: LOOT_ERRORS.claimed,
      });
      return;
    }
    if (ours) world.add(lootId, Loot, { ...loot, claimMutationId: null });
    bus.emit('loot.pickup_failed', { entity: mutation.entity, lootId, reason: LOOT_ERRORS.failed });
  });

  bus.on('entity.destroyed', ({ entity }) => {
    lastHp.delete(entity);
  });

  // The owner of a protected drop is a character: keep `ownerEntity` (state `ownerId`) on its
  // current entity, null while it is not in the zone (review correctness-3).
  const retarget = (match: (loot: Loot) => boolean, ownerEntity: EntityId | null): void => {
    for (const drop of world.query(Loot)) {
      const loot = world.require(drop, Loot);
      if (loot.protectionEnded || !match(loot) || loot.ownerEntity === ownerEntity) continue;
      world.add(drop, Loot, { ...loot, ownerEntity });
      bus.emit('loot.owner_changed', { entity: drop, ownerEntity });
    }
  };
  bus.on('presence.player_entered', ({ entity, characterId }) => {
    retarget((loot) => loot.ownerCharacterId === characterId, entity);
  });
  bus.on('presence.player_left', ({ entity }) => {
    retarget((loot) => loot.ownerEntity === entity, null);
  });

  const cancel = (entity: number): void => {
    if (world.exists(entity) && world.has(entity, LootApproach)) world.remove(entity, LootApproach);
  };
  bus.on('movement.started', ({ entity }) => {
    if (world.exists(entity) && world.get(entity, MovePath)?.by === LOOT_MODULE_ID) return;
    cancel(entity);
  });
  bus.on('movement.stop_requested', ({ entity }) => cancel(entity));
  bus.on('movement.steer_intent', ({ entity }) => cancel(entity));
  bus.on('combat.auto_attack_started', ({ entity }) => cancel(entity));
  bus.on('vitals.died', ({ entity }) => cancel(entity));
  // M4.8 × M5: sitting down halts the walk with a plain `movement.stopped`; the player asked to
  // sit, so the approach ends silently instead of failing as `out_of_range` on the next tick.
  bus.on('rest.sit_changed', ({ entity, sitting }) => {
    if (sitting) cancel(entity);
  });
  // M7 × M5: starting a cast (cast_time_s > 0) halts the walk the same way (`stopMoving` emits a
  // plain `movement.stopped`); the player chose to cast, so the approach ends silently too. Instant
  // skills keep the walk and the approach.
  bus.on('skills.cast_started', ({ entity }) => cancel(entity));
}
