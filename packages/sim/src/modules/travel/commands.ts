import { WORLD_LIMITS } from '@ronnage/content-schema';
import { z } from 'zod';
import type { Command, CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import { stopAutoAttack } from '../combat';
import { discoveriesOf } from '../discovery';
import { stopMoving, stopSteering, teleport } from '../movement';
import { isBot, Player } from '../presence';
import { isSitting, standUp } from '../rest';
import { cancelCast } from '../skills';
import { Position } from '../spatial';
import { Dead, Health, isInCombat } from '../vitals';
import { TravelChannel, TravelCooldown } from './components';
import { isPortalOpen } from './gate';
import { distance, interruptChannel, landingAt, nearestKnownStone, zoneOf } from './helpers';
import {
  TRAVEL_COMMANDS,
  TRAVEL_ERRORS,
  TRAVEL_JUMP_ERRORS,
  type TravelCancelPayload,
  type TravelJumpPayload,
  type TravelPortalPayload,
  type TravelStartPayload,
} from './types';

/** Strict like the protocol `waystone_travel` (without `seq`, which the server keeps). */
const StoneIdSchema = z
  .string()
  .min(1)
  .max(WORLD_LIMITS.maxRefIdLength)
  .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/);
const EntitySchema = z.number().int().min(1);
const StartPayloadSchema = z.strictObject({ to: StoneIdSchema });
const CancelPayloadSchema = z.strictObject({ entity: EntitySchema });
const PortalPayloadSchema = z.strictObject({ portalId: StoneIdSchema });
const JumpPayloadSchema = z.strictObject({ entity: EntitySchema, to: StoneIdSchema });

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/** The living-world character behind a client's command with its zone, null = `invalid_actor`. */
function travellerOf(ctx: SimContext, { actor }: Command<unknown>) {
  const { world } = ctx;
  if (actor === null || !world.exists(actor)) return null;
  if (![Player, Health, Position].every((def) => world.has(actor, def))) return null;
  const zone = zoneOf(ctx, actor);
  return zone ? { actor, zone } : null;
}

/** @internal What keeps a character from any channel now, null = nothing. */
export function blockOf(
  ctx: SimContext,
  actor: EntityId,
): 'dead' | 'sitting' | 'busy' | 'in_combat' | null {
  const { world } = ctx;
  if (world.has(actor, Dead)) return TRAVEL_ERRORS.dead;
  if (isSitting(world, actor)) return TRAVEL_ERRORS.sitting;
  if (world.has(actor, TravelChannel)) return TRAVEL_ERRORS.busy;
  return isInCombat(ctx, actor) ? TRAVEL_ERRORS.in_combat : null;
}

function notReady(ctx: SimContext, actor: EntityId): CommandResult | null {
  const block = blockOf(ctx, actor);
  return block && reject(block);
}

/** @internal Ends whatever the character does, then the channel begins (after the stops, so their events do not interrupt it). */
export function startChannel(
  ctx: SimContext,
  entity: EntityId,
  way: Pick<TravelChannel, 'from' | 'to' | 'portal' | 'meet'>,
  seconds: number,
): CommandResult {
  const { world, bus, clock } = ctx;
  cancelCast(ctx, entity, 'moved');
  stopAutoAttack(ctx, entity, 'command');
  stopMoving(ctx, entity, 'halted');
  stopSteering(ctx, entity, 'superseded');
  const castMs = Math.round(seconds * 1000);
  const startedMs = clock.nowMs;
  const endsMs = startedMs + castMs;
  world.add(entity, TravelChannel, { ...way, startedMs, endsMs });
  bus.emit('travel.started', { entity, ...way, castMs, endsAtMs: endsMs });
  return { ok: true };
}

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
    const traveller = travellerOf(ctx, command);
    if (!traveller) return reject(TRAVEL_ERRORS.invalid_actor);
    const { actor, zone } = traveller;
    const parsed = StartPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(TRAVEL_ERRORS.invalid_payload);
    const { to } = parsed.data;
    const rules = content.balance.world;
    if (!rules) return reject(TRAVEL_ERRORS.disabled);
    const target = (zone.waystones ?? []).find((s) => s.id === to);
    if (!target) return reject(TRAVEL_ERRORS.unknown);
    const refused = notReady(ctx, actor);
    if (refused) return refused;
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
    return startChannel(ctx, actor, { from: from.id, to }, rules.waystone_channel_s);
  },
};

