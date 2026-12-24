import { z } from 'zod';
import type { CommandHandler } from '../../core';
import { Player } from '../presence';
import { shelter } from './api';
import { HAZARDS_COMMANDS, HAZARDS_ERRORS, type ShelterPayload } from './types';

const ShelterPayloadSchema = z.strictObject({
  entity: z.number().int().nonnegative(),
  away: z.boolean(),
});

export const shelterCommand: CommandHandler<ShelterPayload> = {
  type: HAZARDS_COMMANDS.shelter,
  handle(command, ctx) {
    if (command.actor !== null) return { ok: false, reason: HAZARDS_ERRORS.forbidden };
    const parsed = ShelterPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: HAZARDS_ERRORS.invalid_payload };
    const { entity, away } = parsed.data;
    if (!ctx.world.exists(entity) || !ctx.world.has(entity, Player)) {
      return { ok: false, reason: HAZARDS_ERRORS.not_found };
    }
    shelter(ctx, entity, away);
    return { ok: true };
  },
};
