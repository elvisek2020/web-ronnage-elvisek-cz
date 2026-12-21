import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { planMove, resolveMover, stopWalking } from './api';
import { MovePath } from './components';
import { MOVEMENT_COMMANDS, MOVEMENT_ERRORS, type MoveToPayload, type StopPayload } from './types';

/** `seq` is chosen by the client and echoed back: absent or an unsigned 32-bit integer. */
const Seq = z.number().int().min(0).max(0xffff_ffff).optional();
const FiniteNumber = z.number().refine(Number.isFinite);

const MoveToPayloadSchema = z.object({ x: FiniteNumber, z: FiniteNumber, seq: Seq });
const StopPayloadSchema = z.object({ seq: Seq });

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * `movement.move_to`: payload Zod, then `planMove(ctx, actor, {x, z}, { seq, allowPartial: true })`
 * (checks in the order of docs/milestones/M2.md §5.3 plus `immobile`, M3.md §5.1; M4.2: a long
 * detour walks a partial path, ADR 0012). A rejection never touches the running MovePath.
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
      seq === undefined ? { allowPartial: true } : { seq, allowPartial: true },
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
    ctx.bus.emit('movement.stop_requested', { entity: mover.entity });
    return { ok: true };
  },
};
