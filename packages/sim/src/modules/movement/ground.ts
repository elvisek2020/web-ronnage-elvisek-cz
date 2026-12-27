/**
 * M4.18 (ADR 0070, docs/milestones/M4.18.md §2.4): ground that hurts, as walkers see it. It costs more than its length, it
 * is never a wall; whoever is at home on it (`GroundProof`) and keyboard steering do not know about it.
 */
import type { EntityId, SimContext } from '../../core';
import { hazardAt, hazardGridFor, InZone, Position, type Point2 } from '../spatial';
import { GroundProof, MovePath } from './components';
import { groundPriceIn, joinAvoided } from './ground-price';
import { STEP_COST, truncatePath, type AvoidedGround, type SearchWindow } from './pathfinding';

type Bounds = Pick<SearchWindow, 'c0' | 'r0' | 'c1' | 'r1'>;

const meets = ({ c0, r0, c1, r1 }: Bounds, win: SearchWindow): boolean =>
  c1 >= win.c0 && c0 <= win.c1 && r1 >= win.r0 && r0 <= win.r1;

/**
 * @internal The ground `entity` goes round in a search inside `win`; undefined when there is none in it (the search is
 * then the same as without this feature) or when the entity minds none of it.
 */
export function avoidedGroundIn(
  ctx: SimContext,
  entity: EntityId,
  zoneId: string,
  win: SearchWindow,
): AvoidedGround | undefined {
  const hurting = groundThatHurtsIn(ctx, entity, zoneId, win);
  const slow = groundThatSlowsIn(ctx, entity, zoneId, win);
  return hurting && slow ? joinAvoided(hurting, slow) : (hurting ?? slow);
}

/** P1: ground with a price of its own (`registerGroundPrice`). */
function groundThatSlowsIn(
  ctx: SimContext,
  entity: EntityId,
  zoneId: string,
  win: SearchWindow,
): AvoidedGround | undefined {
  const price = groundPriceIn(ctx, zoneId);
  if (!price || !meets(price.bounds, win)) return undefined;
  const extra = price
    .extraMetres(ctx, entity)
    .map((metres, code) => (code === 0 ? 0 : Math.round(metres * STEP_COST.straight)));
  return extra.some((cost) => cost > 0) ? { cells: price.cells, extra } : undefined;
}

/** M4.18: ground that hurts. */
function groundThatHurtsIn(
  { content, world }: SimContext,
  entity: EntityId,
  zoneId: string,
  win: SearchWindow,
): AvoidedGround | undefined {
  const grid = hazardGridFor(content, zoneId);
  if (!grid || !meets(grid.bounds, win)) return undefined;
  const proof = world.get(entity, GroundProof)?.ids ?? [];
  const grounds = content.balance.hazards?.grounds ?? {};
  // One metre through it counts as `path_cost_m` more metres; both are the same number of cells.
  const extra = grid.ids.map((id) =>
    proof.includes(id) ? 0 : Math.round((grounds[id]?.path_cost_m ?? 0) * STEP_COST.straight),
  );
  return extra.some((cost) => cost > 0) ? { cells: grid.cells, extra: [0, ...extra] } : undefined;
}

/** True when (x, z) in the entity's zone is ground that hurts and that the entity is not at home on. */
export function avoidsGroundAt(ctx: SimContext, entity: EntityId, x: number, z: number): boolean {
  const { content, world } = ctx;
  const zoneId = world.get(entity, InZone)?.zoneId;
  const grid = zoneId === undefined ? null : hazardGridFor(content, zoneId);
  const hazard = grid ? hazardAt(grid, x, z) : null;
  return hazard !== null && !(world.get(entity, GroundProof)?.ids.includes(hazard) ?? false);
}

/** How much farther a walker goes to end its approach off such ground (m), and how closely the way is looked at. */
const WALK_OFF_M = 1.5;
const LOOK_STEP_M = 0.25;

/**
 * For systems that halt a walker as soon as its target is in reach: true = let it walk on this tick. The entity stands on
 * ground that hurts and its running path leaves it within the next 1.5 m at a point that `inReach` accepts too.
 */
export function isWalkingOffGround(
  ctx: SimContext,
  entity: EntityId,
  inReach: (point: Point2) => boolean,
): boolean {
  const { world } = ctx;
  const path = world.get(entity, MovePath);
  const position = world.get(entity, Position);
  if (!path || !position || !avoidsGroundAt(ctx, entity, position.x, position.z)) return false;
  const line = [{ x: position.x, z: position.z }, ...path.waypoints];
  for (let ahead = LOOK_STEP_M; ahead <= WALK_OFF_M; ahead += LOOK_STEP_M) {
    const cut = truncatePath(line, ahead);
    const point = cut[cut.length - 1] as Point2;
    if (!avoidsGroundAt(ctx, entity, point.x, point.z)) return inReach(point);
  }
  return false;
}
