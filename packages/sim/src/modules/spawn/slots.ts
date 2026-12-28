import type { Mob as MobTemplate, RareSpawn, Zone } from '@ronnage/content-schema';
import type { EntityId, SimContext, SimEvents, World } from '../../core';
import { GroundProof, MoveSpeed } from '../movement';
import { InZone, isWalkable, navGridFor, nearestWalkable, Position, type Point2 } from '../spatial';
import { CombatClock, CombatStats, Faction, Health, isAlive } from '../vitals';
import { Mob } from './components';
import { isRareComing, LOOSE_SLOT, spawnStateOf, type Slot, type SpawnArea } from './state';

/**
 * A slot whose area has no walkable spot right now tries again after this long (M3.md §5.5). Not a
 * balance number: it only matters for broken content, which content-build already rejects.
 */
export const SPAWN_RETRY_MS = 5000;

/** Extra search radius (m) of the nearest-walkable fallback of a circle area (M3.md §5.5). */
const CIRCLE_FALLBACK_EXTRA_M = 2;

const TWO_PI = 2 * Math.PI;

/**
 * Resolves the area of a zone spawn entry: `area` = a `mob_area` of the zone's map, else the
 * circle form. Throws for references content-build rejects (area without map, unknown area).
 */
export function resolveArea(ctx: SimContext, zone: Zone, index: number): SpawnArea {
  const spawn = zone.spawns[index];
  if (!spawn) throw new Error(`spawn: zone "${zone.id}" has no spawn #${index}`);
  if ('area' in spawn) {
    const map =
      zone.map !== undefined && Object.hasOwn(ctx.content.maps, zone.map)
        ? ctx.content.maps[zone.map]
        : undefined;
    if (!map) {
      throw new Error(
        `spawn: zone "${zone.id}" spawn #${index} uses area "${spawn.area}" but has no map`,
      );
    }
    const area = map.areas.find((a) => a.kind === 'mob_area' && a.name === spawn.area);
    if (!area) {
      throw new Error(`spawn: map "${map.id}" has no mob_area "${spawn.area}"`);
    }
    return { kind: 'rect', x: area.x, z: area.z, width: area.width, depth: area.depth };
  }
  return { kind: 'circle', x: spawn.center.x, z: spawn.center.z, radius: spawn.radius };
}

/** The corner of its own a rare mob lives in (`RareSpawn.lair`), null = the area of the spawn. */
export function lairOf({ lair }: RareSpawn): SpawnArea | null {
  return lair ? { kind: 'circle', x: lair.center.x, z: lair.center.z, radius: lair.radius } : null;
}

function randomPoint(ctx: SimContext, area: SpawnArea): Point2 {
  if (area.kind === 'rect') {
    const x = ctx.rng.float(area.x, area.x + area.width);
    const z = ctx.rng.float(area.z, area.z + area.depth);
    return { x, z };
  }
  const r = area.radius * Math.sqrt(ctx.rng.next());
  const a = ctx.rng.float(0, TWO_PI);
  return { x: area.x + r * Math.sin(a), z: area.z + r * Math.cos(a) };
}

/** Random walkable point of the area: `spawn_attempts` tries, then the nearest walkable cell. */
function findSpawnPoint(ctx: SimContext, zoneId: string, area: SpawnArea): Point2 | null {
  const grid = navGridFor(ctx.content, zoneId);
  const attempts = ctx.content.balance.spawn.spawn_attempts;
  for (let i = 0; i < attempts; i++) {
    const p = randomPoint(ctx, area);
    if (isWalkable(grid, p.x, p.z)) return p;
  }
  if (area.kind === 'rect') {
    return nearestWalkable(
      grid,
      area.x + area.width / 2,
      area.z + area.depth / 2,
      Math.max(area.width, area.depth),
    );
  }
  return nearestWalkable(grid, area.x, area.z, area.radius + CIRCLE_FALLBACK_EXTRA_M);
}

/**
 * M4.18 (docs/milestones/M4.18.md §4): the living mob of a template in a zone, null when there is none (smallest entity id
 * first). Slow (every mob): for events, not for ticks.
 */
export function livingMobOf(world: World, zoneId: string, templateId: string): EntityId | null {
  for (const entity of world.query(Mob, InZone)) {
    if (world.get(entity, Mob)?.templateId !== templateId || !isAlive(world, entity)) continue;
    if (world.get(entity, InZone)?.zoneId === zoneId) return entity;
  }
  return null;
}

/**
 * M5 (M5.md §4.5): the template of the slot's next mob. A slot with `rare` draws ONE number from
 * the shared stream per spawn attempt (`rng.chance`) and picks the rare template on a hit; slots
 * without `rare` draw nothing, so content without rare spawns keeps its random streams. A rare mob with a lair does not
 * come by chance while one lives or was called: out of sight they would pile up there.
 */
function pickTemplateId(ctx: SimContext, slot: Slot): string {
  // The draw happens either way: a called rare mob (M4.18) never shifts the random stream.
  const { rare } = slot;
  const drawn = rare !== null && ctx.rng.chance(rare.chance);
  if (slot.nextMobId !== undefined) return slot.nextMobId;
  if (!drawn) return slot.mobId;
  const { world } = ctx;
  const isTaken =
    rare.lair !== null &&
    (isRareComing(world, slot.zoneId, rare.mobId) ||
      livingMobOf(world, slot.zoneId, rare.mobId) !== null);
  return isTaken ? slot.mobId : rare.mobId;
}

