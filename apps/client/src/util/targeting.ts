/**
 * Pure targeting helpers (M3 §7): ray picking of entities with generous hit volumes, Tab cycling
 * through the nearest alive mobs and nameplate visibility. No three.js, no DOM.
 */

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** A pickable entity: a vertical body standing at `(x, y, z)`. */
export interface PickCandidate {
  id: number;
  x: number;
  /** Ground height under the entity. */
  y: number;
  z: number;
  /** Horizontal radius (m) and height (m) of the body (after scale). */
  radius: number;
  height: number;
}

/** Hit volumes are inflated by this factor so small creatures are easy to click. */
export const PICK_GENEROSITY = 1.35;
/** Smallest hit radius (m). */
export const MIN_PICK_RADIUS_M = 0.6;

/**
 * Nearest entity hit by the ray (`direction` need not be normalised), or null. Each entity is a
 * sphere around the middle of its body with a radius covering its height and width (inflated).
 */
export function pickEntity(
  origin: Vec3,
  direction: Vec3,
  candidates: Iterable<PickCandidate>,
): number | null {
  const len = Math.hypot(direction.x, direction.y, direction.z);
  if (!(len > 0)) return null;
  const dx = direction.x / len;
  const dy = direction.y / len;
  const dz = direction.z / len;
  let best: number | null = null;
  let bestT = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const r = Math.max(Math.max(c.radius, c.height / 2) * PICK_GENEROSITY, MIN_PICK_RADIUS_M);
    const cx = c.x - origin.x;
    const cy = c.y + c.height / 2 - origin.y;
    const cz = c.z - origin.z;
    const along = cx * dx + cy * dy + cz * dz;
    if (along < 0) continue;
    const distSq = cx * cx + cy * cy + cz * cz - along * along;
    if (distSq > r * r) continue;
    if (along < bestT) {
      bestT = along;
      best = c.id;
    }
  }
  return best;
}

export interface TabCandidate {
  id: number;
  x: number;
  z: number;
  dead: boolean;
}

/** Tab only considers mobs within this distance (m) of the own character. */
export const TAB_RANGE_M = 40;

/**
 * Next Tab target: alive candidates within `range` sorted by distance to `self` (ties by id). With
 * no current target (or one not in that list) the nearest is chosen; otherwise the next farther
 * one, wrapping around. Null when nothing qualifies.
 */
export function nextTabTarget(
  candidates: Iterable<TabCandidate>,
  self: { x: number; z: number },
  current: number | null,
  range = TAB_RANGE_M,
): number | null {
  const sorted: Array<{ id: number; d: number }> = [];
  for (const c of candidates) {
    if (c.dead) continue;
    const d = Math.hypot(c.x - self.x, c.z - self.z);
    if (d <= range) sorted.push({ id: c.id, d });
  }
  if (sorted.length === 0) return null;
  sorted.sort((a, b) => a.d - b.d || a.id - b.id);
  const index = current === null ? -1 : sorted.findIndex((c) => c.id === current);
  return (sorted[(index + 1) % sorted.length] as { id: number }).id;
}

/** Nameplates farther than this from the camera focus are hidden (m). */
export const NAMEPLATE_MAX_DISTANCE_M = 40;

/** Whether a nameplate at `distance` (m) from the own character is shown. */
export function nameplateVisible(distance: number, max = NAMEPLATE_MAX_DISTANCE_M): boolean {
  return Number.isFinite(distance) && distance <= max;
}

/** Right-click shorter than this (px of pointer travel) counts as a click, not a camera drag. */
export const CLICK_MAX_TRAVEL_PX = 5;

/** True when a press that travelled `travelPx` in total is a click (not a drag). */
export function isClick(travelPx: number): boolean {
  return travelPx < CLICK_MAX_TRAVEL_PX;
}
