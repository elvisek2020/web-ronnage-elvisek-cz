import type { EventBus, SimContext } from '../../core';
import { giveAnswer } from '../branches';
import { findPlayerEntity } from '../presence';
import { UnheardCandle } from './components';

/**
 * The candle is gone, now the answer counts. Whoever left in between has it in the database, with the candle; whoever is back already gets it here.
 */
export function subscribeAnswers(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  bus.on('inventory.committed', ({ entity, mutation }) => {
    // Another change went through with the revision of before: the candle was not taken.
    if (world.exists(entity)) world.remove(entity, UnheardCandle);
    const { answer, characterId } = mutation;
    if (answer === undefined) return;
    const who = world.exists(entity) ? entity : findPlayerEntity(world, characterId);
    if (who !== undefined) giveAnswer(ctx, who, answer);
  });
  bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    const { answer, entity, expectedRevision } = mutation;
    if (answer === undefined || !world.exists(entity)) return;
    if (reason === 'db_error')
      world.add(entity, UnheardCandle, { answer, revision: expectedRevision + 1 });
    bus.emit('answers.failed', { entity });
  });
  // The bag is read again then (by the room): a candle that is gone after all has bought its answer.
  bus.on('inventory.reloaded', ({ entity, revision }) => {
    const unheard = world.get(entity, UnheardCandle);
    if (!unheard) return;
    world.remove(entity, UnheardCandle);
    if (unheard.revision === revision) giveAnswer(ctx, entity, unheard.answer);
  });
}
