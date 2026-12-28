import type { EntityId, EventBus, SimContext, World } from '../../core';
import { placesBetween } from '../branches';
import { MovePath } from '../movement';
import { GroundMark } from '../marks';
import { Faction, isAlive, registerBlowSwallower, registerFightSource } from '../vitals';
import { knownSkillsOf } from './api';
import { endApproach } from './approach';
import { attackAfterCast, cancelCast, loseCastTarget, startCooldown } from './casts';
import { Casting, SkillApproach, SkillCooldowns, SkillMemory } from './components';
import { countHeld, passWound, putOut, renewOnFall, staggerBreaker, swallowBlow } from './deeper';
import { readySkills, skillAt } from './kit';
import { msOf } from './math';
import { rememberAbsorbed } from './memory';
import { subscribeStepAside } from './step-aside';
import { SKILLS_MODULE_ID } from './types';

/**
 * Fight source of `vitals`: a cast (with the auto-attack it goes back to) or a walk into range that an enemy aims at
 * `entity`, or `entity` at a living enemy. Heals and buffs for a friend are no fight.
 */
function isCastOn(world: World, entity: EntityId): boolean {
  const hostile = (a: EntityId, b: EntityId): boolean =>
    isAlive(world, a) &&
    isAlive(world, b) &&
    world.get(a, Faction)?.id !== world.get(b, Faction)?.id;
  const aims = (caster: EntityId): (EntityId | null | undefined)[] => {
    const casting = world.get(caster, Casting);
    return [casting?.target, casting?.resumeAttack, world.get(caster, SkillApproach)?.target];
  };
  if (aims(entity).some((aim) => aim != null && hostile(entity, aim))) return true;
  return world
    .query(Casting)
    .some((caster) => aims(caster).includes(entity) && hostile(caster, entity));
}

/**
 * M7.md §6.1.4: interrupts of a running cast and `skills.learned`.
 *
 * - own `movement.started`, `movement.steer_intent`, `movement.stop_requested` and
 *   `combat.auto_attack_started` → `moved` (useSkill stops the attack, the path and steering
 *   BEFORE adding `Casting`, so those stops never interrupt the cast they make room for);
 * - own `combat.target_cleared` → the cast keeps running, but `Casting.resumeAttack` is dropped
 *   (no auto-attack restarts after it completes);
 * - `vitals.died` of the caster → `died`, of a cast's target → `target_lost`;
 *   `entity.destroyed` of a cast's target → `target_lost`; R2.1: not for a mark on the ground, it needs no target;
 * - `vitals.damaged` of the caster → `damaged` only with `balance.skills.interrupt_on_damage`;
 * - `progression.leveled_up` → `skills.learned {entity, skillIds, level}` with the skills known
 *   now but not at `previousLevel` (no event when none).
 *
 * M4.16: a walk into range (`SkillApproach`) ends silently (`cancelled`) on every other own intent
 * (another path, steering, stop, an attack, another or no selected target, sitting down, waystone
 * travel, using a quest object, talking), a teleport, death and when its target dies or is gone.
 * Another accepted skill ends it in `useSkill`.
 */
