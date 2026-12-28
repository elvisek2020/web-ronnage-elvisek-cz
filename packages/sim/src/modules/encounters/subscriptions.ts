import type { EntityId, EventBus, SimContext } from '../../core';
import { registerAttackHold } from '../combat';
import { INVENTORY_ERRORS, registerUseGate } from '../inventory';
import { registerStepGate, setStep } from '../party';
import { registerDamageFactor, registerLoneGate, setExposed } from '../vitals';
import { endRun } from './api';
import { EncounterRun } from './components';
import { slipRopes } from './drops';
import { hearNoise, isListenedTo } from './hush';
import { kneel, shutSkin, skinFactor } from './skin';
import { encounterOf, mobOf, tell, writeRun } from './state';
import type { SimEncounterResult } from './types';

/**
 * What ends a fight in the very moment it happens: the creature is beaten (`won`), the character falls (`died`), is moved away by a
 * portal, a stone or the staff (`left`), leaves the zone (`cancelled`). And a broken special: he kneels and takes more.
 */
export function subscribeEncounters(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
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
    // Before the shorter stagger of the skill that broke it, which finds him staggered already.
    kneel(ctx, entity, run.fighter, skillId, durationMs);
  });

  subscribeRules(bus, ctx);
}

/** HN, PV1 (ADR 0103): what a skin, a silence, ropes and counted draughts have to hear. Nothing for an encounter without them. */
function subscribeRules(bus: EventBus, ctx: SimContext): void {
  const { world, clock } = ctx;
  registerDamageFactor(world, (target) => skinFactor(ctx, target));
  registerAttackHold(world, (_ctx, attacker) => isListenedTo(ctx, attacker));

  registerUseGate(world, (_ctx, entity) => {
    const mob = mobOf(world, entity);
    const run = mob === null ? undefined : world.get(mob, EncounterRun);
    const most = run && encounterOf(ctx, run.encounterId)?.draughts;
    return most !== undefined && run && run.drunk >= most ? INVENTORY_ERRORS.draughts_spent : null;
  });
  // Where the draughts are counted a friend with a heal would be as many of them as he likes.
  registerLoneGate(world, (entity) => {
    const mob = mobOf(world, entity);
    const run = mob === null ? undefined : world.get(mob, EncounterRun);
    return run !== undefined && encounterOf(ctx, run.encounterId)?.draughts !== undefined;
  });
  bus.on('inventory.item_used', ({ entity }) => {
    const mob = mobOf(world, entity);
    if (mob === null) return;
    const { drunk, encounterId } = world.require(mob, EncounterRun);
    if (encounterOf(ctx, encounterId)?.draughts === undefined) return;
    writeRun(world, mob, { drunk: drunk + 1 });
    tell(ctx, mob, 'drank');
  });

  bus.on('marks.ended', ({ source, result, hit }) => {
    const run = world.exists(source) ? world.get(source, EncounterRun) : undefined;
    if (!run || run.result !== null || result !== 'landed' || !hit.includes(run.fighter)) return;
    shutSkin(ctx, source);
    slipRopes(ctx, source);
  });

  // A cast that began before the silence is no new skill when it ends.
  let completed: { entity: EntityId; skillId: string; tick: number } | null = null;
  const onSkill = (entity: EntityId): void => {
    const mob = mobOf(world, entity);
    if (mob !== null) hearNoise(ctx, mob, 'skill');
  };
  bus.on('skills.cast_ended', ({ entity, skillId, result }) => {
    if (result === 'completed') completed = { entity, skillId, tick: clock.tick };
  });
  bus.on('skills.cast_started', ({ entity }) => onSkill(entity));
  bus.on('skills.approach_started', ({ entity }) => onSkill(entity));
  bus.on('skills.used', ({ entity, skillId }) => {
    const isOld =
      completed?.entity === entity &&
      completed.skillId === skillId &&
      completed.tick === clock.tick;
    if (!isOld) onSkill(entity);
  });
}
