import type { EntityId, EventBus, SimContext } from '../../core';
import { isEndless } from '../vitals';
import { EventMob } from './components';
import { addPoints, characterOf } from './contribution';
import { holdQueued, releaseHeld, rewardCommitted, rewardFailed } from './rewards';
import { mobGone, waveNumber } from './run';
import { flooredPoints, runsOf } from './state';

/**
 * Contribution, mob bookkeeping, reward delivery and presence (docs/milestones/M5.1.md §6.1.3):
 * `vitals.damaged`, `vitals.died`, `vitals.healed`, `spawn.mob_killed`, `entity.destroyed`,
 * `presence.player_entered` / `player_left`, `inventory.committed` / `inventory.mutation_failed`.
 * M4.19: bots of the server never contribute (contribution.ts).
 * M4.16: `skills.used` of an `ally` skill on another fighting player = support. R3: so is `skills.helped` of a branch.
 */
export function subscribeEvents(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  // Damage to an event mob by a player = points (the killing blow without overkill). HP a player
  // loses to an event mob becomes healable credit (`eventDamage`).
  bus.on('vitals.damaged', ({ entity, source, amount, hp }) => {
    for (const run of runsOf(world)) {
      if (run.phase !== 'running') continue;
      if (run.alive.has(entity)) {
        const before = run.lastHp.get(entity) ?? amount;
        run.lastHp.set(entity, hp);
        const character = characterOf(world, source);
        if (character === undefined || source === null) return;
        const effective = Math.max(0, Math.min(amount, before));
        // M4.16: the first hit on each mob counts extra, strong characters fell it with one blow.
        const key = `${entity}:${character}`;
        const first = effective > 0 && !run.firstHits.has(key);
        if (first) run.firstHits.add(key);
        const extra = first ? (run.plan.contribution.first_hit_points ?? 0) : 0;
        addPoints(ctx, run, source, character, effective + extra);
        return;
      }
      if (source === null || !run.alive.has(source)) continue;
      const victim = characterOf(world, entity);
      // M4.15: endless health (super mode) loses nothing, so there is nothing to heal back either.
      if (victim !== undefined && amount > 0 && !isEndless(world, entity)) {
        run.eventDamage.set(victim, (run.eventDamage.get(victim) ?? 0) + amount);
      }
      return;
    }
  });

  // A dead character's lost HP is not healable any more (respawn refills it).
  bus.on('vitals.died', ({ entity }) => {
    const character = characterOf(world, entity);
    if (character === undefined) return;
    for (const run of runsOf(world)) run.eventDamage.delete(character);
  });

  // Healing by a player on a player (self-heals included) earns points only for HP that player
  // lost to event mobs of a run, each lost HP once.
  bus.on('vitals.healed', ({ entity, source, amount }) => {
    let left = amount;
    for (const run of runsOf(world)) {
      if (run.phase !== 'running') continue;
      if (run.alive.has(entity)) {
        run.lastHp.set(entity, (run.lastHp.get(entity) ?? 0) + amount);
        return;
      }
      const healer = characterOf(world, source);
      const patient = characterOf(world, entity);
      if (source === null || healer === undefined || patient === undefined) return;
      const owed = run.eventDamage.get(patient) ?? 0;
      const credited = Math.min(left, owed);
      if (credited <= 0) continue;
      left -= credited;
      if (owed - credited > 0) run.eventDamage.set(patient, owed - credited);
      else run.eventDamage.delete(patient);
      const weight = run.plan.contribution.heal_weight;
      if (weight > 0) addPoints(ctx, run, source, healer, credited * weight);
    }
  });

  // M4.16: helping somebody who fights counts even when no health was lost (buffs, a strong group),
  // once per helper, patient and wave.
  const support = (entity: EntityId, target: EntityId): void => {
    if (entity === target) return;
    const helper = characterOf(world, entity);
    const patient = characterOf(world, target);
    if (helper === undefined || patient === undefined) return;
    for (const run of runsOf(world)) {
      const points = run.plan.contribution.support_points ?? 0;
      if (run.phase !== 'running' || points <= 0) continue;
      if (flooredPoints(run.points.get(patient) ?? 0) <= 0) continue;
      const key = `${waveNumber(run)}:${helper}:${patient}`;
      if (run.support.has(key)) continue;
      run.support.add(key);
      addPoints(ctx, run, entity, helper, points);
    }
  };
  bus.on('skills.used', ({ entity, skillId, target }) => {
    const { skills } = ctx.content;
    if (Object.hasOwn(skills, skillId) && skills[skillId]?.target === 'ally')
      support(entity, target);
  });
  // R3: a shield, a ward or a light around the helper takes the place of a skill on one friend, so it counts the same.
  bus.on('skills.helped', ({ src, dst }) => support(src, dst));

  bus.on('spawn.mob_killed', ({ entity }) => {
    const info = world.exists(entity) ? world.get(entity, EventMob) : undefined;
    const run = runsOf(world).find(({ runId }) => runId === info?.runId);
    if (run) mobGone(ctx, run, entity, 'killed');
  });

  bus.on('entity.destroyed', ({ entity }) => {
    const run = runsOf(world).find(({ alive }) => alive.has(entity));
    if (run) mobGone(ctx, run, entity, 'removed');
  });

  bus.on('presence.player_entered', ({ characterId }) => {
    releaseHeld(ctx, characterId);
  });

  bus.on('presence.player_left', ({ characterId }) => {
    holdQueued(ctx, characterId);
  });

  bus.on('inventory.committed', ({ mutation }) => {
    if (mutation.eventReward) rewardCommitted(ctx, mutation);
  });

  bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    if (mutation.eventReward) rewardFailed(ctx, mutation, reason);
  });
}
