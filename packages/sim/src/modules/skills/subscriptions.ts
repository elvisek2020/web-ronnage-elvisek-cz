import type { EntityId, EventBus, SimContext } from '../../core';
import { cancelCast, knownSkillsOf } from './api';
import { Casting } from './components';

/**
 * M7.md §6.1.4: interrupts of a running cast and `skills.learned`.
 *
 * - own `movement.started`, `movement.steer_intent`, `movement.stop_requested` and
 *   `combat.auto_attack_started` → `moved` (useSkill stops the attack, the path and steering
 *   BEFORE adding `Casting`, so those stops never interrupt the cast they make room for);
 * - own `combat.target_cleared` → the cast keeps running, but `Casting.resumeAttack` is dropped
 *   (no auto-attack restarts after it completes);
 * - `vitals.died` of the caster → `died`, of a cast's target → `target_lost`;
 *   `entity.destroyed` of a cast's target → `target_lost`;
 * - `vitals.damaged` of the caster → `damaged` only with `balance.skills.interrupt_on_damage`;
 * - `progression.leveled_up` → `skills.learned {entity, skillIds, level}` with the skills known
 *   now but not at `previousLevel` (no event when none).
 */
export function subscribeSkills(bus: EventBus, ctx: SimContext): void {
  const { world, content } = ctx;

  const interruptOwn = (entity: EntityId): void => {
    if (world.exists(entity) && world.has(entity, Casting)) cancelCast(ctx, entity, 'moved');
  };
  const interruptAimedAt = (target: EntityId): void => {
    for (const caster of world.query(Casting)) {
      const casting = world.get(caster, Casting);
      if (casting && casting.target === target && caster !== target) {
        cancelCast(ctx, caster, 'target_lost');
      }
    }
  };

  bus.on('movement.started', ({ entity }) => interruptOwn(entity));
  bus.on('movement.steer_intent', ({ entity }) => interruptOwn(entity));
  bus.on('movement.stop_requested', ({ entity }) => interruptOwn(entity));
  bus.on('combat.auto_attack_started', ({ entity }) => interruptOwn(entity));
  // A cleared selection (Esc, takeover, combat-logout linger) cancels the pending resume of the
  // auto-attack the cast stopped; the cast itself keeps running.
  bus.on('combat.target_cleared', ({ entity }) => {
    const casting = world.exists(entity) ? world.get(entity, Casting) : undefined;
    if (casting && casting.resumeAttack !== null) {
      world.add(entity, Casting, { ...casting, resumeAttack: null });
    }
  });

  bus.on('vitals.died', ({ entity }) => {
    if (world.exists(entity) && world.has(entity, Casting)) cancelCast(ctx, entity, 'died');
    interruptAimedAt(entity);
  });
  bus.on('entity.destroyed', ({ entity }) => interruptAimedAt(entity));

  bus.on('vitals.damaged', ({ entity }) => {
    if (!content.balance.skills.interrupt_on_damage) return;
    if (world.exists(entity) && world.has(entity, Casting)) cancelCast(ctx, entity, 'damaged');
  });

  bus.on('progression.leveled_up', ({ entity, level, previousLevel }) => {
    const now = knownSkillsOf(ctx, entity);
    const before = new Set(
      now.filter((id) => (content.skills[id]?.level_required ?? Infinity) <= previousLevel),
    );
    const skillIds = now.filter((id) => !before.has(id));
    if (skillIds.length > 0) bus.emit('skills.learned', { entity, skillIds, level });
  });
}
