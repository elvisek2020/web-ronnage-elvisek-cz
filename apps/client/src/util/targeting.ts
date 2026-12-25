/**
 * Pure targeting helpers (M3 §7): ray picking of entities with generous hit volumes and nameplate
 * visibility (Tab: `tab-target.ts`). No three.js, no DOM.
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
  /** M4.19: the hit radius itself, without the generosity (bots: only a click on the body counts). */
  reachM?: number;
}

/** Hit volumes are inflated by this factor so small creatures are easy to click. */
export const PICK_GENEROSITY = 1.35;
/** Smallest hit radius (m). */
export const MIN_PICK_RADIUS_M = 0.6;

/** A ray hit: the entity id and its distance along the (normalised) ray. */
export interface PickHit {
  id: number;
  t: number;
}

/**
 * Nearest entity hit by the ray with its distance along it (`direction` need not be normalised),
 * or null. Each entity is a sphere around the middle of its body with a radius covering its
 * height and width (inflated).
 */
export function pickHit(
  origin: Vec3,
  direction: Vec3,
  candidates: Iterable<PickCandidate>,
): PickHit | null {
  const len = Math.hypot(direction.x, direction.y, direction.z);
  if (!(len > 0)) return null;
  const dx = direction.x / len;
  const dy = direction.y / len;
  const dz = direction.z / len;
  let best: PickHit | null = null;
  for (const c of candidates) {
    const r =
      c.reachM ?? Math.max(Math.max(c.radius, c.height / 2) * PICK_GENEROSITY, MIN_PICK_RADIUS_M);
    const cx = c.x - origin.x;
    const cy = c.y + c.height / 2 - origin.y;
    const cz = c.z - origin.z;
    const along = cx * dx + cy * dy + cz * dz;
    if (along < 0) continue;
    const distSq = cx * cx + cy * cy + cz * cz - along * along;
    if (distSq > r * r) continue;
    if (best === null || along < best.t) best = { id: c.id, t: along };
  }
  return best;
}

/** Nearest entity hit by the ray (`direction` need not be normalised), or null. */
export function pickEntity(
  origin: Vec3,
  direction: Vec3,
  candidates: Iterable<PickCandidate>,
): number | null {
  return pickHit(origin, direction, candidates)?.id ?? null;
}

/**
 * M5 §10.6 + M4.8 click picking: a creature or player hit (`entity`) against a ground drop hit
 * (`loot`). The drop wins when it is nearer along the ray, when nothing else was hit, or when the
 * entity is a dead mob (a drop usually lies right at the corpse, which can only be selected).
 */
export function preferLootHit(
  entity: PickHit | null,
  loot: PickHit | null,
  isDeadMob: (id: number) => boolean,
): number | null {
  if (loot === null) return entity?.id ?? null;
  if (entity === null || loot.t <= entity.t || isDeadMob(entity.id)) return loot.id;
  return entity.id;
}

/** An object this much nearer than a creature or a drop stands clearly in front of it (m). */
export const OBJECT_IN_FRONT_M = 5;

/**
 * M6.1: an object of a quest against what the click hits without it (`preferLootHit`): a living creature,
 * a person and an own drop win when they are at the object (a click in a fight must not walk away, and `G`
 * takes the drop first, too). Another player only when nearer, because many stand around an object and a
 * click just selects them; a corpse never.
 */
export function preferObjectHit(
  object: PickHit | null,
  entity: PickHit | null,
  loot: PickHit | null,
  isDeadMob: (id: number) => boolean,
  isPlayer: (id: number) => boolean,
): number | null {
  const id = preferLootHit(entity, loot, isDeadMob);
  if (object === null) return id;
  const other = id === null || id !== loot?.id ? entity : loot;
  if (id === null || other === null || (other === entity && isDeadMob(id))) return object.id;
  const lead = other === entity && isPlayer(id) ? 0 : OBJECT_IN_FRONT_M;
  return object.t + lead <= other.t ? object.id : id;
}

/**
 * M6.5: the plate of a thing at a person (the chests of a keeper) hangs where his body often stands behind it. Whoever aims
 * at the words means the thing, so the plate wins over a person; a creature, a player or a drop keeps the click.
 */
export function plateOverPerson(
  hit: number | null,
  isPerson: (id: number) => boolean,
  plate: () => number | null,
): number | null {
  return hit !== null && isPerson(hit) ? (plate() ?? hit) : hit;
}

/**
 * A thing that only stands there (rank `last` of `render/world-layer.ts`: a totem of the hall of fame) against what the
 * click hits without it (`hit`, one of `entity`, a drop or an object): it never takes a click meant for a living
 * creature, a person, a drop or an object. It counts before a corpse, and before another player who stands behind it.
 */
export function lastTakesClick(
  thing: PickHit | null,
  hit: number | null,
  entity: PickHit | null,
  isDeadMob: (id: number) => boolean,
  isPlayer: (id: number) => boolean,
): boolean {
  if (thing === null || hit === null || entity?.id !== hit) return false;
  return isDeadMob(hit) || (isPlayer(hit) && thing.t <= entity.t);
}

/**
 * M6.7: what a finger hits (docs/modules/client-touch.md): the candidate whose middle is the nearest to it on the screen,
 * at most `reachPx` away. `finger` and `project` in px of the screen; null = behind the camera.
 */
export function touchHit(
  candidates: Iterable<PickCandidate>,
  finger: { readonly x: number; readonly y: number },
  project: (middle: Vec3) => { readonly x: number; readonly y: number } | null,
  reachPx = Number.POSITIVE_INFINITY,
): number | null {
  let best: number | null = null;
  let bestPx = reachPx;
  for (const { id, x, y, z, height } of candidates) {
    const at = project({ x, y: y + height / 2, z });
    if (!at) continue;
    const px = Math.hypot(at.x - finger.x, at.y - finger.y);
    if (px > bestPx || (px === bestPx && best !== null)) continue;
    best = id;
    bestPx = px;
  }
  return best;
}

/** Nameplates farther than this from the camera focus are hidden (m). */
export const NAMEPLATE_MAX_DISTANCE_M = 40;

/** Whether a nameplate at `distance` (m) from the own character is shown. */
export function nameplateVisible(distance: number, max = NAMEPLATE_MAX_DISTANCE_M): boolean {
  return Number.isFinite(distance) && distance <= max;
}

/**
 * M5 × M4.8: attribute (with the drop's entity id) of a ground-drop label in the label layer above
 * the canvas (`render/loot.ts`). The world pointer handler (`input/pointer.ts`) treats a right
 * press on such a label like one on the drop itself (right click = interact, right drag = camera).
 */
export const LOOT_LABEL_ID_ATTRIBUTE = 'data-loot-id';

/** Right-click shorter than this (px of pointer travel) counts as a click, not a camera drag. */
export const CLICK_MAX_TRAVEL_PX = 5;

/** True when a press that travelled `travelPx` in total is a click (not a drag). */
export function isClick(travelPx: number): boolean {
  return travelPx < CLICK_MAX_TRAVEL_PX;
}
