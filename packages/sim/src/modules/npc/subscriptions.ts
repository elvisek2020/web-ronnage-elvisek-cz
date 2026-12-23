import type { EntityId, EventBus, SimContext } from '../../core';
import { MovePath } from '../movement';
import { isEndless } from '../vitals';
import { closeSession, dropApproach } from './helpers';
import { NPC_MODULE_ID } from './types';

/**
 * M6.md §9.1. What ends a conversation (`npc.closed`, synchronous):
 * - a hit on the character, also a miss, or a hostile effect → `attacked` (a killing hit → `died`),
 *   unless the character cannot be hurt (staff test mode of M4.15);
 * - an own auto-attack, an own skill on an enemy (also the walk to it), waystone travel → `action`; death → `died`.
 *   Equipping, a potion, sitting, a skill on itself and chatting keep it; walking away ends it
 *   through `npc.leash`.
 *
 * What ends a walk to an NPC silently: the same own intents as a loot approach (another path, a stop,
 * steering, an attack, a cast, sitting down, travel, a teleport) and death.
 */
export function subscribeNpc(bus: EventBus, ctx: SimContext): void {
  const { world, content } = ctx;
  const attacked = (entity: EntityId) => {
    if (!isEndless(world, entity)) closeSession(ctx, entity, 'attacked');
  };
  const action = (entity: EntityId) => closeSession(ctx, entity, 'action');
  const drop = (entity: EntityId) => dropApproach(ctx, entity);
  const skillAction = (entity: EntityId, skillId: string): void => {
    if (Object.hasOwn(content.skills, skillId) && content.skills[skillId]?.target === 'enemy') {
      action(entity);
    }
  };

  bus.on('combat.attack_resolved', ({ dst, killed }) => {
    if (!killed) attacked(dst);
  });
  bus.on('skills.hit', ({ dst, killed }) => {
    if (!killed) attacked(dst);
  });
  bus.on('vitals.damaged', ({ entity, hp }) => {
    if (hp > 0) attacked(entity);
  });
  bus.on('effects.applied', ({ entity, source, kind }) => {
    if ((kind === 'debuff' || kind === 'dot') && source !== entity) attacked(entity);
  });
  bus.on('skills.used', ({ entity, skillId }) => skillAction(entity, skillId));
  bus.on('skills.cast_started', ({ entity, skillId }) => {
    drop(entity);
    skillAction(entity, skillId);
  });
  bus.on('combat.auto_attack_started', ({ entity }) => {
    drop(entity);
    action(entity);
  });
  bus.on('skills.approach_started', ({ entity }) => {
    drop(entity);
    action(entity);
  });
  bus.on('travel.started', ({ entity }) => {
    drop(entity);
    action(entity);
  });
  bus.on('vitals.died', ({ entity }) => {
    drop(entity);
    closeSession(ctx, entity, 'died');
  });

  bus.on('movement.started', ({ entity }) => {
    if (world.exists(entity) && world.get(entity, MovePath)?.by === NPC_MODULE_ID) return;
    drop(entity);
  });
  bus.on('movement.stop_requested', ({ entity }) => drop(entity));
  bus.on('movement.steer_intent', ({ entity }) => drop(entity));
  bus.on('rest.sit_changed', ({ entity, sitting }) => {
    if (sitting) drop(entity);
  });
  bus.on('gm.teleported', ({ entity }) => drop(entity));
  bus.on('movement.teleported', ({ entity }) => drop(entity)); // M4.17: `travel.jump`
}
