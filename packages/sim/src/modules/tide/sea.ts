import type { TideRules, TideKind } from '@ronnage/content-schema';
import {
  floodedKindAt,
  isUnderWater,
  wadeStepOf,
  type TideGround,
  type TideNow,
} from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { superModeOf } from '../gm';
import { worldMsOf } from '../npc';
import { Level } from '../progression';
import type { Point2, Position } from '../spatial';
import { tideGroundFor, tideNowIn } from './api';

/** @internal The sea of one zone in one tick. */
export interface Sea {
  readonly ground: TideGround;
  readonly now: TideNow;
  readonly rules: TideRules;
}

/** @internal Null for a zone without a tide. */
export function seaOf(ctx: SimContext, zoneId: string): Sea | null {
  const rules = ctx.content.balance.tide;
  const ground = rules ? tideGroundFor(ctx.content, zoneId) : null;
  const now = ground && tideNowIn(ctx, zoneId);
  return rules && ground && now ? { ground, now, rules } : null;
}

/** @internal What does something under a point in this tick. */
export const floodedAt = ({ ground, now }: Sea, { x, z }: Pick<Position, 'x' | 'z'>): TideKind =>
  floodedKindAt(ground, now, x, z);

/** @internal Whether the tide stands over a point in this tick (`isUnderSea` of `spatial`). */
export function seaCovers(ctx: SimContext, zoneId: string, at: Point2): boolean {
  const { balance, zones } = ctx.content;
  const ground = tideGroundFor(ctx.content, zoneId);
  const clock = zones[zoneId]?.tide;
  if (!ground || !clock || !balance.tide) return false;
  return isUnderWater(ground, clock, balance.tide, worldMsOf(ctx), at);
}

/** @internal Fastest step (m/s) of the character in water that slows, null = none does (from level 23 on, the test mode of staff). */
export function stepInWater(
  { content, world }: SimContext,
  { rules }: Pick<Sea, 'rules'>,
  entity: EntityId,
): number | null {
  // The client could not tell its speed exactly then, and the mode is there to be fast (docs/milestones/T1.md §2).
  if (superModeOf(world, entity).speedFactor !== 1) return null;
  const level = world.get(entity, Level)?.level ?? 1;
  return wadeStepOf(level, rules.step_mps, content.balance.movement.player_speed_mps);
}
