import type { TideNow } from '@ronnage/shared';
import type { SimContext, World } from '../../core';
import type { Point2 } from './nav';

/** Who knows the sea of a zone. */
export interface SeaSource {
  /** Null for a zone without a tide. */
  now(ctx: SimContext, zoneId: string): TideNow | null;
  /** The tide stands over a point, deep enough to do something (`isUnderWater` of @ronnage/shared). */
  covers(ctx: SimContext, zoneId: string, at: Point2): boolean;
}

const seas = new WeakMap<World, SeaSource>();

/**
 * P3 (docs/milestones/T2.md §4.6): the module `tide` says from its own `subscribe` how the sea stands, because it lies above everybody who wants to
 * know it: `spawn` (creatures that come with a phase), `events` (a chain the sea begins and ends), `quests` (things under water). One per world.
 */
export function registerSea(world: World, source: SeaSource): void {
  seas.set(world, source);
}

/** The sea of a zone in this tick; null without a tide, and until the time of the world is known everything stands at its beginning. */
export function seaNowIn(ctx: SimContext, zoneId: string): TideNow | null {
  return seas.get(ctx.world)?.now(ctx, zoneId) ?? null;
}

/** Whether something under water can be seen and used at a point in this tick; never without a tide. */
export function isUnderSea(ctx: SimContext, zoneId: string, at: Point2): boolean {
  return seas.get(ctx.world)?.covers(ctx, zoneId, at) ?? false;
}
