import { ENCOUNTER_LIMITS, type Encounter } from '@ronnage/content-schema';
import { z } from 'zod';
import type { CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import { letGoOf } from '../ai';
import { lendForTrial } from '../branches';
import { stopAutoAttack } from '../combat';
import { Planted } from '../movement';
import { isBot, Player, Private } from '../presence';
import { isSitting } from '../rest';
import { cancelCast } from '../skills';
import { InZone, Position } from '../spatial';
import { spawnMobAt } from '../spawn';
import { Dead, Health, isInCombat, joinFaction } from '../vitals';
import { endRun, standBack } from './api';
import { EncounterRun } from './components';
import { isNeeded } from './needs';
import { encounterOf, mobOf, runningMobs, writeRun } from './state';
import {
  ENCOUNTERS_COMMANDS,
  ENCOUNTERS_ERRORS,
  ENCOUNTERS_MODULE_ID,
  type EncounterAwayPayload,
  type EncounterCancelPayload,
  type EncounterStartPayload,
} from './types';

const OK: CommandResult = { ok: true };
const reject = (reason: string): CommandResult => ({ ok: false, reason });
const EntitySchema = z.number().int().min(1);
const StartSchema = z.strictObject({
  id: z.string().min(1).max(ENCOUNTER_LIMITS.maxIdLength),
  staff: z.literal(true).optional(),
  siblings: z.number().int().min(1).optional(),
});
const AwaySchema = z.strictObject({ entity: EntitySchema, away: z.boolean() });
const CancelSchema = z.strictObject({ entity: EntitySchema });

/** The creature stands up; nobody can strike before the prelude is over. False = there is no ground for it (broken content). */
function begin(ctx: SimContext, fighter: EntityId, encounter: Encounter): boolean {
  const { world, bus, clock } = ctx;
  const { spawn, prelude_s, phases, stands } = encounter;
  const { at, face } = spawn;
  const mob = spawnMobAt(ctx, {
    templateId: encounter.mob,
    zoneId: encounter.zone,
    ...at,
    heading: Math.atan2(face.x - at.x, face.z - at.z),
    ...(stands ? { exact: true as const } : {}),
  });
  if (mob === null) return false;
  const { characterId } = world.require(fighter, Player);
  world.add(mob, Private, { characterIds: [characterId] });
  letGoOf(world, mob);
  if (stands) world.add(mob, Planted, { by: ENCOUNTERS_MODULE_ID });
  joinFaction(world, mob, null, { rising: true });
  const now = clock.nowMs;
  const preludeEndsMs = now + prelude_s * 1000;
  world.add(mob, EncounterRun, {
    encounterId: encounter.id,
    characterId,
    fighter,
    startedMs: now,
    preludeEndsMs,
    phase: 0,
    move: 0,
    moveAtMs: preludeEndsMs,
    movedMs: null,
    specialAtMs: preludeEndsMs + (phases[0]?.special?.first_s ?? Infinity) * 1000,
    turn: null,
    hurried: false,
    awaySinceMs: null,
    result: null,
    endedMs: null,
  });
  // R3: from the first word on, so the button can be looked at before anybody strikes.
  if (encounter.lends !== undefined) lendForTrial(ctx, fighter, encounter.lends);
  bus.emit('encounters.started', { entity: fighter, mob, encounterId: encounter.id });
  return true;
}

/** `encounters.start`: the checks in the order of `ENCOUNTERS_ERRORS`. */
export const startCommand: CommandHandler<EncounterStartPayload> = {
  type: ENCOUNTERS_COMMANDS.start,
  handle(command, ctx) {
    const { world } = ctx;
    const { actor } = command;
    const isCharacter =
      actor !== null &&
      world.exists(actor) &&
      [Player, Position, InZone, Health].every((def) => world.has(actor, def));
    const parsed = StartSchema.safeParse(command.payload);
    if (!isCharacter || !parsed.success) return reject(ENCOUNTERS_ERRORS.invalid);
    const encounter = encounterOf(ctx, parsed.data.id);
    if (!encounter || encounter.zone !== world.require(actor, InZone).zoneId) {
      return reject(ENCOUNTERS_ERRORS.unknown);
    }
    // V1: for everybody but the staff one that sleeps does not exist.
    const { asleep } = encounter;
    if (asleep && !parsed.data.staff) return reject(ENCOUNTERS_ERRORS.unknown);
    if (world.has(actor, Dead)) return reject(ENCOUNTERS_ERRORS.dead);
    if (isSitting(world, actor)) return reject(ENCOUNTERS_ERRORS.sitting);
    if (isInCombat(ctx, actor)) return reject(ENCOUNTERS_ERRORS.in_combat);
    const { x, z } = world.require(actor, Position);
    const { at, use_radius_m } = encounter.object;
    if (Math.hypot(at.x - x, at.z - z) > use_radius_m) return reject(ENCOUNTERS_ERRORS.too_far);
    if (mobOf(world, actor) !== null) return reject(ENCOUNTERS_ERRORS.running);
    // A bot of the server never fights here, whatever its log says.
    if (isBot(world, actor) || !(asleep || isNeeded(ctx, actor, encounter.id))) {
      return reject(ENCOUNTERS_ERRORS.not_needed);
    }
    const running = runningMobs(world).filter(
      (mob) => world.require(mob, EncounterRun).encounterId === encounter.id,
    );
    if (running.length >= encounter.max_running) return reject(ENCOUNTERS_ERRORS.busy);
    if ((parsed.data.siblings ?? 0) >= ENCOUNTER_LIMITS.maxPerAccount) {
      return reject(ENCOUNTERS_ERRORS.account_busy);
    }
    return begin(ctx, actor, encounter) ? OK : reject(ENCOUNTERS_ERRORS.unknown);
  },
};

/** `encounters.away`: the creature waits, and with it everything it was going to do. */
export const awayCommand: CommandHandler<EncounterAwayPayload> = {
  type: ENCOUNTERS_COMMANDS.away,
  handle(command, ctx) {
    if (command.actor !== null) return reject('forbidden');
    const parsed = AwaySchema.safeParse(command.payload);
    if (!parsed.success) return reject(ENCOUNTERS_ERRORS.invalid);
    const { world, clock } = ctx;
    const mob = mobOf(world, parsed.data.entity);
    if (mob === null) return OK;
    const run = world.require(mob, EncounterRun);
    if (parsed.data.away) {
      if (run.awaySinceMs !== null) return OK;
      writeRun(world, mob, { awaySinceMs: clock.nowMs, turn: null });
      cancelCast(ctx, mob, 'moved');
      stopAutoAttack(ctx, mob, 'command');
      // Else the blows of a character without a connection would go on, and nobody would answer them. `lead` lets him back in.
      standBack(ctx, mob, run.fighter);
    } else if (run.awaySinceMs !== null) {
      const goneMs = clock.nowMs - run.awaySinceMs;
      // `standBack` made him one who fights nobody; the rest of the prelude is still to come.
      if (run.awaySinceMs < run.preludeEndsMs) joinFaction(world, mob, null, { rising: true });
      writeRun(world, mob, {
        awaySinceMs: null,
        preludeEndsMs: run.preludeEndsMs + goneMs,
        moveAtMs: run.moveAtMs + goneMs,
        movedMs: run.movedMs === null ? null : run.movedMs + goneMs,
        specialAtMs: run.specialAtMs + goneMs,
      });
    }
    return OK;
  },
};

export const cancelCommand: CommandHandler<EncounterCancelPayload> = {
  type: ENCOUNTERS_COMMANDS.cancel,
  handle(command, ctx) {
    if (command.actor !== null) return reject('forbidden');
    const parsed = CancelSchema.safeParse(command.payload);
    if (!parsed.success) return reject(ENCOUNTERS_ERRORS.invalid);
    const mob = mobOf(ctx.world, parsed.data.entity);
    if (mob !== null) endRun(ctx, mob, 'cancelled');
    return OK;
  },
};
