import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { endSteering, planMove, resetSteering, resolveMover, stopWalking } from './api';
import { Immobile, MoveHold, MovePath, Steer } from './components';
import { isDashing } from './dash';
import { holdsAlongRide } from './ride';
import {
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  type MoveToPayload,
  type SteerPayload,
  type StopPayload,
} from './types';

/** `seq` is chosen by the client and echoed back: absent or an unsigned 32-bit integer. */
const Seq = z.number().int().min(0).max(0xffff_ffff).optional();
const FiniteNumber = z.number().refine(Number.isFinite);

const MoveToPayloadSchema = z.object({ x: FiniteNumber, z: FiniteNumber, seq: Seq });
const StopPayloadSchema = z.object({ seq: Seq });
/** M4.6: `movement.steer` payload (the `steer` message without `run`), strict like the protocol. */
const SteerPayloadSchema = z.strictObject({
  angle: z.number().int().min(0).max(65_535).nullable(),
  seq: z.number().int().min(0).max(0xffff_ffff),
});

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * `movement.move_to`: payload Zod, then `planMove(ctx, actor, {x, z}, { seq, allowPartial: true,
 * allowRoute: true })` (checks in the order of docs/milestones/M2.md §5.3 plus `immobile`, M3.md §5.1; M4.2: a long
 * detour walks a partial path, ADR 0012; M4.15: a far target gets a route, ADR 0048). A rejection never touches the running MovePath.
 */
export const moveToCommand: CommandHandler<MoveToPayload> = {
  type: MOVEMENT_COMMANDS.moveTo,
  handle(command, ctx) {
    const parsed = MoveToPayloadSchema.safeParse(command.payload);
    if (!parsed.success) {
      // Step 1 (actor) is checked before step 2 (payload), as in M2.
      if (!resolveMover(command.actor, ctx)) return reject(MOVEMENT_ERRORS.invalid_actor);
      return reject(MOVEMENT_ERRORS.invalid_payload);
    }
    if (command.actor === null) return reject(MOVEMENT_ERRORS.invalid_actor);
    const { x, z, seq } = parsed.data;
    return planMove(
      ctx,
      command.actor,
      { x, z },
      { allowPartial: true, allowRoute: true, ...(seq === undefined ? {} : { seq }) },
    );
  },
};

/**
 * `movement.stop`: idempotent (also while `Immobile`); emits `movement.stopped { reason:
 * 'stopped' }` only when walking, then always `movement.stop_requested` (the explicit "stand
 * still" intent, also when the entity was not walking, e.g. swinging in reach; M3 fix).
 */
export const stopCommand: CommandHandler<StopPayload> = {
  type: MOVEMENT_COMMANDS.stop,
  handle(command, ctx) {
    const mover = resolveMover(command.actor, ctx);
    if (!mover) return reject(MOVEMENT_ERRORS.invalid_actor);
    if (!StopPayloadSchema.safeParse(command.payload).success) {
      return reject(MOVEMENT_ERRORS.invalid_payload);
    }
    if (ctx.world.has(mover.entity, MovePath)) stopWalking(ctx, mover, 'stopped');
    // M4.6: an explicit stop also ends keyboard steering (ADR 0022).
    endSteering(ctx, mover.entity, 'superseded');
    ctx.bus.emit('movement.stop_requested', { entity: mover.entity });
    return { ok: true };
  },
};

