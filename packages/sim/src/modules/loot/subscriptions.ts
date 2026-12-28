import type { EntityId, EventBus, SimContext, World } from '../../core';
import { MovePath } from '../movement';
import { partyOf } from '../party';
import { Player } from '../presence';
import { Mob } from '../spawn';
import { lootOf } from './api';
import { DamageTally, Loot, LootApproach, LootDeferred } from './components';
import { dropLoot, removeLoot } from './drops';
import { lootStateOf } from './state';
import { forgetHealed, killSharesOf } from './tally';
import { LOOT_ERRORS, LOOT_MODULE_ID } from './types';

/** D1: was it given by turns, and is whoever has it now the owner or in a bond with him? A stranger may take it once the protection is over. */
function isSharedWith(world: World, { shared, ownerCharacterId }: Loot, by: string): boolean {
  if (!shared || ownerCharacterId === null) return false;
  return (
    by === ownerCharacterId ||
    partyOf(world, by).some(({ characterId }) => characterId === ownerCharacterId)
  );
}

/**
 * M5.md §4.3: `vitals.damaged` (mob hit by a player) → DamageTally; `spawn.mob_killed` → `loot.kill_shares` (M6), then roll the
 * drop table with a derived Rng and drop; `inventory.committed` / `inventory.mutation_failed` of a
 * loot mutation → remove the drop / release the claim; own movement, stop, steering, attack,
 * sitting down, starting a cast, waystone travel, a GM teleport or death → drop `LootApproach` and
 * a manual pickup still waiting as `LootDeferred` (M4.10) silently. M4.10: `loot.picked_up`
 * carries `auto` of an automatic claim; removed drops and destroyed players leave the automatic
 * pickup's "bag full" memory.
 */
export function subscribeLoot(bus: EventBus, ctx: SimContext): void {
  const { world, clock } = ctx;
  const { lastHp, autoFullNotified, autoFailed, autoConflicts } = lootStateOf(world);
  const remember = (
    pairs: Map<EntityId, Set<EntityId>>,
    player: EntityId,
    drop: EntityId,
  ): void => {
    const drops = pairs.get(player);
    if (drops) drops.add(drop);
    else pairs.set(player, new Set([drop]));
  };

  bus.on('vitals.damaged', ({ entity, source, amount, hp, maxHp }) => {
    if (!world.exists(entity) || !world.has(entity, Mob)) return;
    // Effective damage: a killing blow counts only the HP the mob still had (no overkill).
    const before = lastHp.get(entity) ?? maxHp;
    lastHp.set(entity, hp);
    // M4.13: a heal since the last look (e.g. a reset earlier in this tick). A killing blow does not
    // tell how much HP it met.
    if (hp > 0) forgetHealed(world, entity, before, hp + amount, maxHp);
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
          ...(player.bot === true ? { bot: true } : {}),
        },
      },
    });
  });

  bus.on('spawn.mob_killed', ({ entity, templateId, killer, x, z }) => {
    if (!world.exists(entity)) return;
    // M6 (for M6.1): before the drops, because `dropLoot` deletes the tally.
    bus.emit('loot.kill_shares', {
      mob: entity,
      templateId,
      x,
      z,
      killer,
      shares: killSharesOf(world, entity),
    });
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
      ...(loot.claimAuto ? { auto: true } : {}),
      ...(isSharedWith(world, loot, mutation.characterId) ? { shared: true as const } : {}),
    });
    removeLoot(ctx, lootId, 'picked_up');
  });

  bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    if (!mutation.loot) return;
    const { lootId } = mutation.loot;
    const loot = lootOf(world, lootId);
    const ours = loot !== undefined && loot.claimMutationId === mutation.mutationId;
    // M4.10: an automatic claim (background mutation) fails quietly (`auto: true`).
    const auto = mutation.background === true;
    if (reason === 'already_claimed') {
      // Somebody else's transaction holds the loot key: the drop is gone for good.
      if (ours) removeLoot(ctx, lootId, 'evicted');
      bus.emit('loot.pickup_failed', {
        entity: mutation.entity,
        lootId,
        reason: LOOT_ERRORS.claimed,
        ...(auto ? { auto: true } : {}),
      });
      return;
    }
    if (ours) world.add(lootId, Loot, { ...loot, claimMutationId: null, claimAuto: false });
    if (auto && ours) {
      // Review security-1: never claim this drop automatically again for this player (no retry at
      // tick rate against a failing DB); the drop stays for a manual pickup.
      remember(autoFailed, mutation.entity, lootId);
      if (reason === 'conflict') remember(autoConflicts, mutation.entity, lootId);
    }
    bus.emit('loot.pickup_failed', {
      entity: mutation.entity,
      lootId,
      reason: LOOT_ERRORS.failed,
      ...(auto ? { auto: true } : {}),
    });
  });

  // A claim against an old bag failed because of the bag: with the fresh one the drop is as good as any.
  bus.on('inventory.reloaded', ({ entity }) => {
    for (const drop of autoConflicts.get(entity) ?? []) autoFailed.get(entity)?.delete(drop);
    autoConflicts.delete(entity);
  });

  bus.on('entity.destroyed', ({ entity }) => {
    lastHp.delete(entity);
    autoFullNotified.delete(entity);
    autoFailed.delete(entity);
    autoConflicts.delete(entity);
  });

  // M4.10: a drop that left the world is forgotten by every player's "bag full" and "failed" memory.
  bus.on('loot.removed', ({ entity }) => {
    for (const notified of autoFullNotified.values()) notified.delete(entity);
    for (const failed of autoFailed.values()) failed.delete(entity);
    for (const conflicts of autoConflicts.values()) conflicts.delete(entity);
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

  // M4.10 × M4.9 (merge review): a manual pickup deferred behind an automatic claim is a pickup
  // intent like an approach walk, so a later own intent (move, stop, steer, attack, sit, cast) or
  // death drops it too. Otherwise it would resume after the commit and override that intent (start
  // its own walk after a `move_to`) or fail loudly as `held` for a character who sat down meanwhile.
  const cancel = (entity: number): void => {
    if (!world.exists(entity)) return;
    if (world.has(entity, LootApproach)) world.remove(entity, LootApproach);
    if (world.has(entity, LootDeferred)) world.remove(entity, LootDeferred);
  };
  bus.on('movement.started', ({ entity }) => {
    if (world.exists(entity) && world.get(entity, MovePath)?.by === LOOT_MODULE_ID) return;
    cancel(entity);
  });
  bus.on('movement.stop_requested', ({ entity }) => cancel(entity));
  bus.on('movement.steer_intent', ({ entity }) => cancel(entity));
  bus.on('combat.auto_attack_started', ({ entity }) => cancel(entity));
  // M4.16: walking into the range of a skill is a new own walk, also before its first path.
  bus.on('skills.approach_started', ({ entity }) => cancel(entity));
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
  // M6.2 × M5/M4.10: waystone travel and a GM teleport stop the walk the same way. Without this the
  // walk would fail as `out_of_range` and a deferred pickup would start a walk that breaks the channel.
  bus.on('travel.started', ({ entity }) => cancel(entity));
  bus.on('gm.teleported', ({ entity }) => cancel(entity));
  bus.on('movement.teleported', ({ entity }) => cancel(entity)); // M4.17: `travel.jump`
  // M6: a conversation that opens stops the walk the same way; the player chose to talk.
  bus.on('npc.dialogue', ({ entity, first }) => {
    if (first) cancel(entity);
  });
  // M6.5: … or to open the chests beside a keeper.
  bus.on('npc.chest_opened', ({ entity, first }) => {
    if (first) cancel(entity);
  });
}
