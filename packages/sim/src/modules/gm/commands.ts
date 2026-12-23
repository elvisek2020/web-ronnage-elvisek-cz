import { SPEED_FACTOR_LIMITS } from '@ronnage/shared';
import { z } from 'zod';
import type { CommandHandler } from '../../core';
import { setSpeedFactor, stopMoving, stopSteering } from '../movement';
import { Player } from '../presence';
import { InZone, isInsideZone, navGridFor, nearestWalkable, Position } from '../spatial';
import { setEndless, setOneHit } from '../vitals';
import { SUPER_MODE_OFF, SuperMode } from './components';
import { GM_COMMANDS, GM_ERRORS, type SuperPayload, type TeleportPayload } from './types';

const FiniteNumber = z.number().refine(Number.isFinite);

const TeleportPayloadSchema = z.strictObject({
  entity: z.number().int().min(1),
  x: FiniteNumber,
  z: FiniteNumber,
});

/**
 * `gm.teleport` (docs/milestones/M4.7.md §7.2). Steps, in order:
 * 1. `actor !== null` -> `forbidden`.
 * 2. payload `{entity: int >= 1, x: finite, z: finite}` (Zod, strict) -> else `invalid_payload`.
 * 3. entity exists and has `presence.player`, Position, InZone with a known zone -> else `not_found`.
 * 4. destination inside the zone and `nearestWalkable(navGridFor(content, zoneId), x, z,
 *    balance.movement.snap_radius_m)` non-null -> else `blocked`.
 * 5. `stopMoving(ctx, entity)` (public movement API; emits `movement.stopped` when walking) and
 *    `stopSteering(ctx, entity, 'superseded')` (M4.6 keyboard steering; emits
 *    `movement.steer_ended` when steering, keeps `Steer` with the same `seq` and `active: false`,
 *    so heartbeats of the old intent never revive it and the server sends a final
 *    `steer_ack {active: false, ended: 'superseded'}`), then
 *    `world.add(entity, Position, {x, z, heading: <unchanged>})` at the snapped point.
 * 6. emit `gm.teleported {entity, x, z, heading}`; `{ok: true}`.
 * Dead entities may be teleported (they stay dead). No other component changes (combat target,
 * run state and vitals stay; the server clears the combat intent itself before queueing).
 */
export const teleportCommand: CommandHandler<TeleportPayload> = {
  type: GM_COMMANDS.teleport,
  handle(command, ctx) {
    if (command.actor !== null) return { ok: false, reason: GM_ERRORS.forbidden };
    const parsed = TeleportPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: GM_ERRORS.invalid_payload };
    const { entity, x, z: destZ } = parsed.data;
    const { world, content } = ctx;

    if (!world.exists(entity) || !world.has(entity, Player)) {
      return { ok: false, reason: GM_ERRORS.not_found };
    }
    const position = world.get(entity, Position);
    const inZone = world.get(entity, InZone);
    if (!position || !inZone) return { ok: false, reason: GM_ERRORS.not_found };
    const { zoneId } = inZone;
    const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
    if (!zone) return { ok: false, reason: GM_ERRORS.not_found };

    if (!isInsideZone(zone, x, destZ)) return { ok: false, reason: GM_ERRORS.blocked };
    const spot = nearestWalkable(
      navGridFor(content, zoneId),
      x,
      destZ,
      content.balance.movement.snap_radius_m,
    );
    if (!spot) return { ok: false, reason: GM_ERRORS.blocked };

    stopMoving(ctx, entity);
    // Not `resetSteering`: removing `Steer` would let the old `seq` start a new intent.
    stopSteering(ctx, entity, 'superseded');
    const { heading } = position;
    world.add(entity, Position, { x: spot.x, z: spot.z, heading });
    ctx.bus.emit('gm.teleported', { entity, x: spot.x, z: spot.z, heading });
    return { ok: true };
  },
};

/** Speed source of the test mode (`setSpeedFactor`); `composeSpeedMps` of @ronnage/shared knows it. */
const SPEED_SOURCE = 'gm';

const SuperPayloadSchema = z.strictObject({
  entity: z.number().int().min(1),
  speedFactor: z.number().min(SPEED_FACTOR_LIMITS.min).max(SPEED_FACTOR_LIMITS.max),
  health: z.boolean(),
  oneHit: z.boolean(),
});

/**
 * `gm.super` (docs/milestones/M4.15.md §6.1): sets the whole staff test mode of a player.
 * 1. `actor !== null` -> `forbidden`; 2. payload (strict Zod) -> `invalid_payload`; 3. a player
 * entity -> else `not_found`; 4. speed: `setSpeedFactor(ctx, entity, speedFactor, 'gm')` (a running
 * path is re-timed); health: `setEndless` (fills HP and MP of a living character); one hit:
 * `setOneHit`; 5. `gm.super_changed` when something changed. Idempotent, also while dead.
 */
export const superCommand: CommandHandler<SuperPayload> = {
  type: GM_COMMANDS.super,
  handle(command, ctx) {
    if (command.actor !== null) return { ok: false, reason: GM_ERRORS.forbidden };
    const parsed = SuperPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return { ok: false, reason: GM_ERRORS.invalid_payload };
    const { entity, speedFactor, health, oneHit } = parsed.data;
    const { world } = ctx;
    if (!world.exists(entity) || !world.has(entity, Player)) {
      return { ok: false, reason: GM_ERRORS.not_found };
    }
    const before = world.get(entity, SuperMode) ?? SUPER_MODE_OFF;
    if (
      before.speedFactor === speedFactor &&
      before.health === health &&
      before.oneHit === oneHit
    ) {
      return { ok: true };
    }
    if (speedFactor === 1 && !health && !oneHit) world.remove(entity, SuperMode);
    else world.add(entity, SuperMode, { speedFactor, health, oneHit });
    setSpeedFactor(ctx, entity, speedFactor, SPEED_SOURCE);
    if (health !== before.health) setEndless(ctx, entity, health);
    if (oneHit !== before.oneHit) setOneHit(ctx, entity, oneHit);
    ctx.bus.emit('gm.super_changed', { entity, speedFactor, health, oneHit });
    return { ok: true };
  },
};
