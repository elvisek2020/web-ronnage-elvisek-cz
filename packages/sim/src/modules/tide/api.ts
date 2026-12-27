import type { ContentBundle } from '@ronnage/content-schema';
import { openTideGround, tideAt, type TideGround, type TideNow } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { worldMsOf } from '../npc';
import { TideRide, TideWait } from './components';

const grounds = new WeakMap<ContentBundle, Map<string, TideGround | null>>();

/** Where the water of a zone slows and carries; null for a zone without a tide. Opened once per content. */
export function tideGroundFor(content: ContentBundle, zoneId: string): TideGround | null {
  const byZone = grounds.get(content) ?? new Map<string, TideGround | null>();
  grounds.set(content, byZone);
  let ground = byZone.get(zoneId);
  if (ground === undefined) {
    ground = open(content, zoneId);
    byZone.set(zoneId, ground);
  }
  return ground;
}

function open({ balance, maps, zones }: ContentBundle, zoneId: string): TideGround | null {
  const zone = Object.hasOwn(zones, zoneId) ? zones[zoneId] : undefined;
  const map = zone?.map !== undefined && Object.hasOwn(maps, zone.map) ? maps[zone.map] : undefined;
  return zone?.tide && map && balance.tide ? openTideGround(map, zone.tide, balance.tide) : null;
}

/** The sea of a zone in this tick (world time, `worldMsOf`); null for a zone without a tide. */
export function tideNowIn(ctx: SimContext, zoneId: string): TideNow | null {
  const { zones } = ctx.content;
  const tide = Object.hasOwn(zones, zoneId) ? zones[zoneId]?.tide : undefined;
  return tide && ctx.content.balance.tide ? tideAt(tide, worldMsOf(ctx)) : null;
}

/** What `tide_carry` says about a character now (after every `self`); null = nothing takes it. */
export function tideCarryOf(
  { clock, content, world }: Pick<SimContext, 'clock' | 'content' | 'world'>,
  entity: EntityId,
): { remainingMs: number; dir: number } | null {
  const wait = world.exists(entity) ? world.get(entity, TideWait) : undefined;
  const rules = content.balance.tide;
  if (!wait || !rules) return null;
  const remainingMs = wait.sinceMs + rules.carry_after_s * 1000 - clock.nowMs;
  return { remainingMs: Math.max(0, Math.round(remainingMs)), dir: wait.dir };
}

/** The current carries the character now. */
export function isRiding(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, TideRide);
}
