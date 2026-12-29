import { activeCompanions } from '@ronnage/shared';
import type { EntityId, EventBus, SimContext } from '../../core';
import { registerHelper } from '../loot';
import { registerElsewhere } from '../npc';
import { partyOf } from '../party';
import { registerCompany } from './api';
import { fetcherOf } from './lead';
import { removeBody, setCompanionsState, walkWith, type CompanionsState } from './state';

/** Asleep nothing at all happens here: no state, no hook, no listener. */
export function subscribeCompanions(bus: EventBus, ctx: SimContext): void {
  const { world, clock, content } = ctx;
  const active = activeCompanions(content);
  const [companion] = Object.values(active?.companions ?? {});
  if (!active || !companion) return;
  const state: CompanionsState = {
    rules: active.rules,
    companion,
    walks: new Map(),
    friends: new Map(),
    pebbleAtMs: new Map(),
    given: new Map(),
    brings: new Map(),
  };
  setCompanionsState(world, state);
  // D1: a member who has left the game keeps his place in the bond, but he is no company; one whose connection is only lost still is.
  registerCompany(
    world,
    (characterId) => partyOf(world, characterId).filter(({ entity }) => entity !== null).length > 1,
  );
  registerHelper(world, (player) => fetcherOf(world, player));
  registerElsewhere(
    world,
    (entity, npcId) => npcId === companion.person.id && walkWith(state, entity) !== undefined,
  );

  const jumped = (entity: EntityId): void => {
    const walk = walkWith(state, entity);
    if (walk) walk.hasJumped = true;
  };
  // A `blink` is a step of a fight.
  bus.on('movement.teleported', ({ entity, reason }) => {
    if (reason !== 'blink') jumped(entity);
  });
  bus.on('gm.teleported', ({ entity }) => jumped(entity));
  bus.on('vitals.respawned', ({ entity }) => jumped(entity));

  if (active.rules.food) {
    const did = (entity: EntityId): void => {
      if (state.walks.size === 0) return;
      const walk = walkWith(state, entity);
      if (walk) walk.deedAtMs = clock.nowMs;
    };
    // A miss counts, being struck does not, nor what a poison or a fire of his does without him.
    bus.on('combat.attack_resolved', ({ src }) => did(src));
    bus.on('skills.cast_started', ({ entity }) => did(entity));
    bus.on('skills.used', ({ entity }) => did(entity));
  }

  bus.on('presence.player_left', ({ characterId, entity }) => {
    const walk = state.walks.get(characterId);
    if (walk) removeBody(ctx, walk);
    state.walks.delete(characterId);
    state.friends.delete(characterId);
    for (const [loot, owner] of state.brings) if (owner === entity) state.brings.delete(loot);
    // Pockets that are full again need no memory.
    for (const [id, atMs] of state.pebbleAtMs) {
      if (atMs <= clock.nowMs) state.pebbleAtMs.delete(id);
    }
    for (const [id, { bunAtMs, loafAtMs }] of state.given) {
      if (Math.max(bunAtMs, loafAtMs) <= clock.nowMs) state.given.delete(id);
    }
  });

  bus.on('loot.claimed', ({ entity, by, helper }) => {
    // A claim that failed is forgotten with the next one: somebody else may take the drop, or his friend by hand.
    if (helper === undefined) state.brings.delete(entity);
    else state.brings.set(entity, by);
  });
  bus.on('loot.picked_up', ({ entity, by }) => {
    const owner = state.brings.get(entity);
    if (owner === by) bus.emit('companions.brought', { owner, loot: entity });
  });
  bus.on('loot.removed', ({ entity }) => state.brings.delete(entity));
}
