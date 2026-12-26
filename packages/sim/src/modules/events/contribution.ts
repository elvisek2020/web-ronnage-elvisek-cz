import type { EntityId, SimContext, World } from '../../core';
import { Player } from '../presence';
import { Level } from '../progression';
import { rewardWhoOf } from './rewards';
import type { Run } from './state';

/**
 * The character behind an entity, undefined for creatures and for bots. M4.19 (ADR 0064): a bot of the server is nobody here.
 * Its hits and help earn no points (they would raise the share real players need) and healing a bot is no contribution.
 */
export function characterOf(world: World, entity: number | null): string | undefined {
  const player = entity !== null && world.exists(entity) ? world.get(entity, Player) : undefined;
  return player?.bot === true ? undefined : player?.characterId;
}

/** R2.3: whether this character may take part in events from `minLevel` on (a player, never a bot). */
export function mayTakePart(world: World, entity: EntityId, minLevel: number): boolean {
  return (
    characterOf(world, entity) !== undefined && (world.get(entity, Level)?.level ?? 1) >= minLevel
  );
}

/** Points for a character; below the level of the run it earns none. */
export function addPoints(
  ctx: SimContext,
  run: Run,
  entity: EntityId,
  character: string,
  points: number,
): void {
  const who = rewardWhoOf(ctx, entity);
  if (who.level < (run.plan.min_level ?? 1)) return;
  run.points.set(character, (run.points.get(character) ?? 0) + points);
  run.who.set(character, who);
}
