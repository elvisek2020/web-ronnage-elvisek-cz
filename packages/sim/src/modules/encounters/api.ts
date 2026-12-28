import type { Encounter } from '@ronnage/content-schema';
import type { EntityId, SimContext, World } from '../../core';
import { lendForTrial } from '../branches';
import { autoAttackTargetOf, stopAutoAttack } from '../combat';
import { endCrustsOf, endPatchesOf } from '../hazards';
import { cancelLooseMarks } from '../marks';
import { cancelCast, castingOf } from '../skills';
import { joinFaction } from '../vitals';
import { EncounterRun } from './components';
import { encounterOf, mobOf, runningMobs, writeRun } from './state';
import type { EncounterView, SimEncounterResult } from './types';

/** The running fight of a character, null without one. */
export function encounterStateOf(
  ctx: Pick<SimContext, 'world' | 'content' | 'clock'>,
  entity: EntityId,
): EncounterView | null {
  const { world, clock } = ctx;
  const mob = mobOf(world, entity);
  if (mob === null) return null;
  const run = world.require(mob, EncounterRun);
  const encounter = encounterOf(ctx, run.encounterId);
  if (!encounter) return null;
  const left = (untilMs: number) => Math.max(0, Math.round(untilMs - clock.nowMs));
  // What `encounters.away` will put off, once somebody is connected again.
  const waitedMs = run.awaySinceMs === null ? 0 : clock.nowMs - run.awaySinceMs;
  const preludeMs = left(run.preludeEndsMs + waitedMs);
  return {
    id: run.encounterId,
    mob,
    phase: run.phase + 1,
    phases: encounter.phases.length,
    remainingMs: left(run.startedMs + encounter.limit_s * 1000),
    ...(preludeMs > 0 ? { preludeMs } : {}),
    ...(run.hurried ? { hurried: true } : {}),
    ...rulesViewOf(encounter, run, (untilMs) => (untilMs > 0 ? left(untilMs + waitedMs) : 0)),
  };
}

/** HN, PV1: what the rules of this encounter say now; nothing for one that has none of them. */
function rulesViewOf(
  { draughts, drops, skin }: Encounter,
  run: EncounterRun,
  left: (untilMs: number) => number,
): Partial<EncounterView> {
  const { silence } = run;
  return {
    ...(draughts === undefined ? {} : { draughtsLeft: Math.max(0, draughts - run.drunk) }),
    ...(skin ? { openMs: left(run.openUntilMs) } : {}),
    ...(silence
      ? {
          hush: {
            fadeMs: left(silence.listensMs),
            endMs: left(silence.endsMs),
            ...(silence.loud === null ? {} : { loud: silence.loud }),
          },
        }
      : {}),
    ...(drops
      ? {
          drops: run.drops.map(({ readyAtMs, downAtMs }) => ({
            readyMs: left(readyAtMs),
            ...(downAtMs === null ? {} : { fallMs: left(downAtMs) }),
          })),
          slippedMs: left(run.slipsUntilMs),
        }
      : {}),
  };
}

/** Everybody who fights a creature of his own now, ascending by the creature. */
export function encounterFighters(world: World): { fighter: EntityId; mob: EntityId }[] {
  return runningMobs(world).map((mob) => ({
    fighter: world.require(mob, EncounterRun).fighter,
    mob,
  }));
}

/** @internal Nobody can strike the creature from now on; the attack of the character on it is over, and a cast at it. */
export function standBack(ctx: SimContext, mob: EntityId, fighter: EntityId): void {
  const { world } = ctx;
  joinFaction(world, mob, null);
  if (autoAttackTargetOf(world, fighter) === mob) stopAutoAttack(ctx, fighter, 'target_lost');
  const casting = castingOf(world, fighter);
  if (casting?.target === mob) cancelCast(ctx, fighter, 'target_lost');
}

/**
 * @internal The fight is over (once): nothing of it burns or strikes any more. The creature stays until the next tick, so that
 * whoever tells the clients of this tick can still ask whose it was.
 */
export function endRun(ctx: SimContext, mob: EntityId, result: SimEncounterResult): void {
  const { world, bus, clock } = ctx;
  const run = world.exists(mob) ? world.get(mob, EncounterRun) : undefined;
  if (!run || run.result !== null) return;
  writeRun(world, mob, { result, turn: null, silence: null, endedMs: clock.nowMs });
  cancelCast(ctx, mob, 'died');
  cancelLooseMarks(ctx, mob);
  stopAutoAttack(ctx, mob, 'command');
  endPatchesOf(ctx, mob);
  endCrustsOf(ctx, mob);
  if (result !== 'won') {
    // The end comes before the blows of its tick: none of them may beat him afterwards.
    standBack(ctx, mob, run.fighter);
  }
  // R3: whatever it was lent. A character that is gone has taken its answer along.
  if (encounterOf(ctx, run.encounterId)?.lends !== undefined) {
    lendForTrial(ctx, run.fighter, null);
  }
  bus.emit('encounters.ended', {
    entity: run.fighter,
    mob,
    encounterId: run.encounterId,
    characterId: run.characterId,
    result,
    phase: run.phase + 1,
    ms: clock.nowMs - run.startedMs,
  });
}
