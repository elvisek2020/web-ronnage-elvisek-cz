/**
 * Drops of a killed mob (docs/milestones/M5.md §4.3 "Drops", ADR 0028): owner by damage tally,
 * drop table rolls with an Rng derived from the (keyed) seed, the tick and the mob (never the shared
 * stream), positions on a golden-angle spiral snapped to walkable cells, and the zone cap.
 */
import type { DropTable } from '@ronnage/content-schema';
import { activeParty, isBetterPiece } from '@ronnage/shared';
import { createRng, type EntityId, type Rng, type SimContext, type World } from '../../core';
import { equippedItemOf } from '../inventory';
import { crewOf, takeTurn, withAHand } from '../party';
import { findPlayerEntity, Player } from '../presence';
import { Level } from '../progression';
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

interface Claim {
  characterId: string;
  damage: number;
  reachedTick: number;
  entity: EntityId;
}

/** The claims that count: those of real players, or of bots when nobody else has any. */
function claimsOf(world: World, mob: EntityId): Claim[] {
  const claims = Object.entries(world.get(mob, DamageTally)?.byCharacter ?? {});
  const players = claims.filter(([, claim]) => claim.bot !== true);
  return (players.length > 0 ? players : claims).map(([characterId, claim]) => ({
    characterId,
    ...claim,
  }));
}

/** The largest claim (ties: smaller `reachedTick`, then smaller entity id). */
function topOf<C extends Claim>(claims: readonly C[]): C | null {
  let best: C | null = null;
  for (const claim of claims) {
    if (
      best === null ||
      claim.damage > best.damage ||
      (claim.damage === best.damage &&
        (claim.reachedTick < best.reachedTick ||
          (claim.reachedTick === best.reachedTick && claim.entity < best.entity)))
    ) {
      best = claim;
    }
  }
  return best;
}

/**
 * D1 (docs/milestones/D1.md §4.5): the claims of a crew count together against everybody else. When it has the largest one, these are its members with a hand, who
 * share the drops; null = the rules of today, also when none of them is here any more.
 */
function winningCrew(ctx: SimContext, mob: EntityId): readonly EntityId[] | null {
  const together: (Claim & { crew: readonly string[] | null })[] = [];
  for (const claim of claimsOf(ctx.world, mob)) {
    const crew = crewOf(ctx, mob, claim.characterId);
    const known = crew && together.find((one) => one.crew === crew);
    if (!known) {
      together.push({ ...claim, crew });
      continue;
    }
    known.damage += claim.damage;
    known.reachedTick = Math.max(known.reachedTick, claim.reachedTick);
    known.entity = Math.min(known.entity, claim.entity);
  }
  const best = topOf(together);
  if (!best?.crew) return null;
  const hands = withAHand(ctx, mob, best.characterId);
  return hands.length > 0 ? hands : null;
}

const ownerAt = (world: World, entity: EntityId): LootOwner | null => {
  const player = world.get(entity, Player);
  return player ? { characterId: player.characterId, entity } : null;
};

interface DropOwner {
  owner: LootOwner | null;
  /** A thing the others of the bond hear of. */
  shared: boolean;
}

/** For whom a wearable piece is: 0 = it is better than what he wears, 1 = he may wear it (soon), 2 = it does not suit him. Everything else is the same for everybody. */
function rankFor(ctx: SimContext, itemId: string): (entity: EntityId) => number {
  const { world, content } = ctx;
  const item = Object.hasOwn(content.items, itemId) ? content.items[itemId] : undefined;
  const { slot } = item ?? {};
  if (!item || !slot) return () => 0;
  const above = activeParty(content.balance)?.loot.wear_above_level ?? 0;
  return (entity) => {
    const classId = world.get(entity, Player)?.classId;
    const level = world.get(entity, Level)?.level ?? 1;
    if (item.classes && !item.classes.some((one) => one === classId)) return 2;
    if (item.req_level - level > above) return 2;
    const worn = equippedItemOf(world, entity, slot)?.itemId;
    const isBetter = isBetterPiece(
      item.stats,
      worn === undefined ? undefined : content.items[worn]?.stats,
    );
    return isBetter ? 0 : 1;
  };
}

/**
 * Who gets each drop of the kill, in their order: today one owner everything, in a crew by turns. What suits only some is given first, and the rest in an order the roll of
 * the kill draws (after its last roll, so what falls is the same for everybody): the same two things would always go to the same two people else.
 */
function ownersOf(
  ctx: SimContext,
  mob: EntityId,
  killer: EntityId | null,
  drops: readonly RolledDrop[],
  rng: Rng,
): DropOwner[] {
  const { world, content } = ctx;
  const crew = winningCrew(ctx, mob);
  if (!crew || crew.length < 2) {
    const [only] = crew ?? [];
    const owner = only === undefined ? lootOwnerOf(ctx, mob, killer) : ownerAt(world, only);
    return drops.map(() => ({ owner, shared: false }));
  }
  const given = drops.map(({ itemId }, i) => {
    const rank = rankFor(ctx, itemId);
    const ranks = crew.map(rank);
    const isPicky = ranks.some((one) => one !== ranks[0]);
    return { i, itemId, rank, isPicky, order: drops.length > 1 ? rng.next() : 0 };
  });
  given.sort((a, b) => Number(b.isPicky) - Number(a.isPicky) || a.order - b.order);
  const owners: DropOwner[] = [];
  for (const { i, itemId, rank } of given) {
    const isMoney = itemId === content.balance.currency.id;
    const next = takeTurn(ctx, isMoney ? 'money' : 'thing', crew, rng, rank);
    owners[i] = { owner: next === null ? null : ownerAt(world, next), shared: !isMoney };
  }
  return owners;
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
  const best = topOf(claimsOf(world, mob));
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

  const rng = createRng(lootRollSeed(ctx, clock.tick, mob));
  const drops = rollDropTable(table, content.balance.currency.id, rng);
  if (drops.length === 0) {
    world.remove(mob, DamageTally);
    return;
  }
  const owners = ownersOf(ctx, mob, killer, drops, rng);
  world.remove(mob, DamageTally);

  const rules = content.balance.loot;
  const grid = navGridFor(content, zoneId);
  const snapRadius = content.balance.movement.snap_radius_m;
  const now = clock.nowMs;
  const clampX = (v: number): number => Math.min(Math.max(v, 0), zone.size.width);
  const clampZ = (v: number): number => Math.min(Math.max(v, 0), zone.size.depth);
  drops.forEach((drop, i) => {
    const { owner = null, shared = false } = owners[i] ?? {};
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
      ...(shared ? { shared } : {}),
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