/**
 * M4.6 `movement.steer` (ADR 0022, docs/milestones/M4.6.md §4.2). Check order:
 *
 * 1. actor (`resolveMover`) else `invalid_actor`; 2. payload (strict Zod) else `invalid_payload`;
 * 3. the same `seq` as the stored intent = heartbeat: refreshes `heardAtMs` while active, ok either
 *    way (never revives an ended intent, the angle is ignored);
 * 4. a new `seq` with `angle: null` ends active steering (`released`) and stores the standing
 *    intent; ok;
 * 5. a new `seq` with an angle while `Immobile`: an active old intent ends (`immobile`), the new one
 *    is stored as ended (`immobile`) and refused with `immobile`;
 * 5b. M4.9 (ADR 0025 addendum): the same while `MoveHold` (seated), refused with `held`: no
 *    `movement.steer_intent` / `steer_started`, so `rest` never stands the character up, and the
 *    stored ended intent makes its heartbeats no-ops (step 3), so they never revive it either;
 * 5c. R2.2: the same while the entity runs a `dash`, accepted: the intent is stored as ended (`superseded`), nothing else
 *    happens. Keys held down during the half second of a run (a turn of the camera is a new intent) would break it otherwise;
 *    a click or a stop still does;
 * 5d. P1: the same while a current carries the entity and the angle points along it (`holdsAlongRide`), beyond that it is step 6 and the ride ends;
 * 6. a new `seq` with an angle: a running path stops (`movement.stopped {reason: 'steered'}`), the
 *    intent becomes active (steps restart at 0) and `movement.steer_started` is emitted when the
 *    entity was not steering before; `movement.steer_intent` is emitted for every such intent
 *    (combat ends the auto-attack on it). The steer system takes the first step in this same tick.
 *
 * A takeover by a new connection clears the stored intent first (`movement.steer_reset`), so the
 * new page's restarted `seq` counter is never mistaken for a heartbeat of the old page's intent.
 */
export const steerCommand: CommandHandler<SteerPayload> = {
  type: MOVEMENT_COMMANDS.steer,
  handle(command, ctx) {
    const mover = resolveMover(command.actor, ctx);
    if (!mover) return reject(MOVEMENT_ERRORS.invalid_actor);
    const parsed = SteerPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(MOVEMENT_ERRORS.invalid_payload);
    const { angle, seq } = parsed.data;
    const { world, clock, bus } = ctx;
    const entity = mover.entity;
    const steer = world.get(entity, Steer);
    // 3. heartbeat
    if (steer && steer.seq === seq) {
      if (steer.active) world.add(entity, Steer, { ...steer, heardAtMs: clock.nowMs });
      return { ok: true };
    }
    const standing = {
      seq,
      angle,
      active: false,
      heardAtMs: clock.nowMs,
      steps: 0,
      moved: false,
      speed: 0,
      tick: clock.tick,
    };
    // 4. release
    if (angle === null) {
      endSteering(ctx, entity, 'released');
      world.add(entity, Steer, { ...standing, ended: 'released' });
      return { ok: true };
    }
    // 5. dead
    if (world.has(entity, Immobile)) {
      endSteering(ctx, entity, 'immobile');
      world.add(entity, Steer, { ...standing, ended: 'immobile' });
      return reject(MOVEMENT_ERRORS.immobile);
    }
    // 5b. held in place (seated, M4.9)
    if (world.has(entity, MoveHold)) {
      endSteering(ctx, entity, 'immobile');
      world.add(entity, Steer, { ...standing, ended: 'immobile' });
      return reject(MOVEMENT_ERRORS.held);
    }
    // 5c. a run of a skill, 5d. a stick held along the current that carries the entity
    if (
      isDashing(world, entity) ||
      holdsAlongRide(ctx, world.get(entity, MovePath), mover.position, angle)
    ) {
      world.add(entity, Steer, { ...standing, ended: 'superseded' });
      return { ok: true };
    }
    // 6. steer
    if (world.has(entity, MovePath)) stopWalking(ctx, mover, 'steered');
    const wasActive = steer?.active === true;
    world.add(entity, Steer, { ...standing, active: true, tick: -1 });
    if (!wasActive) bus.emit('movement.steer_started', { entity, seq, tick: clock.tick });
    bus.emit('movement.steer_intent', { entity, seq, angle, tick: clock.tick });
    return { ok: true };
  },
};

const SteerResetPayloadSchema = z.strictObject({});

/**
 * M4.6 review fix `movement.steer_reset` (trusted: only the room enqueues it on a takeover or a
 * reconnection, no client message maps to it): `resetSteering(actor)`. Unknown actor =
 * `invalid_actor`; idempotent otherwise.
 */
export const steerResetCommand: CommandHandler<Record<string, never>> = {
  type: MOVEMENT_COMMANDS.steerReset,
  handle(command, ctx) {
    if (command.actor === null || !ctx.world.exists(command.actor)) {
      return reject(MOVEMENT_ERRORS.invalid_actor);
    }
    if (!SteerResetPayloadSchema.safeParse(command.payload).success) {
      return reject(MOVEMENT_ERRORS.invalid_payload);
    }
    resetSteering(ctx, command.actor);
    return { ok: true };
  },
};
