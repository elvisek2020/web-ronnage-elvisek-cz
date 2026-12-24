/**
 * Drops of a killed mob (docs/milestones/M5.md §4.3 "Drops", ADR 0028): owner by damage tally,
 * drop table rolls with an Rng derived from the (keyed) seed, the tick and the mob (never the shared
 * stream), positions on a golden-angle spiral snapped to walkable cells, and the zone cap.
 */
import type { DropTable } from '@ronnage/content-schema';
import { createRng, type EntityId, type Rng, type SimContext } from '../../core';
import { findPlayerEntity, Player } from '../presence';
import { InZone, navGridFor, nearestWalkable, Position } from '../spatial';
import { DamageTally, Loot } from './components';

/** Golden angle in radians (≈ 137.5°): consecutive drops never line up. */
export const GOLDEN_ANGLE_RAD = 2.399963;

/**
 * Seed of the drop rolls of one kill (M5.md §4.3 step 3): mixes the sim seed, the tick and the
 * mob entity, so drops are deterministic per seed and the shared stream (combat, AI, spawns) keeps
 * every draw it had before M5.
 */
export function lootSeed(seed: number, tick: number, entity: EntityId): number {
  return ((seed >>> 0) ^ Math.imul(tick, 0x9e3779b1) ^ Math.imul(entity, 0x85ebca6b)) >>> 0;
}

/** Keyed seed stream id of the drop rolls (`SimContext.keyedSeeds`). */
export const LOOT_SEED_STREAM = 'loot';

/**
 * Seed of one kill's drop rolls: the host's keyed seeds when injected (the server, so the rolls
 * cannot be predicted from the public tick and mob id), else `lootSeed` of the sim seed (tests,
 * sim-runner).
 */
export function lootRollSeed(ctx: SimContext, tick: number, entity: EntityId): number {
  return ctx.keyedSeeds
    ? ctx.keyedSeeds.seed(LOOT_SEED_STREAM, tick, entity) >>> 0
    : lootSeed(ctx.rng.seed, tick, entity);
}

/** One rolled drop. */
export interface RolledDrop {
  itemId: string;
  qty: number;
}

/**
 * Rolls a drop table (M5.md §4.3 step 4): money first (`chance` → `int(min, max)`, dropped when
 * > 0), then every group in order (`chance` → `weightedIndex` → `int(min, max)`).
 */
export function rollDropTable(table: DropTable, currencyId: string, rng: Rng): RolledDrop[] {
  const drops: RolledDrop[] = [];
  if (table.currency && rng.chance(table.currency.chance)) {
    const amount = rng.int(table.currency.min, table.currency.max);
    if (amount > 0) drops.push({ itemId: currencyId, qty: amount });
  }
  for (const group of table.groups) {
    if (!rng.chance(group.chance)) continue;
    const entry = group.items[rng.weightedIndex(group.items.map((item) => item.weight))];
    if (!entry) continue;
    drops.push({ itemId: entry.item, qty: rng.int(entry.min, entry.max) });
  }
  return drops;
}

/** Owner of a kill's drops (M5.md §4.3 step 2). */
export interface LootOwner {
  characterId: string;
  entity: EntityId | null;
}

/**
 * The top damage dealer of the tally (ties: smaller `reachedTick`, then smaller entity id); without
 * a tally a player killer owns the drops; else nobody (null). M4.19: a real player who took part comes
 * before every bot of the server, whatever their shares: a bot that gave way must not keep the drop.
 */
export function lootOwnerOf(
  ctx: SimContext,
  mob: EntityId,
  killer: EntityId | null,
): LootOwner | null {
  const { world } = ctx;
  const tally = world.get(mob, DamageTally);
  let best: { characterId: string; damage: number; reachedTick: number; entity: EntityId } | null =
    null;
  if (tally) {
    const claims = Object.entries(tally.byCharacter);
    const players = claims.filter(([, claim]) => claim.bot !== true);
    for (const [characterId, entry] of players.length > 0 ? players : claims) {
      if (
        best === null ||
        entry.damage > best.damage ||
        (entry.damage === best.damage &&
          (entry.reachedTick < best.reachedTick ||
            (entry.reachedTick === best.reachedTick && entry.entity < best.entity)))
      ) {
        best = { characterId, ...entry };
      }
    }
  }
  if (best) {
    // The character's current entity (it may have relogged since its last hit).
    return {
      characterId: best.characterId,
      entity: findPlayerEntity(world, best.characterId) ?? null,
    };
  }
  if (killer !== null && world.exists(killer)) {
    const player = world.get(killer, Player);
    if (player) return { characterId: player.characterId, entity: killer };
  }
  return null;
}

