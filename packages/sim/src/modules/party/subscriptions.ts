import type { EventBus, SimContext, SystemDef } from '../../core';
import { endInvitesOf, setPresence, sweep } from './bonds';
import { StepsWith } from './components';
import { forgetDeeds, noteBlow, noteHelp, noteStart } from './hands';
import { rulesOf } from './state';
import { setStep, watchSteps } from './step';
import { forgetTurns } from './turns';

/** Asleep nothing listens and nothing is ever written. */
export function subscribeParty(bus: EventBus, ctx: SimContext): void {
  const rules = rulesOf(ctx);
  if (!rules) return;
  const { world, clock } = ctx;

  bus.on('presence.player_entered', ({ characterId, name }) =>
    setPresence(ctx, characterId, null, name),
  );
  bus.on('presence.player_left', ({ entity, characterId }) => {
    // First of all: whoever saves him next finds the own strength.
    if (world.has(entity, StepsWith)) setStep(ctx, entity, null, 'left');
    endInvitesOf(ctx, characterId, 'both');
    setPresence(ctx, characterId, clock.nowMs + rules.away_s * 1000);
  });

  // Before the damage of the same blow, so the last one counts as well.
  bus.on('combat.attack_resolved', ({ src, dst }) => noteBlow(ctx, src, dst));
  bus.on('skills.hit', ({ src, dst }) => noteBlow(ctx, src, dst));
  // Poison and what else hurts without being aimed; this module hears it before `spawn` tells of the kill.
  bus.on('vitals.damaged', ({ entity, source }) => noteBlow(ctx, source, entity));
  bus.on('skills.taunted', ({ src, mob }) => noteBlow(ctx, src, mob));
  bus.on('combat.auto_attack_started', ({ entity, target }) => noteStart(ctx, entity, target));
  bus.on('skills.approach_started', ({ entity, target }) => noteStart(ctx, entity, target));
  bus.on('skills.cast_started', ({ entity, target }) => noteStart(ctx, entity, target));
  bus.on('vitals.healed', ({ entity, source }) => noteHelp(ctx, source, entity));
  bus.on('skills.used', ({ entity, target }) => noteHelp(ctx, entity, target));
  bus.on('skills.helped', ({ src, dst }) => noteHelp(ctx, src, dst));
}

/** Cards and places that ran out, then steps: before the fights of the tick, so a body is never two things in one. */
export const watchSystem: SystemDef = {
  id: 'party.watch',
  phase: 'pre_update',
  order: 5,
  run(ctx) {
    if (!rulesOf(ctx)) return;
    sweep(ctx);
    forgetDeeds(ctx);
    forgetTurns(ctx);
    watchSteps(ctx);
  },
};
