import type { EntityId, EventBus, SimContext } from '../../core';
import { Player } from '../presence';
import { isEndless } from '../vitals';
import { EventMob } from './components';
import { holdQueued, releaseHeld, rewardCommitted, rewardFailed, rewardWhoOf } from './rewards';
import { mobGone, waveNumber } from './run';
import { eventsStateOf, flooredPoints, type Run } from './state';

/**
 * Contribution, mob bookkeeping, reward delivery and presence (docs/milestones/M5.1.md §6.1.3):
 * `vitals.damaged`, `vitals.died`, `vitals.healed`, `spawn.mob_killed`, `entity.destroyed`,
 * `presence.player_entered` / `player_left`, `inventory.committed` / `inventory.mutation_failed`.
 * M4.19: bots of the server never contribute.
 * M4.16: `skills.used` of an `ally` skill on another fighting player = support.
 */
export function subscribeEvents(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  // M4.19 (ADR 0064): a bot of the server is nobody here. Its hits and help earn no points (they would raise
  // the share real players need) and healing a bot is no contribution.
  const characterOf = (entity: number | null): string | undefined => {
    const player = entity !== null && world.exists(entity) ? world.get(entity, Player) : undefined;
    return player?.bot === true ? undefined : player?.characterId;
  };

  const addPoints = (run: Run, entity: EntityId, character: string, points: number): void => {
    run.points.set(character, (run.points.get(character) ?? 0) + points);
    run.who.set(character, rewardWhoOf(ctx, entity));
  };

  // Damage to an event mob by a player = points (the killing blow without overkill). HP a player
  // loses to an event mob becomes healable credit (`eventDamage`).
  bus.on('vitals.damaged', ({ entity, source, amount, hp }) => {
    const { run } = eventsStateOf(world);
    if (!run || run.phase !== 'running') return;
    if (run.alive.has(entity)) {
      const before = run.lastHp.get(entity) ?? amount;
      run.lastHp.set(entity, hp);
      const character = characterOf(source);
      if (character === undefined || source === null) return;
      const effective = Math.max(0, Math.min(amount, before));
      // M4.16: the first hit on each mob counts extra, strong characters fell it with one blow.
      const key = `${entity}:${character}`;
      const first = effective > 0 && !run.firstHits.has(key);
      if (first) run.firstHits.add(key);
      const extra = first ? (run.invasion.contribution.first_hit_points ?? 0) : 0;
      addPoints(run, source, character, effective + extra);
      return;
    }
    if (source !== null && run.alive.has(source)) {
      const victim = characterOf(entity);
      // M4.15: endless health (super mode) loses nothing, so there is nothing to heal back either.
      if (victim !== undefined && amount > 0 && !isEndless(world, entity)) {
        run.eventDamage.set(victim, (run.eventDamage.get(victim) ?? 0) + amount);
      }
    }
  });

  // A dead character's lost HP is not healable any more (respawn refills it).
  bus.on('vitals.died', ({ entity }) => {
    const { run } = eventsStateOf(world);
    if (!run) return;
    const character = characterOf(entity);
    if (character !== undefined) run.eventDamage.delete(character);
  });

  // Healing by a player on a player (self-heals included) earns points only for HP that player
  // lost to event mobs of this run, each lost HP once.
  bus.on('vitals.healed', ({ entity, source, amount }) => {
    const { run } = eventsStateOf(world);
    if (!run || run.phase !== 'running') return;
    if (run.alive.has(entity)) {
      run.lastHp.set(entity, (run.lastHp.get(entity) ?? 0) + amount);
      return;
    }
    const healer = characterOf(source);
    const patient = characterOf(entity);
    if (source === null || healer === undefined || patient === undefined) return;
    const owed = run.eventDamage.get(patient) ?? 0;
    const credited = Math.min(amount, owed);
    if (credited <= 0) return;
    if (owed - credited > 0) run.eventDamage.set(patient, owed - credited);
    else run.eventDamage.delete(patient);
    const weight = run.invasion.contribution.heal_weight;
    if (weight <= 0) return;
    addPoints(run, source, healer, credited * weight);
  });

  // M4.16: helping somebody who fights counts even when no health was lost (buffs, a strong group),
  // once per helper, patient and wave.
  bus.on('skills.used', ({ entity, skillId, target }) => {
    const { run } = eventsStateOf(world);
    const points = run?.invasion.contribution.support_points ?? 0;
    if (!run || run.phase !== 'running' || points <= 0 || entity === target) return;
    const { skills } = ctx.content;
    if (!Object.hasOwn(skills, skillId) || skills[skillId]?.target !== 'ally') return;
    const helper = characterOf(entity);
    const patient = characterOf(target);
    if (helper === undefined || patient === undefined) return;
    if (flooredPoints(run.points.get(patient) ?? 0) <= 0) return;
    const key = `${waveNumber(run)}:${helper}:${patient}`;
    if (run.support.has(key)) return;
    run.support.add(key);
    addPoints(run, entity, helper, points);
  });

  bus.on('spawn.mob_killed', ({ entity }) => {
    const { run } = eventsStateOf(world);
    const info = world.exists(entity) ? world.get(entity, EventMob) : undefined;
    if (!run || !info || info.runId !== run.runId) return;
    mobGone(ctx, run, entity, 'killed');
  });

  bus.on('entity.destroyed', ({ entity }) => {
    const { run } = eventsStateOf(world);
    if (!run || !run.alive.has(entity)) return;
    mobGone(ctx, run, entity, 'removed');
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
