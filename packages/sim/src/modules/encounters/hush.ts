/**
 * PV1 (ADR 0103): „Ruce pryč.“ It grows quiet, then the creature listens. **Noise is a new step or a new skill while it listens, and nothing else**: whatever an
 * earlier click has begun is stopped here, attacks rest (`registerAttackHold`), and what comes in the first moment was on its way already.
 */
import type { Encounter, EncounterHush } from '@ronnage/content-schema';
import type { EntityId, SimContext } from '../../core';
import { stopAutoAttack } from '../combat';
import { MovePath, steerStateOf, stopMoving } from '../movement';
import { applySkill } from '../skills';
import { EncounterRun } from './components';
import { openSkin } from './skin';
import { encounterOf, mobOf, tell, writeRun } from './state';
import type { EncounterNoise } from './types';

const msOf = (seconds: number): number => Math.round(seconds * 1000);

/** @internal The silence that goes on around a creature and its rules, null = none. */
function silenceOf(ctx: SimContext, mob: EntityId) {
  const { silence, encounterId } = ctx.world.require(mob, EncounterRun);
  const special = silence && encounterOf(ctx, encounterId)?.phases[silence.phase]?.special;
  return silence && special?.hush ? { silence, hush: special.hush } : null;
}

/** @internal It begins: the creature stands and strikes nobody until it is over. */
export function beginHush(ctx: SimContext, mob: EntityId, { fade_s, listen_s }: EncounterHush) {
  const { world, clock } = ctx;
  const { phase } = world.require(mob, EncounterRun);
  stopAutoAttack(ctx, mob, 'command');
  const listensMs = clock.nowMs + msOf(fade_s);
  const silence = { phase, listensMs, endsMs: listensMs + msOf(listen_s), loud: null };
  writeRun(world, mob, { silence });
  tell(ctx, mob, 'fades');
}

/** @internal Does the attack of this character rest because its creature listens? */
export function isListenedTo(ctx: SimContext, entity: EntityId): boolean {
  const { world, clock } = ctx;
  // Asked for every attack of the zone: hardly any of them is a fight of its own.
  if (world.query(EncounterRun).length === 0) return false;
  const mob = mobOf(world, entity);
  const { silence, awaySinceMs } =
    mob === null ? { silence: null, awaySinceMs: null } : world.require(mob, EncounterRun);
  return silence !== null && awaySinceMs === null && clock.nowMs >= silence.listensMs;
}

/** @internal Noise of the character: does it count, and is it the first one? */
export function hearNoise(ctx: SimContext, mob: EntityId, noise: EncounterNoise): void {
  const { world, clock } = ctx;
  const now = silenceOf(ctx, mob);
  if (!now || now.silence.loud !== null) return;
  const { hush, silence } = now;
  if (clock.nowMs <= silence.listensMs + msOf(hush.forgive_s) || clock.nowMs >= silence.endsMs)
    return;
  writeRun(world, mob, { silence: { ...silence, loud: noise } });
  tell(ctx, mob, 'loud');
}

/** What he does with his feet while it listens. `encounters.lead` runs behind the commands of the tick and before anybody walks. */
function listenToSteps(ctx: SimContext, mob: EntityId, fighter: EntityId): void {
  const { world } = ctx;
  const { angle, active } = steerStateOf(world, fighter) ?? { angle: null, active: false };
  if (active && angle !== null) hearNoise(ctx, mob, 'stick');
  const path = world.get(fighter, MovePath);
  if (!path || path.dash || path.ride) return;
  if (path.by === undefined) hearNoise(ctx, mob, 'tap');
  // Whoever is loud already may as well walk. Everything else was asked for before, or is no step of his own.
  const isLoud = world.require(mob, EncounterRun).silence?.loud != null;
  if (!(isLoud && path.by === undefined)) stopMoving(ctx, fighter, 'halted');
}

/** @internal One tick of a silence. */
export function listen(ctx: SimContext, mob: EntityId, { skin }: Encounter): void {
  const { world, clock, content } = ctx;
  const now = silenceOf(ctx, mob);
  if (!now || clock.nowMs < now.silence.listensMs) return;
  const { fighter } = world.require(mob, EncounterRun);
  if (clock.nowMs < now.silence.endsMs) return listenToSteps(ctx, mob, fighter);
  const { loud } = now.silence;
  const { rest_s, wave } = now.hush;
  writeRun(world, mob, { silence: null });
  if (loud === null && skin) return openSkin(ctx, mob, wave, 'quiet');
  // Time to read why, like the kneeling after a kept one: only his plain blows come meanwhile.
  const { moveAtMs } = world.require(mob, EncounterRun);
  writeRun(world, mob, { moveAtMs: Math.max(moveAtMs, clock.nowMs + msOf(rest_s)) });
  tell(ctx, mob, 'wave');
  const skill = content.skills[wave];
  if (skill) applySkill(ctx, mob, skill, fighter, [fighter]);
}
