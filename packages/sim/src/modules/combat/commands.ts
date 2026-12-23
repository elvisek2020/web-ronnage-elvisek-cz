import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { checkTarget, startAutoAttack, stopAutoAttack } from './api';
import { Target } from './components';
import { COMBAT_COMMANDS, COMBAT_ERRORS, type AttackPayload, type TargetPayload } from './types';

const EntityIdSchema = z.number().int().min(0);
const Seq = z.number().int().min(0).max(0xffff_ffff);

const TargetPayloadSchema = z.object({ entityId: EntityIdSchema.nullable() });
const AttackPayloadSchema = z.object({ entityId: EntityIdSchema, seq: Seq.optional() });

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * `combat.target` (M3.md §5.4): select or clear the actor's Target. Payload first; `null` clears
 * (actor check only) and ends a running auto-attack (`auto_attack_stopped`, reason `command`);
 * otherwise checks 1, 3, 4 and 6 (dead targets and the own faction may be selected, a dead actor
 * may not). Clearing emits `combat.target_cleared` (M7), selecting `combat.target_selected` (M4.16).
 */
export const targetCommand: CommandHandler<TargetPayload> = {
  type: COMBAT_COMMANDS.target,
  handle(command, ctx) {
    const { world, content } = ctx;
    const parsed = TargetPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(COMBAT_ERRORS.invalid_payload);
    const actor = command.actor;
    if (actor === null) return reject(COMBAT_ERRORS.invalid_actor);
    const { entityId } = parsed.data;
    if (entityId === null) {
      // Step 1 only: checking the actor against itself never reaches the target checks' failures
      // before the actor checks.
      const failure = checkTarget(world, Number.POSITIVE_INFINITY, actor, actor, {
        faction: false,
        targetDead: false,
      });
      if (failure === COMBAT_ERRORS.invalid_actor) return reject(failure);
      world.remove(actor, Target);
      // Clearing the selection (Esc) also ends a running auto-attack: a player standing in reach
      // has no other way to stop swinging (`movement.stop` is silent when not walking).
      stopAutoAttack(ctx, actor, 'command');
      ctx.bus.emit('combat.target_cleared', { entity: actor });
      return { ok: true };
    }
    const failure = checkTarget(
      world,
      content.balance.combat.max_target_distance_m,
      actor,
      entityId,
      { faction: false, targetDead: false },
    );
    if (failure) return reject(failure);
    world.add(actor, Target, { entity: entityId });
    ctx.bus.emit('combat.target_selected', { entity: actor, target: entityId });
    return { ok: true };
  },
};

/** `combat.attack` (M3.md §5.4): validate the payload, then `startAutoAttack(actor, entityId, {seq})`. */
export const attackCommand: CommandHandler<AttackPayload> = {
  type: COMBAT_COMMANDS.attack,
  handle(command, ctx) {
    const parsed = AttackPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(COMBAT_ERRORS.invalid_payload);
    if (command.actor === null) return reject(COMBAT_ERRORS.invalid_actor);
    const { entityId, seq } = parsed.data;
    return startAutoAttack(ctx, command.actor, entityId, seq === undefined ? {} : { seq });
  },
};
