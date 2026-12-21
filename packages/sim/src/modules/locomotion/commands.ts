import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { applyRun } from './apply';
import { Run } from './components';
import { LOCOMOTION_COMMANDS, LOCOMOTION_ERRORS, type SetRunPayload } from './types';

const SetRunPayloadSchema = z.object({ run: z.boolean() });

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * `locomotion.set_run` (M4.5.md §6.3): actor with `Run`, payload `{ run }`; stores the intent,
 * re-applies the speed factor (`setSpeedFactor`: `run_factor` when intent && not locked, else 1;
 * a running path is re-timed) and emits `locomotion.run_changed` when the intent changed.
 * Idempotent; allowed while dead (the intent only matters for the next path).
 */
export const setRunCommand: CommandHandler<SetRunPayload> = {
  type: LOCOMOTION_COMMANDS.setRun,
  handle(command, ctx) {
    const { world } = ctx;
    const actor = command.actor;
    if (actor === null || !world.exists(actor)) return reject(LOCOMOTION_ERRORS.invalid_actor);
    const run = world.get(actor, Run);
    if (!run) return reject(LOCOMOTION_ERRORS.invalid_actor);
    const parsed = SetRunPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(LOCOMOTION_ERRORS.invalid_payload);
    applyRun(ctx, actor, run, { ...run, intent: parsed.data.run });
    return { ok: true };
  },
};
