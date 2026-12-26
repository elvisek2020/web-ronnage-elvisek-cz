/**
 * R2.1 (docs/milestones/R2.md §2): a scripted player who reads the ground: he sees a mark, needs a moment, walks out the shortest
 * way and stays out until it is over. Used by the fights (duel.ts, party.ts); marks-fair.test.ts measures the bare times.
 */
import { insideMark, wayOut, type PlacedMark } from '@ronnage/shared';
import {
  createRng,
  GroundMark,
  hazardAt,
  hazardGridFor,
  InZone,
  isMoving,
  isWalkable,
  MOVEMENT_COMMANDS,
  navGridFor,
  Position,
  type EntityId,
  type Point2,
  type Rng,
  type Simulation,
  type World,
} from '@ronnage/sim';

/** From the first moment of a mark or a cast to the command at the server: a round trip of 200 ms and 600 ms to understand it. */
export const ANSWER_MS = 800;
/** Longest way out he looks for (m). */
const LOOK_M = 12;

/** The marks of creatures that fill up now, ascending by id. */
export function hostileMarks(world: World): { id: EntityId; place: PlacedMark; fromMs: number }[] {
  return world.query(GroundMark, Position).flatMap((id) => {
    const { side, shape, heading, fromMs } = world.require(id, GroundMark);
    if (side !== 'mob') return [];
    const { x, z } = world.require(id, Position);
    return [{ id, place: { shape, heading, x, z }, fromMs }];
  });
}

/** Directions tried around him, and how much farther (m) than the shortest way he goes to stay where the fight is. */
const DIRECTIONS = 24;
const SPARE_M = 0.7;
const STEP_M = 0.1;

/**
 * Where somebody walks who wants out of every mark he sees (the drawn shapes, not the smaller judged ones): the shortest way,
 * or with `near` one about as short that ends nearer to there. Whoever always steps straight back leads the creature out of its
 * home, and a strong one heals. R2.4: never out of `within` (the arena of a private fight).
 */
export function nearestWayOut(
  sim: Simulation,
  player: EntityId,
  near?: Point2,
  within: (at: Point2) => boolean = () => true,
): Point2 | null {
  const { world, content } = sim;
  const { zoneId } = world.require(player, InZone);
  const grid = navGridFor(content, zoneId);
  const hazards = hazardGridFor(content, zoneId);
  const from = world.require(player, Position);
  const places = hostileMarks(world).map(({ place }) => place);
  const mark = places.find((place) => insideMark(place, from.x, from.z, 0));
  if (!mark) return null;
  // One he does not stand in could land on whoever crosses it.
  const beside = places.filter((place) => !insideMark(place, from.x, from.z, 0));
  const walkable = (x: number, z: number) =>
    isWalkable(grid, x, z) &&
    within({ x, z }) &&
    !beside.some((place) => insideMark(place, x, z, 0));
  const free = (x: number, z: number) =>
    !places.some((place) => insideMark(place, x, z, 0)) &&
    (!hazards || hazardAt(hazards, x, z) === null);
  const shortest = wayOut(mark, from, { walkable, free, maxM: LOOK_M, graceM: 0 });
  if (!shortest || !near) return shortest;
  let best: Point2 = shortest;
  for (let i = 0; i < DIRECTIONS; i++) {
    const angle = (2 * Math.PI * i) / DIRECTIONS;
    for (let m = STEP_M; m <= shortest.m + SPARE_M; m += STEP_M) {
      const to = { x: from.x + m * Math.sin(angle), z: from.z + m * Math.cos(angle) };
      if (!walkable(to.x, to.z)) break;
      if (!free(to.x, to.z)) continue;
      if (distance(to, near) < distance(best, near)) best = to;
      break;
    }
  }
  return best;
}

const distance = (a: Point2, b: Point2): number => Math.hypot(a.x - b.x, a.z - b.z);

/** What the player does with the marks of one fight. `share` = how many of them he leaves (0 to 1), by a stream of his own. */
export class Dodger {
  private readonly rng: Rng;
  private readonly decided = new Map<EntityId, boolean>();
  private isLeaving = false;
  /** Where the fight began. */
  private readonly home: Point2;

  constructor(
    private readonly sim: Simulation,
    private readonly player: EntityId,
    private readonly share: number,
    seed: number,
    private readonly within?: (at: Point2) => boolean,
  ) {
    this.rng = createRng(seed ^ 0x6d61_726b);
    const { x, z } = sim.world.require(player, Position);
    this.home = { x, z };
  }

  /** Whether he is somebody who leaves this mark: decided once, when he sees it. */
  leaves(mark: EntityId): boolean {
    const known = this.decided.get(mark);
    if (known !== undefined) return known;
    const does = this.rng.next() < this.share;
    this.decided.set(mark, does);
    return does;
  }

  /** Before every step. True = he is on his way out and does nothing else. */
  act(): boolean {
    const { sim, player } = this;
    const { world, clock } = sim;
    const own = world.require(player, Position);
    const seen = hostileMarks(world);
    for (const { id } of seen) this.leaves(id);
    const isIn = seen.some(
      ({ id, place, fromMs }) =>
        this.leaves(id) && clock.nowMs - fromMs >= ANSWER_MS && insideMark(place, own.x, own.z, 0),
    );
    if (!isIn) {
      this.isLeaving = false;
      return false;
    }
    if (this.isLeaving && isMoving(world, player)) return true;
    const to = nearestWayOut(sim, player, this.home, this.within);
    if (!to) return false;
    this.isLeaving = true;
    sim.enqueue({
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: to.x, z: to.z, seq: 1 },
    });
    return true;
  }
}
