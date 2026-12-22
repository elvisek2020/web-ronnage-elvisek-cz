import type { SimContext, SystemDef } from '../../core';
import { grantXp } from '../progression';
import { Position } from '../spatial';
import { isAlive } from '../vitals';
import { Discoveries, DiscoveryEntered, DiscoveryUnknown } from './components';
import { insertSorted, zoneOfEntity } from './zone';

function scan(ctx: SimContext): void {
  const { world, content, clock, bus } = ctx;
  const rules = content.balance.world;
  if (!rules || clock.tick % rules.discovery_check_interval_ticks !== 0) return;
  const radius = rules.waystone_discover_radius_m;
  for (const entity of world.query(Discoveries, Position)) {
    if (!isAlive(world, entity)) continue;
    // Spawned this tick: its stored discoveries arrive with the next tick's restore.
    if (world.get(entity, DiscoveryEntered)?.tick === clock.tick) continue;
    // Stored set unknown (load failed): pause, so nothing stored is found (and paid) again.
    if (world.has(entity, DiscoveryUnknown)) continue;
    const zone = zoneOfEntity(world, content, entity);
    if (!zone) continue;
    const { x, z } = world.require(entity, Position);
    for (const stone of zone.waystones ?? []) {
      if (stone.known_by_default) continue;
      const found = world.require(entity, Discoveries);
      if (found.waystones.includes(stone.id)) continue;
      const dx = stone.x - x;
      const dz = stone.z - z;
      if (Math.sqrt(dx * dx + dz * dz) > radius) continue;
      world.add(entity, Discoveries, {
        ...found,
        waystones: insertSorted(found.waystones, stone.id),
      });
      bus.emit('discovery.found', { entity, kind: 'waystone', id: stone.id, xp: 0 });
    }
    for (const area of zone.areas) {
      if (area.discover === undefined && area.vista === undefined) continue;
      const r = area.rect;
      if (x < r.x || x >= r.x + r.width || z < r.z || z >= r.z + r.depth) continue;
      // Discovery XP may level the character up and its events may run other modules: re-read.
      if (!world.exists(entity) || !isAlive(world, entity)) break;
      const found = world.require(entity, Discoveries);
      if (found.landmarks.includes(area.id)) continue;
      world.add(entity, Discoveries, {
        ...found,
        landmarks: insertSorted(found.landmarks, area.id),
      });
      const xp = area.discover?.xp ?? 0;
      if (xp > 0) grantXp(ctx, entity, xp, 0, null);
      bus.emit('discovery.found', { entity, kind: 'landmark', id: area.id, xp });
    }
  }
}

/**
 * `discovery.scan` (post_update, order 20; M6.2.md §6.2): every
 * `balance.world.discovery_check_interval_ticks` ticks (tick % interval === 0) and only when
 * `balance.world` exists, for each living player character with `Discoveries` (ascending entity
 * id; not in the tick the entity entered, whose `discovery.restore` runs only next tick): every
 * zone waystone within `waystone_discover_radius_m` (Euclidean, centre to Position)
 * that is neither stored nor `known_by_default` is added and `discovery.found {kind: 'waystone',
 * xp: 0}` emitted (stones in content order); then every area with `discover` or `vista` whose
 * rect contains the position (half-open like `areaAt`; all of them, not first-match) and is not
 * yet known is added (entities marked `DiscoveryUnknown` by a restore with `unknown: true` are
 * skipped until a restore clears it); a `discover.xp > 0` grants XP via `progression.grantXp(ctx, entity, xp, 0,
 * null)` BEFORE `discovery.found {kind: 'landmark', xp}` is emitted. Draws no rng.
 */
export const scanSystem: SystemDef = {
  id: 'discovery.scan',
  phase: 'post_update',
  order: 20,
  run(ctx) {
    scan(ctx);
  },
};
