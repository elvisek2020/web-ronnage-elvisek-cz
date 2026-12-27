/**
 * R2.1 (docs/milestones/R2.md §2): a scripted player who reads the ground: he sees a mark, needs a moment, walks out the shortest
 * way and stays out until it is over. Used by the fights (duel.ts, party.ts); marks-fair.test.ts measures the bare times.
 * V1 (ADR 0096): out of a flood he walks onto the nearest crust, and when it melts before the glow falls he hops to the next one.
 */
import {
  burnsAt,
  carrierOf,
  type LaidCrust,
  strikesAt,
  wayOut,
  wayToCrust,
  type PlacedMark,
} from '@ronnage/shared';
import {
  createRng,
  crustsFor,
  crustsOf,
  GroundMark,
  hazardAt,
  hazardGridFor,
  HazardCrust,
  HazardPatch,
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
/** V1: he begins to hop so long before the crust under him is gone, beside the way itself (ms). */
const HOP_MS = 300;

export interface HostileMark {
  id: EntityId;
  place: PlacedMark;
  fromMs: number;
  /** Does the drawn mark hit somebody here? A flood: nobody on a crust. */
  hits: (x: number, z: number) => boolean;
}

/** The marks of creatures that fill up now, ascending by id. */
export function hostileMarks(world: World): HostileMark[] {
  return world.query(GroundMark, Position).flatMap((id) => {
    const { side, shape, heading, fromMs, source } = world.require(id, GroundMark);
    if (side !== 'mob') return [];
    const { x, z } = world.require(id, Position);
    const place = { shape, heading, x, z };
    const crusts = shape.kind === 'flood' ? crustsOf(world, source) : [];
    return [{ id, place, fromMs, hits: (px, pz) => strikesAt(place, crusts, px, pz, 0) }];
  });
}

/** Does something a creature left behind burn `player` at a point? The glow of a flood does, but not on a crust. */
export function burningPatches(
  world: World,
  player: EntityId,
  only: (patch: HazardPatch) => boolean = () => true,
): (at: Point2) => boolean {
  const fires = world.query(HazardPatch, Position).flatMap((id) => {
    const patch = world.require(id, HazardPatch);
    const { shape, heading, hazard } = patch;
    const { x, z } = world.require(id, Position);
    return only(patch) ? [{ hazard, mark: { shape, heading, x, z } }] : [];
  });
  const ground = { mapAt: () => null, fires, crusts: crustsFor(world, player), graceM: 0 };
  return ({ x, z }) => burnsAt(ground, x, z) !== null;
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
  const marks = hostileMarks(world);
  const mark = marks.find(({ hits }) => hits(from.x, from.z));
  if (!mark) return null;
  // One he does not stand in could land on whoever crosses it.
  const beside = marks.filter(({ hits }) => !hits(from.x, from.z));
  const walkable = (x: number, z: number) =>
    isWalkable(grid, x, z) && within({ x, z }) && !beside.some(({ hits }) => hits(x, z));
  const isLeft = (x: number, z: number) => !marks.some(({ hits }) => hits(x, z));
  if (mark.place.shape.kind === 'flood') {
    return wayToCrust(crustsFor(world, player), from, { walkable, free: isLeft, maxM: LOOK_M });
  }
  const glows = burningPatches(world, player, ({ glow }) => glow !== undefined);
  const free = (x: number, z: number) =>
    isLeft(x, z) && (!hazards || hazardAt(hazards, x, z) === null) && !glows({ x, z });
  const shortest = wayOut(mark.place, from, { walkable, free, maxM: LOOK_M, graceM: 0 });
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
  /** V1: did he understand the last flood? */
  private readsFlood = false;
  /** V1: the glow in which he has hopped too early already (`hopsAfterMs`). */
  private hoppedIn: EntityId | null = null;
  /** Where the fight began. */
  private readonly home: Point2;

  constructor(
    private readonly sim: Simulation,
    private readonly player: EntityId,
    private readonly share: number,
    seed: number,
    private readonly within?: (at: Point2) => boolean,
    /** V1: he does not wait until his crust is nearly gone, but hops so long after its first crack (ms). */
    private readonly hopsAfterMs = Infinity,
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
    for (const { id, place } of seen) {
      const does = this.leaves(id);
      if (place.shape.kind === 'flood') this.readsFlood = does;
    }
    const isIn = seen.some(
      ({ id, fromMs, hits }) =>
        this.leaves(id) && clock.nowMs - fromMs >= ANSWER_MS && hits(own.x, own.z),
    );
    const next = isIn || !this.readsFlood ? null : this.nextCrust();
    if (!isIn && !next) {
      this.isLeaving = false;
      return false;
    }
    if (this.isLeaving && isMoving(world, player)) return true;
    const to = next ?? nearestWayOut(sim, player, this.home, this.within);
    if (!to) return false;
    this.isLeaving = true;
    sim.enqueue({
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: to.x, z: to.z, seq: 1 },
    });
    return true;
  }

  /** V1: he has understood the flood that is announced or glows and stands on a crust: there he stays and fights on. */
  staysPut(): boolean {
    const { world } = this.sim;
    if (!this.readsFlood) return false;
    const isFlooded =
      hostileMarks(world).some(({ place }) => place.shape.kind === 'flood') ||
      world.query(HazardPatch).some((patch) => world.require(patch, HazardPatch).glow);
    const { x, z } = world.require(this.player, Position);
    return isFlooded && carrierOf(crustsFor(world, this.player), x, z, 0) !== null;
  }

  /** V1: where he goes while the ground glows: onto a crust when he stands on none, and to the next one before his own is gone. */
  private nextCrust(): Point2 | null {
    const { sim, player } = this;
    const { world, clock, content } = sim;
    const [glowId] = world.query(HazardPatch).filter((id) => {
      const patch = world.require(id, HazardPatch);
      return patch.glow && clock.nowMs < patch.untilMs;
    });
    if (glowId === undefined) return null;
    const glow = world.require(glowId, HazardPatch);
    const { x, z } = world.require(player, Position);
    const crusts = crustsFor(world, player);
    const own = carrierOf(crusts, x, z, 0);
    const leftMs = own ? world.require(own.id, HazardCrust).untilMs - clock.nowMs : 0;
    // Until the end of the glow a hair of it does not matter.
    if (own && clock.nowMs + leftMs + HOP_MS >= glow.untilMs) return null;
    const isHasty =
      this.hoppedIn !== glowId &&
      own?.carriesSinceMs !== undefined &&
      clock.nowMs - own.carriesSinceMs >= this.hopsAfterMs;
    const others = crusts.filter((crust: LaidCrust) => crust.id !== own?.id);
    const grid = navGridFor(content, world.require(player, InZone).zoneId);
    const isMarked = (at: Point2) => hostileMarks(world).some(({ hits }) => hits(at.x, at.z));
    // Out of a mark he is led by `nearestWayOut`; into one that is about to strike he does not hop.
    const walkable = (px: number, pz: number) =>
      isWalkable(grid, px, pz) &&
      (this.within?.({ x: px, z: pz }) ?? true) &&
      !isMarked({ x: px, z: pz });
    const way = wayToCrust(others, { x, z }, { walkable, maxM: LOOK_M });
    if (!way || way.m === 0) return null;
    const wayMs = (1000 * way.m) / content.balance.movement.player_speed_mps;
    if (leftMs > wayMs + HOP_MS && !isHasty) return null;
    if (isHasty) this.hoppedIn = glowId;
    return way;
  }
}
