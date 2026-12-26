import type { EntityId, SystemDef, World } from '../../core';
import { Private } from '../presence';
import { Position } from '../spatial';
import { AoiCell, AoiObserver, cellKey } from './components';
import { hiddenByCharacter } from './queries';

/**
 * Step 1: (re)assigns AoiCell for every entity with a Position. The raw cell is
 * floor(x / size), floor(z / size); an entity that already has a cell switches only after leaving
 * that cell expanded by `hysteresis` on every side. Entities that lost their Position lose
 * their cell. Returns cell -> entities (ascending); R2.4: without the private ones, which hardly anybody may see and
 * nobody has to be asked about for every other pair.
 */
function assignCells(world: World, size: number, hysteresis: number): Map<number, EntityId[]> {
  for (const entity of world.query(AoiCell)) {
    if (!world.has(entity, Position)) world.remove(entity, AoiCell);
  }
  const index = new Map<number, EntityId[]>();
  for (const entity of world.query(Position)) {
    const { x, z } = world.require(entity, Position);
    let cell = world.get(entity, AoiCell);
    if (Number.isFinite(x) && Number.isFinite(z)) {
      const cx = Math.floor(x / size);
      const cz = Math.floor(z / size);
      if (!cell) {
        cell = { cx, cz };
        world.add(entity, AoiCell, cell);
      } else if (cx !== cell.cx || cz !== cell.cz) {
        const outside =
          x < cell.cx * size - hysteresis ||
          x >= (cell.cx + 1) * size + hysteresis ||
          z < cell.cz * size - hysteresis ||
          z >= (cell.cz + 1) * size + hysteresis;
        if (outside) {
          cell = { cx, cz };
          world.add(entity, AoiCell, cell);
        }
      }
    }
    if (!cell) continue; // non-finite position and never placed: not tracked
    if (world.has(entity, Private)) continue;
    const key = cellKey(cell.cx, cell.cz);
    const list = index.get(key);
    if (list) list.push(entity);
    else index.set(key, [entity]);
  }
  return index;
}

/**
 * Once per tick after movement: assigns AoiCell to every entity with Position (hysteresis), then
 * recomputes each observer's visible set (cells within `radius_cells`, incl. itself) and emits
 * `aoi.left` (first) and `aoi.entered`, observers ascending, entities ascending (M2.md §5.4). R2.4: a private entity is seen
 * only by those it belongs to (`mayMeet`, here for all at once).
 */
export const updateSystem: SystemDef = {
  id: 'aoi.update',
  phase: 'post_update',
  order: 0,
  run({ world, bus, content }) {
    const {
      cell_size_m: size,
      radius_cells: radius,
      hysteresis_m: hysteresis,
    } = content.balance.aoi;
    const index = assignCells(world, size, hysteresis);
    const hiddenOf = hiddenByCharacter(world, world.query(Private, AoiCell));

    for (const observer of world.query(AoiObserver, AoiCell)) {
      const { cx, cz } = world.require(observer, AoiCell);
      const visible: EntityId[] = [];
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const list = index.get(cellKey(cx + dx, cz + dz));
          if (list) for (const entity of list) visible.push(entity);
        }
      }
      for (const entity of hiddenOf(observer)) {
        const cell = world.require(entity, AoiCell);
        const isNear = Math.abs(cell.cx - cx) <= radius && Math.abs(cell.cz - cz) <= radius;
        if (isNear) visible.push(entity);
      }
      visible.sort((a, b) => a - b);

      const previous = world.require(observer, AoiObserver).visible;
      const left: EntityId[] = [];
      const entered: EntityId[] = [];
      let i = 0;
      let j = 0;
      while (i < previous.length || j < visible.length) {
        const before = previous[i];
        const now = visible[j];
        if (now === undefined || (before !== undefined && before < now)) {
          left.push(before as EntityId);
          i += 1;
        } else if (before === undefined || now < before) {
          entered.push(now);
          j += 1;
        } else {
          i += 1;
          j += 1;
        }
      }
      if (left.length === 0 && entered.length === 0) continue;

      world.add(observer, AoiObserver, { visible });
      for (const entity of left) bus.emit('aoi.left', { observer, entity });
      for (const entity of entered) bus.emit('aoi.entered', { observer, entity });
    }
  },
};
