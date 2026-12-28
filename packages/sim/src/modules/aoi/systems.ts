import type { EntityId, SystemDef } from '../../core';
import { Private } from '../presence';
import { AoiCell, AoiObserver, cellKey } from './components';
import { placeEverybody, seesTheSame } from './memory';
import { hiddenByCharacter } from './queries';

/** More ids than this are left to `sort`: moving them one by one grows with the square of their number. */
const FEW = 128;

/** Mostly a few dozen ids made of nine ascending pieces: moving each one back to its place is quicker than `sort` then. */
function sortAscending(ids: EntityId[]): void {
  if (ids.length > FEW) {
    ids.sort((a, b) => a - b);
    return;
  }
  for (let i = 1; i < ids.length; i++) {
    const id = ids[i]!;
    let j = i;
    while (j > 0 && ids[j - 1]! > id) {
      ids[j] = ids[j - 1]!;
      j -= 1;
    }
    ids[j] = id;
  }
}

/**
 * Once per tick after movement: assigns AoiCell to every entity with Position (hysteresis), then
 * recomputes each observer's visible set (cells within `radius_cells`, incl. itself) and emits
 * `aoi.left` (first) and `aoi.entered`, observers ascending, entities ascending (M2.md §5.4). R2.4: a private entity is seen
 * only by those it belongs to (`mayMeet`, here for all at once). An observer around whom nobody came or went is left at once; whoever has
 * something private is always looked at in full.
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
    const memory = placeEverybody(world, size, hysteresis);
    const { squares, looks } = memory;
    const hiddenOf = hiddenByCharacter(world, world.query(Private, AoiCell));

    // Filled anew for every observer; most of them see what they saw, and nothing of it is kept.
    const visible: EntityId[] = [];
    const left: EntityId[] = [];
    const entered: EntityId[] = [];

    for (const observer of world.query(AoiObserver, AoiCell)) {
      const cell = world.require(observer, AoiCell);
      const seen = world.require(observer, AoiObserver);
      const own = hiddenOf(observer);
      if (own.length === 0 && seesTheSame(memory, observer, seen, cell, radius)) continue;
      const { cx, cz } = cell;
      visible.length = left.length = entered.length = 0;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const square = squares.get(cellKey(cx + dx, cz + dz));
          if (square) for (const entity of square.entities) visible.push(entity);
        }
      }
      for (const entity of own) {
        const at = world.require(entity, AoiCell);
        const isNear = Math.abs(at.cx - cx) <= radius && Math.abs(at.cz - cz) <= radius;
        if (isNear) visible.push(entity);
      }
      sortAscending(visible);

      const previous = seen.visible;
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
      const isSame = left.length === 0 && entered.length === 0;
      const sees = isSame ? seen : { visible: visible.slice() };
      // Something private moves without a trace in the squares.
      if (own.length > 0) looks.delete(observer);
      else looks.set(observer, { cell, observer: sees, at: memory.at });
      if (isSame) continue;

      world.add(observer, AoiObserver, sees);
      for (const entity of left) bus.emit('aoi.left', { observer, entity });
      for (const entity of entered) bus.emit('aoi.entered', { observer, entity });
    }
  },
};
