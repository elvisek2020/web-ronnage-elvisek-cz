import type { EventBus, SimContext } from '../../core';
import { Player } from '../presence';
import { isEndless } from '../vitals';
import { EventMob } from './components';
import { holdQueued, releaseHeld, rewardCommitted, rewardFailed } from './rewards';
import { mobGone } from './run';
import { eventsStateOf } from './state';

/**
 * Contribution, mob bookkeeping, reward delivery and presence (docs/milestones/M5.1.md §6.1.3):
 * `vitals.damaged`, `vitals.died`, `vitals.healed`, `spawn.mob_killed`, `entity.destroyed`,
 * `presence.player_entered` / `player_left`, `inventory.committed` / `inventory.mutation_failed`.
 */
export function subscribeEvents(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  const characterOf = (entity: number | null): string | undefined =>
    entity !== null && world.exists(entity) ? world.get(entity, Player)?.characterId : undefined;

  // Damage to an event mob by a player = points (the killing blow without overkill). HP a player
  // loses to an event mob becomes healable credit (`eventDamage`).
  bus.on('vitals.damaged', ({ entity, source, amount, hp }) => {
    const { run } = eventsStateOf(world);
    if (!run || run.phase !== 'running') return;
    if (run.alive.has(entity)) {
      const before = run.lastHp.get(entity) ?? amount;
      run.lastHp.set(entity, hp);
      const character = characterOf(source);
      if (character === undefined) return;
      const effective = Math.max(0, Math.min(amount, before));
      run.points.set(character, (run.points.get(character) ?? 0) + effective);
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
    if (healer === undefined || patient === undefined) return;
    const owed = run.eventDamage.get(patient) ?? 0;
    const credited = Math.min(amount, owed);
    if (credited <= 0) return;
    if (owed - credited > 0) run.eventDamage.set(patient, owed - credited);
    else run.eventDamage.delete(patient);
    const weight = run.invasion.contribution.heal_weight;
    if (weight <= 0) return;
    run.points.set(healer, (run.points.get(healer) ?? 0) + credited * weight);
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
