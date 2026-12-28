import type { EntityId, EventBus, SimContext } from '../../core';
import { mayMeet } from '../aoi';
import { isStaggered } from '../effects';
import { InZone, Position } from '../spatial';
import { attackAfterCast, castingOf } from '../skills';
import { isSameBand, Mob, mobTemplateOf } from '../spawn';
import { isAlive } from '../vitals';
import { Brain, SkillRest } from './components';
import {
  distance,
  engage,
  shouldEvade,
  shouldScare,
  startEvade,
  startScare,
  withAttacker,
  withoutAttacker,
  writeBrain,
} from './helpers';

/**
 * M3.md §5.6: a spawned mob gets a Brain (staggered think time, first stroll after a random
 * pause); an idle mob that is hit fights back (passive and aggressive alike). Death and the end of
 * an auto-attack are picked up by the next think.
 *
 * M7 (M7.md §6.3), M4.13 (M4.13.md §2.3, ADR 0046): every hit is remembered (`provokedAtMs`); a hit
 * on a mob at full health starts a new fight (`scared` cleared); a hit engages an idle mob and an
 * ordinary returning one near its home, and a scared mob turns back to its last attacker; a hit that
 * leaves a mob with `ai.flee` at or below `hp_pct` scares it once per fight. A hit on a mob with
 * `ai.pack_call` makes idle living mobs of its band (R2.2; without one of the same template) within `radius_m` attack the source
 * (ascending id); `skills.taunted` switches the mob's fight to the taunter (it ends a scare); a
 * `debuff` or `dot` applied by another entity engages an idle or returning mob like a hit.
 *
 * M4.13: an own swing is remembered (`struckAtMs`); a chase that ends because no way leads to a much
 * weaker enemy makes the mob evade (`shouldEvade`).
 *
 * M6.4: the last attackers beside the current enemy are remembered (`others`), the next enemy is one of them when that one falls;
 * a player who died is forgotten in the same moment, however fast they respawn.
 */