/**
 * R2.4 `travel.portal` (docs/adr/0091-portals.md): through a portal of the zone. Checks in the order of `TRAVEL_ERRORS`: those of a stone
 * without cooldown and discoveries, then `not_at_portal` and last `locked` (`isPortalOpen`). A bot of the server has no business behind
 * any of them. Works without `balance.world`.
 */
export const portalCommand: CommandHandler<TravelPortalPayload> = {
  type: TRAVEL_COMMANDS.portal,
  handle(command, ctx) {
    const { world } = ctx;
    const traveller = travellerOf(ctx, command);
    if (!traveller) return reject(TRAVEL_ERRORS.invalid_actor);
    const { actor, zone } = traveller;
    const parsed = PortalPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(TRAVEL_ERRORS.invalid_payload);
    const portal = zone.portals?.find(({ id }) => id === parsed.data.portalId);
    if (!portal) return reject(TRAVEL_ERRORS.unknown);
    const refused = notReady(ctx, actor);
    if (refused) return refused;
    const { x, z } = world.require(actor, Position);
    if (distance(portal.at.x, portal.at.z, x, z) > portal.use_radius_m) {
      return reject(TRAVEL_ERRORS.not_at_portal);
    }
    if (isBot(world, actor) || !isPortalOpen(ctx, actor, portal))
      return reject(TRAVEL_ERRORS.locked);
    const { id, channel_s } = portal;
    return startChannel(ctx, actor, { from: id, to: id, portal: true }, channel_s);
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

/**
 * M4.17 `travel.jump` (trusted, actor null; docs/milestones/M4.17.md §M24, ADR 0062): staff travel to any
 * stone of the zone. Checks = `TRAVEL_JUMP_ERRORS` order. Then, in this order: an own channel ends
 * (`cancelled`), the cast (`moved`), auto-attack (`command`), and sitting (`action`) end, and
 * `teleport(..., 'jump')` lands on the ring of an ordinary trip (it stops path and steering itself).
 * Reads and sets no cooldown, asks for no discovery and no peace; the stone is then found by the
 * ordinary scan of `discovery`.
 */
export const jumpCommand: CommandHandler<TravelJumpPayload> = {
  type: TRAVEL_COMMANDS.jump,
  handle(command, ctx) {
    if (command.actor !== null) return reject(TRAVEL_JUMP_ERRORS.forbidden);
    const parsed = JumpPayloadSchema.safeParse(command.payload);
    if (!parsed.success) return reject(TRAVEL_JUMP_ERRORS.invalid_payload);
    const { entity, to } = parsed.data;
    const { world, content } = ctx;
    const zone = world.exists(entity) ? zoneOf(ctx, entity) : undefined;
    if (!zone || !world.has(entity, Player) || !world.has(entity, Position)) {
      return reject(TRAVEL_JUMP_ERRORS.not_found);
    }
    const rules = content.balance.world;
    if (!rules) return reject(TRAVEL_JUMP_ERRORS.disabled);
    const stone = (zone.waystones ?? []).find((s) => s.id === to);
    if (!stone) return reject(TRAVEL_JUMP_ERRORS.unknown);
    if (world.has(entity, Dead)) return reject(TRAVEL_JUMP_ERRORS.dead);

    interruptChannel(ctx, entity, 'cancelled');
    cancelCast(ctx, entity, 'moved');
    stopAutoAttack(ctx, entity, 'command');
    standUp(ctx, entity, 'action');
    const landing = landingAt(ctx, entity, zone, stone, rules.waystone_arrival_ring_m);
    return teleport(ctx, entity, landing.x, landing.z, 'jump')
      ? { ok: true }
      : reject(TRAVEL_JUMP_ERRORS.blocked);
  },
};
