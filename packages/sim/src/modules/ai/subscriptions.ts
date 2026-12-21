import type { EventBus, SimContext } from '../../core';
import { startAutoAttack } from '../combat';
import { mobTemplateOf } from '../spawn';
import { isAlive } from '../vitals';
import { Brain } from './components';
import { haltWander } from './helpers';

/**
 * M3.md §5.6: a spawned mob gets a Brain (staggered think time, first stroll after a random
 * pause); an idle mob that is hit fights back (passive and aggressive alike). Death and the end of
 * an auto-attack are picked up by the next think.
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
    world.add(entity, Brain, { ...brain, state: 'engaged', enemy: source });
  });
}