export function subscribeAi(bus: EventBus, ctx: SimContext): void {
  const { world, clock, rng, content } = ctx;
  const rules = content.balance.ai;

  bus.on('spawn.mob_spawned', ({ entity, x, z }) => {
    const now = clock.nowMs;
    const nextThinkMs = now + rng.int(0, rules.think_interval_ms - 1);
    const nextWanderMs = now + rng.float(rules.wander_pause_s.min, rules.wander_pause_s.max) * 1000;
    world.add(entity, Brain, {
      state: 'idle',
      homeX: x,
      homeZ: z,
      nextThinkMs,
      nextWanderMs,
      enemy: null,
      fleeUntilMs: 0,
      scared: false,
      provokedAtMs: Number.NEGATIVE_INFINITY,
      struckAtMs: Number.NEGATIVE_INFINITY,
      evading: false,
      others: [],
    });
  });

  bus.on('combat.attack_resolved', ({ src }) => {
    const brain = world.get(src, Brain);
    if (brain) writeBrain(ctx, src, { ...brain, struckAtMs: clock.nowMs });
  });

  bus.on('combat.auto_attack_stopped', ({ entity, target, unreachable }) => {
    if (unreachable !== true) return;
    const brain = world.get(entity, Brain);
    const template = mobTemplateOf(world, content, entity);
    if (!brain || brain.state !== 'engaged' || !template) return;
    if (!shouldEvade(ctx, brain, template, target)) return;
    writeBrain(ctx, entity, startEvade(ctx, entity, brain, template));
  });

  bus.on('vitals.damaged', ({ entity, source, amount, hp, maxHp }) => {
    const before = world.get(entity, Brain);
    // The killing hit: the mob is about to die, no point in starting a fight.
    if (!before || hp <= 0 || !isAlive(world, entity)) return;
    const template = mobTemplateOf(world, content, entity);
    if (!template) return;
    const attacker = source !== null && source !== entity && isAlive(world, source) ? source : null;
    // M4.13: the bookkeeping of the fight comes first, the decisions below read it.
    const fresh = hp + amount >= maxHp;
    if (attacker !== null || (fresh && before.scared)) {
      writeBrain(ctx, entity, {
        ...before,
        scared: fresh ? false : before.scared,
        struckAtMs: fresh ? clock.nowMs : before.struckAtMs,
        provokedAtMs: attacker !== null ? clock.nowMs : before.provokedAtMs,
        // A scared mob turns back to whoever hit it last.
        enemy: attacker !== null && before.state === 'fleeing' ? attacker : before.enemy,
        // M6.4: who stays when the enemy falls.
        others:
          attacker !== null && attacker !== before.enemy
            ? withAttacker(before.others, attacker, clock.nowMs)
            : before.others,
      });
    }
    if (attacker !== null) engage(ctx, entity, attacker, ['idle', 'returning']);
    // The scare comes after the fight-back, so a first big hit can engage and scare at once.
    const brain = world.require(entity, Brain);
    if (brain.state !== 'idle' && brain.state !== 'engaged') return;
    // R2.1: nobody runs away from his own cast or staggered; the next think after it looks again.
    if (castingOf(world, entity) || isStaggered(world, entity)) return;
    if (!shouldScare(ctx, entity, brain, template)) return;
    writeBrain(ctx, entity, startScare(ctx, entity, brain, template, attacker ?? brain.enemy));
  });

  // M6.4: who fell is forgotten at once: one who wakes in town before the next think is no enemy any more.
  bus.on('vitals.died', ({ entity }) => {
    if (world.has(entity, Mob)) return;
    for (const mob of world.query(Mob, Brain)) {
      const brain = world.require(mob, Brain);
      const others = withoutAttacker(brain.others, entity);
      if (brain.enemy !== entity && others.length === brain.others.length) continue;
      writeBrain(ctx, mob, {
        ...brain,
        enemy: brain.enemy === entity ? null : brain.enemy,
        others,
      });
    }
  });

  // R2.2: `ai.skill_gap_s` runs from the end of a skill, also of one that was broken.
  const rest = ({ entity }: { entity: EntityId }): void => {
    const gapS = mobTemplateOf(world, content, entity)?.ai.skill_gap_s;
    if (gapS !== undefined) world.add(entity, SkillRest, { untilMs: clock.nowMs + gapS * 1000 });
  };
  bus.on('skills.used', rest);
  bus.on('skills.cast_ended', rest);

  // M7: pack call - the hit mob alerts idle mates (also on the killing hit).
  bus.on('vitals.damaged', ({ entity, source }) => {
    if (source === null || !isAlive(world, source)) return;
    const template = mobTemplateOf(world, content, entity);
    const call = template?.ai.pack_call;
    if (!template || !call) return;
    const position = world.get(entity, Position);
    const zoneId = world.get(entity, InZone)?.zoneId;
    if (!position || zoneId === undefined) return;
    for (const other of world.query(Mob, Brain, Position, InZone)) {
      if (other === entity || world.get(other, InZone)?.zoneId !== zoneId) continue;
      const p = world.require(other, Position);
      if (distance(position.x, position.z, p.x, p.z) > call.radius_m) continue;
      const mate = mobTemplateOf(world, content, other);
      if (!mate || !isSameBand(template, mate) || !mayMeet(world, other, source)) continue;
      engage(ctx, other, source, ['idle']);
    }
  });

  bus.on('skills.taunted', ({ src, mob }) => {
    // R2.1: only an `interrupt` breaks a cast. Whoever taunts in the middle of one is the enemy after it.
    const brain = world.get(mob, Brain);
    if (brain?.state === 'engaged' && attackAfterCast(ctx, mob, src)) {
      writeBrain(ctx, mob, { ...brain, enemy: src });
      return;
    }
    engage(ctx, mob, src, ['idle', 'engaged', 'returning', 'fleeing']);
  });

  bus.on('effects.applied', ({ entity, source, kind }) => {
    if (kind !== 'debuff' && kind !== 'dot') return;
    if (source === null || source === entity) return;
    if (!mobTemplateOf(world, content, entity)) return;
    engage(ctx, entity, source, ['idle', 'returning']);
  });
}
