import type { EventBus, SimContext } from '../../core';
import { standUp } from './standing';

/**
 * M4.8.md §5.3 stand-up rules (ADR 0025 §8). Synchronous handlers, so a seated character stands up
 * in the same tick, before that tick's systems (movement advance, steering, swings, regen):
 *
 * - own `movement.started` (a clicked path or a combat approach path), own
 *   `movement.steer_intent` (a new WASD intent, never a heartbeat) and own
 *   `combat.auto_attack_started` → `action`;
 * - `combat.attack_resolved` with the seated entity as `dst` (hit or miss) and `vitals.damaged`
 *   → `attacked`;
 * - `vitals.died` → `died` (defensive: the preceding `vitals.damaged` already stood it up);
 * - M7: own `skills.cast_started` and `skills.used` → `action`; `skills.hit` with the seated
 *   entity as `dst` (hit or miss) and `effects.applied` of a `debuff`/`dot` from another entity
 *   → `attacked`.
 *
 * There is no server-side "stand first" step: a refused move leaves the character seated.
 * `standUp` is a no-op for standing entities, so each change emits exactly one `rest.sit_changed`.
 */
export function subscribeRest(bus: EventBus, ctx: SimContext): void {
  bus.on('movement.started', ({ entity }) => {
    standUp(ctx, entity, 'action');
  });
  bus.on('movement.steer_intent', ({ entity }) => {
    standUp(ctx, entity, 'action');
  });
  bus.on('combat.auto_attack_started', ({ entity }) => {
    standUp(ctx, entity, 'action');
  });
  bus.on('combat.attack_resolved', ({ dst }) => {
    standUp(ctx, dst, 'attacked');
  });
  bus.on('vitals.damaged', ({ entity }) => {
    standUp(ctx, entity, 'attacked');
  });
  bus.on('vitals.died', ({ entity }) => {
    standUp(ctx, entity, 'died');
  });
  // M7 (M7.md §6.3).
  bus.on('skills.cast_started', ({ entity }) => {
    standUp(ctx, entity, 'action');
  });
  bus.on('skills.used', ({ entity }) => {
    standUp(ctx, entity, 'action');
  });
  bus.on('skills.hit', ({ dst }) => {
    standUp(ctx, dst, 'attacked');
  });
  bus.on('effects.applied', ({ entity, source, kind }) => {
    if ((kind === 'debuff' || kind === 'dot') && source !== entity) {
      standUp(ctx, entity, 'attacked');
    }
  });
}
