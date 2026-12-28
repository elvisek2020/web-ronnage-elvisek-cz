import type { EventBus, SimContext } from '../../core';
import { delaySwing } from '../combat';
import { applyEffect } from '../effects';
import { registerStepGate, setStep } from '../party';
import { setExposed } from '../vitals';
import { endRun } from './api';
import { EncounterRun } from './components';
import { encounterOf, mobOf } from './state';
import type { SimEncounterResult } from './types';

/**
 * What ends a fight in the very moment it happens: the creature is beaten (`won`), the character falls (`died`), is moved away by a
 * portal, a stone or the staff (`left`), leaves the zone (`cancelled`). And a broken special: he kneels and takes more.
 */
export function subscribeEncounters(bus: EventBus, ctx: SimContext): void {
  const { world, clock } = ctx;
  const endOf = (fighter: number, result: SimEncounterResult): void => {
    const mob = mobOf(world, fighter);
    if (mob !== null) endRun(ctx, mob, result);
  };

  // D1: his own fight is measured by his own strength.
  registerStepGate(world, (_ctx, entity) =>
    mobOf(world, entity) === null ? null : 'private_fight',
  );
  bus.on('encounters.started', ({ entity }) => setStep(ctx, entity, null, 'private_fight'));

  bus.on('vitals.died', ({ entity }) => {
    if (world.has(entity, EncounterRun)) endRun(ctx, entity, 'won');
    else endOf(entity, 'died');
  });
  // A `blink` is a step of the fight; whether it ended outside, the next tick looks.
  bus.on('movement.teleported', ({ entity, reason }) => {
    if (reason !== 'blink') endOf(entity, 'left');
  });
  bus.on('gm.teleported', ({ entity }) => endOf(entity, 'left'));
  bus.on('presence.player_left', ({ entity }) => endOf(entity, 'cancelled'));

  bus.on('skills.cast_ended', ({ entity, skillId, reason }) => {
    const run = world.get(entity, EncounterRun);
    if (!run || run.result !== null || reason !== 'interrupted') return;
    const phases = encounterOf(ctx, run.encounterId)?.phases ?? [];
    const broken = phases.find(({ special }) => special?.skill === skillId)?.special?.broken;
    if (!broken) return;
    const durationMs = Math.round(broken.kneel_s * 1000);
    setExposed(ctx, entity, broken.takes, durationMs);
    // Before the shorter stagger of the skill that broke it, which finds him staggered already. R3: `sure`, or a mark somebody held a moment
    // ago (`shield.holds`) would take the kneeling away.
    const isDown = applyEffect(ctx, entity, {
      skillId,
      index: 0,
      kind: 'debuff',
      source: run.fighter,
      durationMs,
      modifiers: [],
      root: false,
      stagger: true,
      sure: true,
      perTick: 0,
      ticks: 0,
      intervalMs: 0,
    });
    if (isDown) delaySwing(ctx, entity, clock.nowMs + durationMs);
  });
}
