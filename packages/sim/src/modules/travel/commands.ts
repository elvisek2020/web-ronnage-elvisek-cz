import { WORLD_LIMITS } from '@ronnage/content-schema';
import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { stopAutoAttack } from '../combat';
import { discoveriesOf } from '../discovery';
import { stopMoving, stopSteering } from '../movement';
import { Player } from '../presence';
import { isSitting } from '../rest';
import { cancelCast } from '../skills';
import { Position } from '../spatial';
import { Dead, Health, isInCombat } from '../vitals';
import { TravelChannel, TravelCooldown } from './components';
import { interruptChannel, nearestKnownStone, zoneOf } from './helpers';
import {
  TRAVEL_COMMANDS,
  TRAVEL_ERRORS,
  type TravelCancelPayload,
  type TravelStartPayload,
} from './types';

/** Strict like the protocol `waystone_travel` (without `seq`, which the server keeps). */
const StartPayloadSchema = z.strictObject({
  to: z
    .string()
    .min(1)
    .max(WORLD_LIMITS.maxRefIdLength)
    .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/),
});
const CancelPayloadSchema = z.strictObject({ entity: z.number().int().min(1) });

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * `travel.start` (M6.2.md §6.3). Check order = `TRAVEL_ERRORS` order: actor → payload →
 * `balance.world` → target exists → dead → sitting → busy → in combat → cooldown → standing at a
 * discovered stone within `waystone_use_radius_m` (nearest wins; ties by content order) →
 * target discovered → target ≠ that stone. Accepted: interrupt a running cast (`moved`), stop the
 * auto-attack (`command`), the path (`stopMoving`, `halted`) and steering (`stopSteering`,
 * `superseded`), add `TravelChannel {from, to, startedMs: now, endsMs: now + waystone_channel_s *
 * 1000}` AFTER the stops (so their events do not interrupt it), emit `travel.started`. A 0 s
 * channel completes in the same tick's system.
 */
export const startCommand: CommandHandler<TravelStartPayload> = {
  type: TRAVEL_COMMANDS.start,
  handle(command, ctx) {
    const { world, content, clock } = ctx;
    const actor = command.actor;
    if (
      actor === null ||
      !world.exists(actor) ||
      !world.has(actor, Player) ||
      !world.has(actor, Health) ||
      !world.has(actor, Position)
    ) {
      return reject(TRAVEL_ERRORS.invalid_actor);
    }
    const zone = zoneOf(ctx, actor);
    if (!zone) return reject(TRAVEL_ERRORS.invalid_actor);
    const parsed = StartPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(TRAVEL_ERRORS.invalid_payload);
    const { to } = parsed.data;
    const rules = content.balance.world;
    if (!rules) return reject(TRAVEL_ERRORS.disabled);
    const target = (zone.waystones ?? []).find((s) => s.id === to);
    if (!target) return reject(TRAVEL_ERRORS.unknown);
    if (world.has(actor, Dead)) return reject(TRAVEL_ERRORS.dead);
    if (isSitting(world, actor)) return reject(TRAVEL_ERRORS.sitting);
    if (world.has(actor, TravelChannel)) return reject(TRAVEL_ERRORS.busy);
    if (isInCombat(ctx, actor)) return reject(TRAVEL_ERRORS.in_combat);
    const now = clock.nowMs;
    const cooldown = world.get(actor, TravelCooldown);
    if (cooldown && cooldown.untilMs > now) return reject(TRAVEL_ERRORS.cooldown);
    const known = discoveriesOf(world, content, actor).waystones;
    const { x, z: posZ } = world.require(actor, Position);
    const from = nearestKnownStone(zone, known, x, posZ, rules.waystone_use_radius_m);
    if (!from) return reject(TRAVEL_ERRORS.not_at_waystone);
    if (!known.includes(to)) return reject(TRAVEL_ERRORS.not_discovered);
    if (from.id === to) return reject(TRAVEL_ERRORS.same);

    if (cooldown) world.remove(actor, TravelCooldown);
    cancelCast(ctx, actor, 'moved');
    stopAutoAttack(ctx, actor, 'command');
    stopMoving(ctx, actor, 'halted');
    stopSteering(ctx, actor, 'superseded');
    const castMs = Math.round(rules.waystone_channel_s * 1000);
    world.add(actor, TravelChannel, { from: from.id, to, startedMs: now, endsMs: now + castMs });
    ctx.bus.emit('travel.started', {
      entity: actor,
      from: from.id,
      to,
      castMs,
      endsAtMs: now + castMs,
    });
    return { ok: true };
  },
};

/**
 * `travel.cancel` (trusted, actor null; takeover, disconnect linger, maintenance drain): ends a
 * running channel with `cancelled` (no cooldown, `travel.ended`). `forbidden` with an actor,
 * `invalid_payload` for anything but `{entity: int >= 1}`; ok (no-op) without a channel or for an
 * unknown entity.
 */
export const cancelCommand: CommandHandler<TravelCancelPayload> = {
  type: TRAVEL_COMMANDS.cancel,
  handle(command, ctx) {
    if (command.actor !== null) return reject('forbidden');
    const parsed = CancelPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(TRAVEL_ERRORS.invalid_payload);
    interruptChannel(ctx, parsed.data.entity, 'cancelled');
    return { ok: true };
  },
};