/** The lair of a rare mob; a hunter may call it into a slot of a neighbour that does not bring it itself (`callRare`). */
function lairIn(world: World, zoneId: string, templateId: string): SpawnArea | null {
  const { slots } = spawnStateOf(world);
  const own = slots.find((slot) => slot.zoneId === zoneId && slot.rare?.mobId === templateId);
  return own?.rare?.lair ?? null;
}

/** PV1: a creature that is not as strong as its template says. */
export interface OwnStrength {
  level: number;
  stats: Partial<Pick<MobTemplate['stats'], 'hp' | 'patk' | 'pdef' | 'mdef'>>;
}

/**
 * Creates one mob entity with every component of a living mob (M3.md §5.5): Mob (home = `point`),
 * Position, InZone, Health, CombatStats, Faction, CombatClock and MoveSpeed. Emits nothing; the
 * caller emits `spawn.mob_spawned` once its own bookkeeping is done. Shared by slot spawns and
 * M5.1 `spawnMobAt` (`slot` -1).
 */
export function createMobEntity(
  ctx: SimContext,
  template: MobTemplate,
  zoneId: string,
  slot: number,
  point: Point2,
  heading: number,
  own?: OwnStrength,
): EntityId {
  const { world } = ctx;
  const stats = { ...template.stats, ...own?.stats };
  const entity = world.createEntity();
  world.add(entity, Mob, {
    ...{ templateId: template.id, slot, homeX: point.x, homeZ: point.z },
    ...(own ? { level: own.level } : {}),
  });
  world.add(entity, Position, { x: point.x, z: point.z, heading });
  world.add(entity, InZone, { zoneId });
  world.add(entity, Health, { hp: stats.hp, maxHp: stats.hp });
  world.add(entity, CombatStats, {
    patk: stats.patk,
    pdef: stats.pdef,
    atkSpeed: stats.atk_speed,
    attackRange: stats.attack_range,
    // M7 (ADR 0031 §8): magic attack / defence for skills.
    matk: stats.matk,
    mdef: stats.mdef,
  });
  world.add(entity, Faction, { id: 'monster' });
  world.add(entity, CombatClock, { lastMs: Number.NEGATIVE_INFINITY });
  world.add(entity, MoveSpeed, { mps: stats.move_speed });
  if (template.hazard_proof) world.add(entity, GroundProof, { ids: template.hazard_proof }); // M4.18
  return entity;
}

/** One mob at a random spot of the area; the caller emits the result once its own bookkeeping is done. Null = no spot. */
function spawnIn(
  ctx: SimContext,
  templateId: string,
  zoneId: string,
  slot: number,
  area: SpawnArea,
): SimEvents['spawn.mob_spawned'] | null {
  const { mobs } = ctx.content;
  const template = Object.hasOwn(mobs, templateId) ? mobs[templateId] : undefined;
  if (!template) throw new Error(`spawn: unknown mob "${templateId}"`);
  const point = findSpawnPoint(ctx, zoneId, area);
  if (!point) return null;
  const heading = ctx.rng.float(0, TWO_PI);
  const entity = createMobEntity(ctx, template, zoneId, slot, point, heading);
  return { entity, templateId: template.id, slot, x: point.x, z: point.z, heading };
}

/**
 * Spawns the slot's next mob now (M3.md §5.5): Mob, Position, InZone, Health, CombatStats,
 * Faction, CombatClock and MoveSpeed, then `spawn.mob_spawned`. Without a walkable spot the slot
 * retries after SPAWN_RETRY_MS. Returns whether a mob was created. M5: the template is the slot's
 * base mob or, by chance, its named rare mob (`pickTemplateId`). A rare mob with a lair goes there without the slot, or
 * its ground would miss an ordinary mob for as long as nobody finds it: the slot brings its base mob as well, at once, or
 * after a call (`callRare` hurried the slot) when that one's own time has passed.
 */
export function spawnSlot(ctx: SimContext, slot: Slot): boolean {
  const { world, content, clock, bus } = ctx;
  const { zoneId } = slot;
  let templateId = pickTemplateId(ctx, slot);
  const lair = templateId === slot.mobId ? null : lairIn(world, zoneId, templateId);
  if (lair) {
    const guest = spawnIn(ctx, templateId, zoneId, LOOSE_SLOT, lair);
    if (!guest) {
      slot.respawnAtMs = clock.nowMs + SPAWN_RETRY_MS;
      return false;
    }
    const isCalled = slot.nextMobId !== undefined;
    delete slot.nextMobId;
    if (isCalled) {
      slot.respawnAtMs = clock.nowMs + (content.mobs[slot.mobId]?.respawn_s ?? 0) * 1000;
    }
    bus.emit('spawn.mob_spawned', guest);
    if (isCalled) return true;
    templateId = slot.mobId;
  }

  const spawned = spawnIn(ctx, templateId, zoneId, slot.index, slot.area);
  if (!spawned) {
    slot.respawnAtMs = clock.nowMs + SPAWN_RETRY_MS;
    return false;
  }
  slot.entity = spawned.entity;
  delete slot.nextMobId;
  slot.templateId = spawned.templateId;
  slot.respawnAtMs = null;
  bus.emit('spawn.mob_spawned', spawned);
  return true;
}
