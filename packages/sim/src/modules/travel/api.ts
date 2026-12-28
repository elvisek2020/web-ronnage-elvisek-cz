import type { EntityId, World } from '../../core';
import { TravelChannel, TravelCooldown } from './components';
import type { TravelState } from './types';

/** Channel and cooldown of `entity` relative to `nowMs` (zeros when none). Pure read. */
export function travelStateOf(world: World, entity: EntityId, nowMs: number): TravelState {
  const channel = world.get(entity, TravelChannel);
  const cooldown = world.get(entity, TravelCooldown);
  return {
    to: channel?.to ?? null,
    ...(channel?.portal ? { portal: true } : {}),
    ...(channel?.meet ? { meet: true } : {}),
    castMs: channel ? channel.endsMs - channel.startedMs : 0,
    remainingMs: channel ? Math.max(0, channel.endsMs - nowMs) : 0,
    cooldownMs: cooldown ? Math.max(0, cooldown.untilMs - nowMs) : 0,
  };
}

/** True while the character channels a jump. */
export function isTravelling(world: World, entity: EntityId): boolean {
  return world.has(entity, TravelChannel);
}
