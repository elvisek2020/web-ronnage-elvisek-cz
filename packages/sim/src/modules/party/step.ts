/**
 * Beside whom somebody is in step („Srovnat krok“). Only the pair and how it ends: how strong the body is then, `progression` knows. The own strength always comes back out
 * of a fight, else a button would heal or kill in the middle of one.
 */
import type { CommandResult, EntityId, SimContext, World } from '../../core';
import { findPlayerEntity, Player } from '../presence';
import { InZone, Position } from '../spatial';
import { hasOneHit, isEndless, isInCombat } from '../vitals';
import { changed } from './bonds';
import { StepsWith } from './components';
import { bondOf, idsOf, rulesOf } from './state';
import type { PartyError, PartyRequestName, PartyStepEnd } from './types';

/** Why somebody may not step with anybody now, null = nothing against it. */
export type StepGate = (ctx: SimContext, entity: EntityId) => PartyError | null;
const gates = new WeakMap<World, StepGate>();

/** Who says whether somebody is in a fight of his own: the module `encounters`, which stands above (like `registerPortalGate` of `travel`). */
export function registerStepGate(world: World, gate: StepGate): void {
  gates.set(world, gate);
}

/** Staff in the test mode are nobody's measure. */
const isSuper = (world: World, entity: EntityId): boolean =>
  isEndless(world, entity) || hasOneHit(world, entity);

/** What of the character himself is against a step, whoever the friend is. */
export function stepRefusal(ctx: SimContext, entity: EntityId): PartyError | null {
  if (isSuper(ctx.world, entity)) return 'super_mode';
  return gates.get(ctx.world)?.(ctx, entity) ?? null;
}

function tellBond(ctx: SimContext, entity: EntityId): void {
  const characterId = ctx.world.get(entity, Player)?.characterId;
  const bond = characterId === undefined ? undefined : bondOf(ctx.world, characterId);
  if (bond) changed(ctx, idsOf(bond));
}

/**
 * In step with this friend from now on, or (null) with nobody. In a fight the end waits until it is over (`waits`), but for whoever leaves the game or
 * begins a fight of his own. Whether the friend is a member, near and weaker, the caller has checked.
 */
export function setStep(
  ctx: SimContext,
  entity: EntityId,
  characterId: string | null,
  end: PartyStepEnd = 'asked',
): void {
  const { world, bus } = ctx;
  const now = world.exists(entity) ? world.get(entity, StepsWith) : undefined;
  if (characterId !== null) {
    if (now?.characterId === characterId && now.ending === null) return;
    world.add(entity, StepsWith, { characterId, ending: null });
    bus.emit('party.step_changed', { entity, with: characterId });
    return tellBond(ctx, entity);
  }
  if (!now) return;
  if (end !== 'left' && end !== 'private_fight' && isInCombat(ctx, entity)) {
    if (now.ending === end) return;
    world.add(entity, StepsWith, { ...now, ending: end });
    if (now.ending === null)
      bus.emit('party.step_changed', { entity, with: now.characterId, waits: true });
    return;
  }
  world.remove(entity, StepsWith);
  bus.emit('party.step_changed', { entity, with: null, end });
  tellBond(ctx, entity);
}

/** Why the step should end now, null = it goes on. */
function endOf(ctx: SimContext, entity: EntityId, step: StepsWith): PartyStepEnd | null {
  const { world, clock } = ctx;
  const rules = rulesOf(ctx);
  const own = world.get(entity, Player);
  const friend = own
    ? bondOf(world, own.characterId)?.members.find((one) => one.characterId === step.characterId)
    : undefined;
  if (!rules || !friend) return 'parted';
  // Asked for, or no longer weaker: that does not change by waiting.
  if (step.ending === 'asked' || step.ending === 'level') return step.ending;
  if (isSuper(world, entity)) return 'asked';
  if (friend.awayUntilMs !== null) {
    const sinceMs = friend.awayUntilMs - rules.away_s * 1000;
    return clock.nowMs - sinceMs >= rules.step.gone_s * 1000 ? 'away' : null;
  }
  const other = findPlayerEntity(world, friend.characterId);
  const [a, b] = [world.get(entity, Position), other && world.get(other, Position)];
  if (!other || !a || !b) return null;
  const isHere = world.get(entity, InZone)?.zoneId === world.get(other, InZone)?.zoneId;
  return isHere && Math.hypot(a.x - b.x, a.z - b.z) <= rules.step.range_m ? null : 'far';
}

/** @internal Every tick: the friend went away or came back, and fights that are over. */
export function watchSteps(ctx: SimContext): void {
  const { world } = ctx;
  for (const entity of world.query(StepsWith)) {
    const step = world.require(entity, StepsWith);
    const end = endOf(ctx, entity, step);
    if (end !== null) setStep(ctx, entity, null, end);
    // He is near again before the fight was over.
    else if (step.ending !== null) setStep(ctx, entity, step.characterId);
  }
}

/** The one way to refuse a request about the bond: exactly one `party.rejected`, also for `progression.step` and `travel.meet`. */
export function refuseParty(
  { bus }: SimContext,
  entity: EntityId,
  request: PartyRequestName,
  reason: PartyError,
  seconds?: number,
): CommandResult {
  bus.emit('party.rejected', {
    ...{ entity, request, reason },
    ...(seconds === undefined ? {} : { seconds }),
  });
  return { ok: false, reason };
}
