import type { EntityId, World } from '../../core';
import { Private } from '../presence';
import { Position } from '../spatial';
import { AoiCell, cellKey, type AoiObserver } from './components';

/** One cell of the grid with whoever is in it. It stays when the last one leaves. */
interface Square {
  /** Everybody whom all observers around may see, ascending: without the private ones. */
  readonly entities: EntityId[];
  /** All of them, the private ones too. */
  tracked: number;
  /** The update in which `entities` changed last. */
  changedAt: number;
}

/** Where an entity was found last. */
interface Place {
  /** The very object of then: movement writes a new one with every step. Null = look again. */
  position: Position | null;
  cell: AoiCell | undefined;
  square: Square | null;
  isPrivate: boolean;
}

/** What an observer without private company looked at last. */
interface Look {
  readonly cell: AoiCell;
  readonly observer: AoiObserver;
  readonly at: number;
}

/**
 * @internal What `aoi.update` knows from the last time. Nearly everybody stands still or walks inside a cell, so nearly
 * nothing changes from tick to tick; building the grid and all pictures anew was a quarter of a tick with 300 players.
 * Never shared between worlds, never saved, and nothing depends on it but the time an update takes.
 */
export interface AoiMemory {
  /** Number of the last update. */
  at: number;
  readonly places: Map<EntityId, Place>;
  readonly squares: Map<number, Square>;
  readonly looks: Map<EntityId, Look>;
  /** Squares with somebody in them. */
  occupied: number;
  /** The answers of the world the memory was made from: the same list = nobody came or went. */
  placed: readonly EntityId[] | null;
  tracked: readonly EntityId[] | null;
  hidden: readonly EntityId[];
}

const memories = new WeakMap<World, AoiMemory>();

function aoiMemoryOf(world: World): AoiMemory {
  let memory = memories.get(world);
  if (!memory) {
    memory = {
      at: 0,
      places: new Map(),
      squares: new Map(),
      looks: new Map(),
      occupied: 0,
      placed: null,
      tracked: null,
      hidden: [],
    };
    memories.set(world, memory);
  }
  return memory;
}

function leave(memory: AoiMemory, entity: EntityId, place: Place, at: number): void {
  const { square } = place;
  if (!square) return;
  place.square = null;
  square.tracked -= 1;
  if (square.tracked === 0) memory.occupied -= 1;
  if (place.isPrivate) return;
  square.entities.splice(square.entities.indexOf(entity), 1);
  square.changedAt = at;
}

function enter(memory: AoiMemory, entity: EntityId, place: Place, cell: AoiCell, at: number): void {
  const key = cellKey(cell.cx, cell.cz);
  let square = memory.squares.get(key);
  if (!square) memory.squares.set(key, (square = { entities: [], tracked: 0, changedAt: at }));
  place.square = square;
  if (square.tracked === 0) memory.occupied += 1;
  square.tracked += 1;
  if (place.isPrivate) return;
  const { entities } = square;
  // Ascending; whoever comes last has mostly the highest id.
  let i = entities.length;
  while (i > 0 && entities[i - 1]! > entity) i -= 1;
  entities.splice(i, 0, entity);
  square.changedAt = at;
}

/** Forgets everybody whose cell is gone (destroyed, or without a Position). It counts as a change of the next update. */
function forgetGone(world: World, memory: AoiMemory): void {
  const tracked = world.query(AoiCell);
  if (tracked === memory.tracked) return;
  memory.tracked = tracked;
  for (const [entity, place] of memory.places) {
    if (world.has(entity, AoiCell)) continue;
    leave(memory, entity, place, memory.at + 1);
    memory.places.delete(entity);
    memory.looks.delete(entity);
  }
}

/**
 * The cell for a position: floor(x / size), floor(z / size), but an entity that has a cell keeps it until it leaves that cell
 * expanded by `hysteresis` on every side. Undefined = not finite and never placed.
 */
function cellFor(
  { x, z }: Position,
  cell: AoiCell | undefined,
  size: number,
  hysteresis: number,
): AoiCell | undefined {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return cell;
  const cx = Math.floor(x / size);
  const cz = Math.floor(z / size);
  if (!cell) return { cx, cz };
  if (cx === cell.cx && cz === cell.cz) return cell;
  const outside =
    x < cell.cx * size - hysteresis ||
    x >= (cell.cx + 1) * size + hysteresis ||
    z < cell.cz * size - hysteresis ||
    z >= (cell.cz + 1) * size + hysteresis;
  return outside ? { cx, cz } : cell;
}

/**
 * Step 1 of `aoi.update`: brings AoiCell of every entity with a Position and the squares up to date. Entities that lost
 * their Position lose their cell. R2.4: private ones are in no square's list, hardly anybody may see them and nobody has to be
 * asked about for every other pair.
 */
export function placeEverybody(world: World, size: number, hysteresis: number): AoiMemory {
  const memory = aoiMemoryOf(world);
  const placed = world.query(Position);
  if (placed !== memory.placed) {
    memory.placed = placed;
    for (const entity of world.query(AoiCell)) {
      if (!world.has(entity, Position)) world.remove(entity, AoiCell);
    }
  }
  forgetGone(world, memory);
  const { places } = memory;
  const hidden = world.query(Private);
  if (hidden !== memory.hidden) {
    // Whoever became private (or is no longer) may not have moved.
    for (const list of [memory.hidden, hidden]) {
      for (const entity of list) {
        const place = places.get(entity);
        if (place) place.position = null;
      }
    }
    memory.hidden = hidden;
  }
  memory.at += 1;
  for (const entity of placed) {
    const position = world.get(entity, Position)!;
    let place = places.get(entity);
    if (place?.position === position) continue;
    if (!place) {
      place = { position, cell: world.get(entity, AoiCell), square: null, isPrivate: false };
      places.set(entity, place);
    }
    place.position = position;
    const cell = cellFor(position, place.cell, size, hysteresis);
    const isPrivate = world.has(entity, Private);
    if (cell === place.cell && place.square && isPrivate === place.isPrivate) continue;
    leave(memory, entity, place, memory.at);
    place.isPrivate = isPrivate;
    if (!cell) continue;
    if (cell !== place.cell) world.add(entity, AoiCell, cell);
    place.cell = cell;
    enter(memory, entity, place, cell, memory.at);
  }
  memory.tracked = world.query(AoiCell);
  return memory;
}

/**
 * Cells with somebody in them. Only `aoi.update` writes the memory: whoever was destroyed since is counted out here, never forgotten
 * here, or observers whose turn is still to come in the same update would lose him a tick too early.
 */
export function occupiedCellsOf(world: World): number {
  const memory = memories.get(world);
  const tracked = world.query(AoiCell);
  if (memory && tracked === memory.tracked) return memory.occupied;
  const cells = new Set<number>();
  for (const entity of tracked) {
    const { cx, cz } = world.require(entity, AoiCell);
    cells.add(cellKey(cx, cz));
  }
  return cells.size;
}

/** Has nothing changed around the observer since it looked last (the same cell and squares)? */
export function seesTheSame(
  { looks, squares }: AoiMemory,
  entity: EntityId,
  observer: AoiObserver,
  cell: AoiCell,
  radius: number,
): boolean {
  const look = looks.get(entity);
  if (!look || look.cell !== cell || look.observer !== observer) return false;
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const square = squares.get(cellKey(cell.cx + dx, cell.cz + dz));
      if (square && square.changedAt > look.at) return false;
    }
  }
  return true;
}