/**
 * Rolls the killed mob's drop table and puts the drops on the ground (M5.md §4.3 steps 1–7):
 * `loot.dropped` per drop, then the zone cap. No-op for mobs without a drop table.
 */
export function dropLoot(
  ctx: SimContext,
  mob: EntityId,
  templateId: string,
  killer: EntityId | null,
  x: number,
  z: number,
): void {
  const { world, content, clock, bus } = ctx;
  const template = Object.hasOwn(content.mobs, templateId) ? content.mobs[templateId] : undefined;
  const tableId = template?.drop_table;
  const table =
    tableId !== undefined && Object.hasOwn(content.drop_tables, tableId)
      ? content.drop_tables[tableId]
      : undefined;
  const zoneId = world.get(mob, InZone)?.zoneId;
  if (!table || zoneId === undefined || !Object.hasOwn(content.zones, zoneId)) return;
  const zone = content.zones[zoneId];
  if (!zone) return;

  const owner = lootOwnerOf(ctx, mob, killer);
  const rng = createRng(lootRollSeed(ctx, clock.tick, mob));
  const drops = rollDropTable(table, content.balance.currency.id, rng);
  world.remove(mob, DamageTally);
  if (drops.length === 0) return;

  const rules = content.balance.loot;
  const grid = navGridFor(content, zoneId);
  const snapRadius = content.balance.movement.snap_radius_m;
  const now = clock.nowMs;
  const clampX = (v: number): number => Math.min(Math.max(v, 0), zone.size.width);
  const clampZ = (v: number): number => Math.min(Math.max(v, 0), zone.size.depth);
  drops.forEach((drop, i) => {
    const r = rules.scatter_radius_m * Math.sqrt((i + 0.5) / drops.length);
    const a = i * GOLDEN_ANGLE_RAD;
    const snapped = nearestWalkable(grid, x + r * Math.cos(a), z + r * Math.sin(a), snapRadius);
    const px = clampX(snapped?.x ?? x);
    const pz = clampZ(snapped?.z ?? z);
    const entity = world.createEntity();
    world.add(entity, Position, { x: px, z: pz, heading: 0 });
    world.add(entity, InZone, { zoneId });
    world.add(entity, Loot, {
      itemId: drop.itemId,
      qty: drop.qty,
      ownerCharacterId: owner?.characterId ?? null,
      ownerEntity: owner?.entity ?? null,
      protectUntilMs: owner ? now + rules.protect_s * 1000 : now,
      protectionEnded: owner === null,
      despawnAtMs: now + rules.despawn_s * 1000,
      mobTemplateId: templateId,
      claimMutationId: null,
      claimAuto: false,
      expiryWarned: false,
      droppedTick: clock.tick,
    });
    bus.emit('loot.dropped', {
      entity,
      itemId: drop.itemId,
      qty: drop.qty,
      x: px,
      z: pz,
      ownerEntity: owner?.entity ?? null,
      isProtected: owner !== null,
      mob,
      mobTemplateId: templateId,
    });
  });
  evictOverCap(ctx, zoneId);
}

/**
 * Zone safety cap (M5.md §4.3 step 7): above `max_ground_items` drops in the zone the oldest
 * unclaimed ones go first (`droppedTick`, then entity id) with `loot.removed {evicted}`.
 */
export function evictOverCap(ctx: SimContext, zoneId: string): void {
  const { world, content } = ctx;
  const inZone = world
    .query(Loot, InZone)
    .filter((entity) => world.require(entity, InZone).zoneId === zoneId);
  let excess = inZone.length - content.balance.loot.max_ground_items;
  if (excess <= 0) return;
  const candidates = inZone
    .filter((entity) => world.require(entity, Loot).claimMutationId === null)
    .sort(
      (a, b) => world.require(a, Loot).droppedTick - world.require(b, Loot).droppedTick || a - b,
    );
  for (const entity of candidates) {
    if (excess <= 0) break;
    removeLoot(ctx, entity, 'evicted');
    excess--;
  }
}

/** `loot.removed` + destroy (M5.md §4.3). */
export function removeLoot(
  ctx: SimContext,
  entity: EntityId,
  reason: 'picked_up' | 'despawned' | 'evicted',
): void {
  if (!ctx.world.exists(entity)) return;
  ctx.bus.emit('loot.removed', { entity, reason });
  ctx.world.destroyEntity(entity);
}