export function subscribeSkills(bus: EventBus, ctx: SimContext): void {
  const { world, content, clock } = ctx;
  registerFightSource(world, isCastOn);
  subscribeStepAside(bus, ctx);

  const interruptOwn = (entity: EntityId): void => {
    if (world.exists(entity) && world.has(entity, Casting)) cancelCast(ctx, entity, 'moved');
  };
  const interruptAimedAt = (target: EntityId): void => {
    for (const caster of world.query(Casting)) {
      const casting = world.get(caster, Casting);
      if (!casting) continue;
      // R2.1: a mark lies where it lies, somebody else may stand in it. The dead one is no enemy when he is back.
      if (casting.resumeAttack === target) attackAfterCast(ctx, caster, null);
      if (casting.target === target && caster !== target && casting.mark === undefined) {
        loseCastTarget(ctx, caster, 'target_lost');
      }
    }
  };

  const dropWalk = ({ entity }: { entity: EntityId }): void => {
    endApproach(ctx, entity, 'cancelled');
  };
  const dropWalksTo = (target: EntityId): void => {
    for (const walker of world.query(SkillApproach)) {
      if (world.get(walker, SkillApproach)?.target === target) dropWalk({ entity: walker });
    }
  };

  bus.on('movement.started', ({ entity }) => interruptOwn(entity));
  bus.on('movement.steer_intent', ({ entity }) => interruptOwn(entity));
  bus.on('movement.stop_requested', ({ entity }) => interruptOwn(entity));
  bus.on('combat.auto_attack_started', ({ entity }) => interruptOwn(entity));
  // A cleared selection (Esc, takeover, combat-logout linger) cancels the pending resume of the
  // auto-attack the cast stopped; the cast itself keeps running.
  bus.on('combat.target_cleared', ({ entity }) => {
    attackAfterCast(ctx, entity, null);
  });

  bus.on('vitals.died', ({ entity }) => {
    if (world.exists(entity) && world.has(entity, Casting)) cancelCast(ctx, entity, 'died');
    interruptAimedAt(entity);
    dropWalk({ entity });
    dropWalksTo(entity);
  });
  bus.on('entity.destroyed', ({ entity }) => {
    interruptAimedAt(entity);
    dropWalksTo(entity);
  });

  bus.on('movement.started', ({ entity }) => {
    if (world.exists(entity) && world.get(entity, MovePath)?.by === SKILLS_MODULE_ID) return;
    dropWalk({ entity });
  });
  bus.on('movement.steer_intent', dropWalk);
  bus.on('movement.stop_requested', dropWalk);
  bus.on('combat.auto_attack_started', dropWalk);
  bus.on('combat.target_cleared', dropWalk);
  bus.on('combat.target_selected', ({ entity, target }) => {
    if (world.get(entity, SkillApproach)?.target !== target) dropWalk({ entity });
  });
  bus.on('rest.sit_changed', ({ entity, sitting }) => {
    if (sitting) dropWalk({ entity });
  });
  bus.on('travel.started', dropWalk);
  bus.on('quests.use_started', dropWalk);
  bus.on('npc.dialogue', ({ entity, first }) => {
    if (first) dropWalk({ entity });
  });
  // M6.5
  bus.on('npc.chest_opened', ({ entity, first }) => {
    if (first) dropWalk({ entity });
  });
  bus.on('movement.teleported', dropWalk);
  bus.on('gm.teleported', dropWalk);

  // R3: what makes a blow of a branch harder, a wound that gives its buttons back, and other buttons.
  bus.on('vitals.damaged', ({ entity, absorbed }) => {
    if (absorbed !== undefined) rememberAbsorbed(ctx, entity, absorbed);
  });
  bus.on('vitals.died', ({ entity }) => {
    world.remove(entity, SkillMemory);
  });
  bus.on('effects.bearer_down', ({ source, skillId, index }) => {
    const wound = content.skills[skillId]?.effects[index];
    if (source === null || wound?.kind !== 'dot' || !wound.on_end) return;
    readySkills(ctx, source, wound.on_end.ready);
  });

  // P6 (deeper.ts): what the ranks IV to VI listen to. Silent for everybody else.
  registerBlowSwallower(world, (target) => swallowBlow(ctx, target));
  bus.on('vitals.damaged', ({ entity, absorbed, shield }) => {
    if (shield && absorbed !== undefined) countHeld(ctx, entity, shield, absorbed);
  });
  bus.on('vitals.shield_broken', ({ from, by }) => {
    if (by !== null) staggerBreaker(ctx, from, by);
  });
  bus.on('effects.bearer_fell', ({ entity, source, skillId, index }) => {
    if (source !== null) passWound(ctx, entity, source, skillId, index);
  });
  bus.on('vitals.died', ({ entity }) => renewOnFall(ctx, entity));
  bus.on('marks.ended', ({ mark, result }) => {
    if (result === 'cancelled' && world.has(mark, GroundMark)) putOut(ctx, mark);
  });

  bus.on('branches.changed', ({ entity, cause, before, now }) => {
    const places = placesBetween(ctx, entity, before, now);
    // The walk was for the skill that lay there.
    if (places.includes(world.get(entity, SkillApproach)?.skillId ?? '')) dropWalk({ entity });
    // A lent answer leaves the cooldown of the button as it is; an own one is no way around it.
    if (places.length === 0 || (cause !== 'choose' && cause !== 'learn')) return;
    for (const place of places) {
      const skill = skillAt(ctx, entity, place);
      const readyAtMs = world.get(entity, SkillCooldowns)?.bySkill[place]?.readyAtMs ?? 0;
      // One that runs longer stays.
      if (!skill || readyAtMs > clock.nowMs + msOf(skill.cooldown_s)) continue;
      startCooldown(ctx, entity, skill, place);
    }
    bus.emit('skills.readied', { entity, skillIds: places });
  });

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
