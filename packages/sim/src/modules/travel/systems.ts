import type { Portal } from '@ronnage/content-schema';
import type { EntityId, SimContext, SystemDef } from '../../core';
import { teleport } from '../movement';
import { TravelChannel, TravelCooldown } from './components';
import { startMeetCooldown } from './meet';
import { interruptChannel, landingAt, tripOf, zoneOf } from './helpers';

/** R2.4: the end of a channel at a portal: right where it leads, without a cooldown. */
function goThrough(
  ctx: SimContext,
  entity: EntityId,
  channel: TravelChannel,
  portal: Portal | undefined,
): void {
  // Before the jump, as below.
  ctx.world.remove(entity, TravelChannel);
  const spot = portal && teleport(ctx, entity, portal.arrive.x, portal.arrive.z, 'jump');
  ctx.bus.emit('travel.ended', {
    entity,
    ...tripOf(channel),
    reason: spot ? 'arrived' : 'cancelled',
    cooldownUntilMs: 0,
  });
}

function complete(ctx: SimContext): void {
  const { world, content, clock, bus } = ctx;
  const rules = content.balance.world;
  const now = clock.nowMs;
  for (const entity of world.query(TravelChannel)) {
    const channel = world.get(entity, TravelChannel);
    if (!channel || channel.endsMs > now) continue;
    const zone = zoneOf(ctx, entity);
    if (channel.portal) {
      goThrough(
        ctx,
        entity,
        channel,
        zone?.portals?.find(({ id }) => id === channel.to),
      );
      continue;
    }
    const stone = zone?.waystones?.find((s) => s.id === channel.to);
    if (!rules || !zone || !stone) {
      interruptChannel(ctx, entity, 'cancelled');
      continue;
    }
    const landing = landingAt(ctx, entity, zone, stone, rules.waystone_arrival_ring_m);
    // Remove the channel before the jump: the teleport's own stop events must not interrupt it.
    world.remove(entity, TravelChannel);
    const spot = teleport(ctx, entity, landing.x, landing.z, 'travel');
    if (!spot) {
      bus.emit('travel.ended', {
        entity,
        ...tripOf(channel),
        reason: 'cancelled',
        cooldownUntilMs: 0,
      });
      continue;
    }
    if (channel.meet) {
      startMeetCooldown(ctx, entity);
      bus.emit('travel.ended', {
        entity,
        ...tripOf(channel),
        reason: 'arrived',
        cooldownUntilMs: 0,
      });
      continue;
    }
    const cooldownUntilMs = now + Math.round(rules.waystone_cooldown_s * 1000);
    world.add(entity, TravelCooldown, { untilMs: cooldownUntilMs });
    bus.emit('travel.ended', { entity, to: channel.to, reason: 'arrived', cooldownUntilMs });
  }
}

/**
 * `travel.channel` (update, order 50; M6.2.md §6.4): every `TravelChannel` with `endsMs <= now`
 * (ascending entity id) completes: pick the landing cell = the first walkable cell found on the
 * ring `waystone_arrival_ring_m` around the target stone, scanning radii min → max in 0.5 m steps
 * and on each radius 16 angles starting at `(entity * 0.618034) mod 1` turns (no rng); remove the
 * channel, call `movement.teleport(ctx, entity, x, z, 'travel')`, set `TravelCooldown`, emit
 * `travel.ended {reason: 'arrived'}`. When no ring cell is free the stone centre is used
 * (`teleport` snaps); if even that fails, or the stone / `balance.world` vanished, the channel ends
 * `cancelled` without cooldown. R2.4: a channel at a portal ends at its `arrive` (reason `jump`), without a ring and a cooldown. D1b: one to a friend
 * ends like a trip, but starts only the clock of its own.
 */
export const channelSystem: SystemDef = {
  id: 'travel.channel',
  phase: 'update',
  order: 50,
  run(ctx) {
    complete(ctx);
  },
};
