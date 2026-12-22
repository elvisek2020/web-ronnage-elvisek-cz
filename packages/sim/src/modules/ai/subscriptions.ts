import type { EventBus, SimContext } from '../../core';
import { startAutoAttack } from '../combat';
import { InZone, Position } from '../spatial';
import { Mob, mobTemplateOf } from '../spawn';
import { isAlive } from '../vitals';
import { Brain } from './components';
import { distance, engage, haltWander, shouldFlee, startFlee, writeBrain } from './helpers';

/**
 * M3.md §5.6: a spawned mob gets a Brain (staggered think time, first stroll after a random
 * pause); an idle mob that is hit fights back (passive and aggressive alike). Death and the end of
 * an auto-attack are picked up by the next think.
 *
 * M7 (M7.md §6.3): a hit that leaves a mob with `ai.flee` at or below `hp_pct` makes it flee; a hit
 * on a mob with `ai.pack_call` makes idle living mobs of the same template within `radius_m` attack
 * the source (ascending id); `skills.taunted` switches the mob's fight to the taunter; a `debuff` or
 * `dot` applied by another entity engages an idle mob like a hit. A fleeing mob ignores all of it.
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
    });
  });

  bus.on('vitals.damaged', ({ entity, source, hp }) => {
    const brain = world.get(entity, Brain);
    if (!brain || brain.state !== 'idle') return;
    // The killing hit: the mob is about to die, no point in starting a fight.
    if (hp <= 0 || !isAlive(world, entity)) return;
    if (source === null || !isAlive(world, source)) return;
    if (!mobTemplateOf(world, content, entity)) return;
    const result = startAutoAttack(ctx, entity, source);
    if (!result.ok) return;
    haltWander(ctx, entity);
    writeBrain(ctx, entity, { ...brain, state: 'engaged', enemy: source });
  });

  // M7: flee at low HP (after the fight-back above, so a first hit can engage and flee at once).
  bus.on('vitals.damaged', ({ entity, source, hp }) => {
    if (hp <= 0) return;
    const brain = world.get(entity, Brain);
    if (!brain || (brain.state !== 'idle' && brain.state !== 'engaged')) return;
    const template = mobTemplateOf(world, content, entity);
    if (!template || !shouldFlee(ctx, entity, template)) return;
    const from = source !== null && world.exists(source) ? world.get(source, Position) : undefined;
    writeBrain(ctx, entity, startFlee(ctx, entity, brain, template, from ?? null));
  });

  // M7: pack call - the hit mob alerts idle mates of the same template (also on the killing hit).
  bus.on('vitals.damaged', ({ entity, source }) => {
    if (source === null || !isAlive(world, source)) return;
    const template = mobTemplateOf(world, content, entity);
    const call = template?.ai.pack_call;
    if (!template || !call) return;
    const position = world.get(entity, Position);
    const zoneId = world.get(entity, InZone)?.zoneId;
    if (!position || zoneId === undefined) return;
    for (const other of world.query(Mob, Brain, Position, InZone)) {
      if (other === entity || world.get(other, Mob)?.templateId !== template.id) continue;
      if (world.get(other, InZone)?.zoneId !== zoneId) continue;
      const p = world.require(other, Position);
      if (distance(position.x, position.z, p.x, p.z) > call.radius_m) continue;
      engage(ctx, other, source, true);
    }
  });

  bus.on('skills.taunted', ({ src, mob }) => {
    engage(ctx, mob, src, false);
  });

  bus.on('effects.applied', ({ entity, source, kind }) => {
    if (kind !== 'debuff' && kind !== 'dot') return;
    if (source === null || source === entity) return;
    if (!mobTemplateOf(world, content, entity)) return;
    engage(ctx, entity, source, true);
  });
}
