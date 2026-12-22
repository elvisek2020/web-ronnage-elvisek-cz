import type { EventBus, SimContext } from '../../core';
import { standUp } from './standing';

/**
 * M4.8.md §5.3 stand-up rules (ADR 0025 §8). Synchronous handlers, so a seated character stands up
 * in the same tick, before that tick's systems (movement advance, steering, swings, regen):
 *
 * - own `combat.auto_attack_started` (an attack on a target in reach) → `action`;
 * - own `movement.started` and own `movement.steer_intent` → `action`: defence in depth only since
 *   M4.9, they cannot fire for a seated character any more (see below);
 * - `combat.attack_resolved` with the seated entity as `dst` (hit or miss) and `vitals.damaged`
 *   → `attacked`;
 * - `vitals.died` → `died` (defensive: the preceding `vitals.damaged` already stood it up);
 * - M7: own `skills.cast_started` and `skills.used` → `action`; `skills.hit` with the seated
 *   entity as `dst` (hit or miss) and `effects.applied` of a `debuff`/`dot` from another entity
 *   → `attacked`.
 *
 * M4.9 (ADR 0025 addendum "nejdřív vstát"): there IS a server-side "stand first" rule. `sitDown`
 * puts the `rest` holder into the `movement` `MoveHold` set, so every own movement intent of a
 * seated character (`move_to`, a new WASD intent and its heartbeats, the approach path of an attack
 * or a loot pickup) is refused with `held` and never stands it up; only `rest.sit {sit: false}`
 * (`command`), an attack in reach or a skill use (`action`), being attacked or dying do. A loot
 * pickup in range needs no movement and keeps the character seated (as in M4.8).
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
