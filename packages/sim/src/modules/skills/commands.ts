import { z } from 'zod';
import type { CommandHandler } from '../../core';
import { restoreCooldowns, useSkill } from './api';
import {
  SKILLS_COMMANDS,
  SKILLS_ERRORS,
  type RestoreCooldownsPayload,
  type UseSkillPayload,
} from './types';

/** Strict like the protocol `skill_use` message (the server already validated it). */
const UseSkillPayloadSchema = z.strictObject({
  skillId: z.string(),
  targetId: z.number().int().min(0).optional(),
  seq: z.number().int().min(0).max(0xffff_ffff).optional(),
});

/**
 * `skills.use` (M7.md §6.1.2): validate the payload (`invalid_payload`), the actor
 * (`invalid_actor` for null), then `useSkill(ctx, actor, skillId, {targetId, seq, approach: true})`:
 * ok also means "walking into range" (M4.16); a refusal after that is `skills.approach_ended`.
 */
export const useSkillCommand: CommandHandler<UseSkillPayload> = {
  type: SKILLS_COMMANDS.use,
  handle(command, ctx) {
    const parsed = UseSkillPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: SKILLS_ERRORS.invalid_payload };
    if (command.actor === null) return { ok: false, reason: SKILLS_ERRORS.invalid_actor };
    const { skillId, targetId, seq } = parsed.data;
    return useSkill(ctx, command.actor, skillId, {
      approach: true,
      ...(targetId === undefined ? {} : { targetId }),
      ...(seq === undefined ? {} : { seq }),
    });
  },
};

const Ms = z.number().int().min(0).max(0xffff_ffff);
const RestoreCooldownsPayloadSchema = z.strictObject({
  gcdMs: Ms,
  gcdTotalMs: Ms,
  entries: z.array(z.strictObject({ skillId: z.string(), remainingMs: Ms, totalMs: Ms })).max(256),
});

/**
 * M7 review fix (security-1) `skills.restore_cooldowns` (trusted: only the room enqueues it after
 * a spawn): validate the payload, then `restoreCooldowns(actor, payload)`. Unknown actor =
 * `invalid_actor`. Unknown skill ids are kept (harmless: nobody can use them).
 */
export const restoreCooldownsCommand: CommandHandler<RestoreCooldownsPayload> = {
  type: SKILLS_COMMANDS.restoreCooldowns,
  handle(command, ctx) {
    const parsed = RestoreCooldownsPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: SKILLS_ERRORS.invalid_payload };
    if (command.actor === null || !restoreCooldowns(ctx, command.actor, parsed.data)) {
      return { ok: false, reason: SKILLS_ERRORS.invalid_actor };
    }
    return { ok: true };
  },
};
