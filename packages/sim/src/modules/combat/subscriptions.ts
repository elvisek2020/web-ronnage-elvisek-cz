import type { EventBus, SimContext } from '../../core';
import { MovePath } from '../movement';
import { registerFightSource } from '../vitals';
import { COMBAT_MODULE_ID, isAttackOn, stopAutoAttack } from './api';
import { AutoAttack, Target } from './components';

/**
 * Cancel rules of M3.md §5.4: an own path (`movement.started` with `MovePath.by !== 'combat'`, no dash),
 * `movement.stop` or (M4.6) every new keyboard steering intent (`movement.steer_intent`) ends the
 * auto-attack (`command`); deaths end the dead entity's attack
 * (`attacker_died`) and every attack on it (`target_died`); a destroyed target ends attacks on it
 * (`target_lost`) and clears Targets silently. A running attack keeps both sides in the fight (`isFightOver` of `vitals`).
 */
export function subscribeCombat(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  registerFightSource(world, isAttackOn);

  bus.on('movement.started', ({ entity }) => {
    if (!world.exists(entity) || !world.has(entity, AutoAttack)) return;
    const path = world.get(entity, MovePath);
    // R2.1: a dash belongs to a skill, it is no wish to walk away.
    if (path?.by === COMBAT_MODULE_ID || path?.dash === true) return;
    stopAutoAttack(ctx, entity, 'command');
  });

  // M4.6 (ADR 0022): steering is an own move intent, like a clicked path. Every new intent
  // (also a new direction while already steering), not only the start (review fix security-1).
  bus.on('movement.steer_intent', ({ entity }) => {
    if (!world.exists(entity) || !world.has(entity, AutoAttack)) return;
    stopAutoAttack(ctx, entity, 'command');
  });

  // `movement.stop_requested`, not `movement.stopped`: a swinging attacker stands (no MovePath),
  // so an explicit stop emits no `stopped` but must still end the auto-attack.
  bus.on('movement.stop_requested', ({ entity }) => {
    if (!world.exists(entity) || !world.has(entity, AutoAttack)) return;
    stopAutoAttack(ctx, entity, 'command');
  });

  bus.on('vitals.died', ({ entity }) => {
    if (world.exists(entity) && world.has(entity, AutoAttack)) {
      stopAutoAttack(ctx, entity, 'attacker_died');
    }
    for (const attacker of world.query(AutoAttack)) {
      if (world.get(attacker, AutoAttack)?.target === entity) {
        stopAutoAttack(ctx, attacker, 'target_died');
      }
    }
  });

  bus.on('entity.destroyed', ({ entity }) => {
    for (const attacker of world.query(AutoAttack)) {
      if (world.get(attacker, AutoAttack)?.target === entity) {
        stopAutoAttack(ctx, attacker, 'target_lost');
      }
    }
    for (const selector of world.query(Target)) {
      if (world.get(selector, Target)?.entity === entity) world.remove(selector, Target);
    }
  });
}
