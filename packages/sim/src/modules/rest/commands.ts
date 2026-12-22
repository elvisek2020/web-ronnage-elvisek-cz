import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { stopAutoAttack } from '../combat';
import { stopMoving, stopSteering } from '../movement';
import { Player } from '../presence';
import { cancelCast } from '../skills';
import { Dead, Health, isInCombat } from '../vitals';
import { Sitting } from './components';
import { sitDown, standUp } from './standing';
import { REST_COMMANDS, REST_ERRORS, type SitPayload } from './types';

/** Strict like the protocol `sit` message. */
const SitPayloadSchema = z.strictObject({ sit: z.boolean() });

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * `rest.sit` (M4.8.md §5.2, ADR 0025). Check order: actor (exists, `presence.player`, Health) →
 * `invalid_actor`; payload `{sit: boolean}` → `invalid_payload`; `sit: false` stands the
 * character up (`command`) when seated, ok either way; `sit: true`: `Dead` → `dead`, `isInCombat`
 * (`balance.regen.out_of_combat_s`) → `in_combat`, already seated → ok without an event; otherwise
 * a running cast is interrupted (`moved`, M7), the auto-attack (`command`), the path (`halted`) and
 * steering (`superseded`) stop FIRST, then
 * `Sitting` is added (so the stop events never stand the character up), the regeneration factor
 * becomes `balance.regen.sit_factor` and `rest.sit_changed` (`command`) is emitted. The run intent
 * and the selected target stay untouched.
 */
export const sitCommand: CommandHandler<SitPayload> = {
  type: REST_COMMANDS.sit,
  handle(command, ctx) {
    const { world } = ctx;
    const actor = command.actor;
    if (
      actor === null ||
      !world.exists(actor) ||
      !world.has(actor, Player) ||
      !world.has(actor, Health)
    ) {
      return reject(REST_ERRORS.invalid_actor);
    }
    const parsed = SitPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(REST_ERRORS.invalid_payload);
    if (!parsed.data.sit) {
      standUp(ctx, actor, 'command');
      return { ok: true };
    }
    if (world.has(actor, Dead)) return reject(REST_ERRORS.dead);
    if (isInCombat(ctx, actor)) return reject(REST_ERRORS.in_combat);
    if (world.has(actor, Sitting)) return { ok: true };
    // M7 (M7.md §6.3): sitting down interrupts a running cast (`moved`).
    cancelCast(ctx, actor, 'moved');
    stopAutoAttack(ctx, actor, 'command');
    stopMoving(ctx, actor, 'halted');
    stopSteering(ctx, actor, 'superseded');
    sitDown(ctx, actor);
    return { ok: true };
  },
};
