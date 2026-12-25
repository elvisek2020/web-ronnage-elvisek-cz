/**
 * M6.5 (ADR 0085, docs/modules/walkers.md): where the people who walk are now. Their place is `walkPoseAt` of
 * @ronnage/shared at the time of the world with the two numbers of the server (`WalkerState`), so every browser sees them
 * at the same place without a message about it.
 *
 * What is shown never jumps before somebody's eyes. Each walker has a time of its own that runs after the true one along the
 * same road (`easedTime`): news of a hold comes up to a second late, then the walker goes back those few steps; a correction
 * of the clock is a slightly slower or quicker walk. Everybody who asks (figure, plate, click, key, maps, goals of quests)
 * gets this one place.
 *
 * No timer and no frame of its own: a place is worked out when somebody asks, at most once per millisecond.
 */
import type { NpcGuide, NpcGuideWalk } from '@ronnage/content-schema';
import type { WalkersMessage, WalkerStateMessage } from '@ronnage/protocol';
import {
  companionPoseAt,
  walkerTimeOf,
  walkPoseAt,
  type WalkerState,
  type WalkPose,
} from '@ronnage/shared';
import type { GroundPoint } from './contracts';

export interface WalkerPlace extends GroundPoint {
  /** Radians, 0 = +Z. */
  readonly heading: number;
  /** It takes steps now. False at a stop, and while somebody holds it on the road. */
  readonly moving: boolean;
  /** The stop it is on its way to, also while it is held; null = it stands at one. */
  readonly to: string | null;
}

/** Who asks where somebody is; null = it does not walk, it stands where the guide says. */
export interface WalkerSource {
  placeOf(npcId: string): WalkerPlace | null;
  /** Who walks behind it, null = nobody. */
  companionOf(npcId: string): Omit<WalkerPlace, 'to'> | null;
}

/** A walker catches up with its own time by at most this share of the speed; the feet follow, so nobody sees it. */
const EASE = 0.25;
/** Held: the way back to the place where the server stopped it, and the rest of the way there, at the ordinary speed. */
const EASE_HELD = 1;
/** Farther from the truth than this (ms of the road) it is put there: the clock jumped, or it is on time again. */
const JUMP_MS = 4_000;
/** Nobody asked for so long (ms): nobody saw it, so it may be anywhere. */
const UNSEEN_MS = 1_000;
/** So far back (ms of the road) it turns round and walks; less is a step backwards. */
const TURN_BACK_MS = 400;
/** The companion turns by at most this much (rad/s), and sets off once it looks roughly where it goes (rad). */
const COMPANION_TURN = 4;
const COMPANION_AHEAD = 1;
/** It turns after the walker a little before the rope is tight (m) … */
const COMPANION_SLACK_M = 0.6;
/** … and catches up at no more than this (m/s). */
const COMPANION_MPS = 2.6;
/** A rope longer than it should be by more than this: the walker jumped (m). */
const COMPANION_JUMP_M = 4;

const ON_TIME: WalkerState = { delayMs: 0, heldAtMs: null };

/**
 * The time a walker is shown at, `dtMs` after it was shown at `shownMs`: it runs on (or stands, held) and gives way to
 * `targetMs`, the true time of the walker, without a jump. Pure.
 */
export function easedTime(shownMs: number, targetMs: number, dtMs: number, held: boolean): number {
  const next = shownMs + (held ? 0 : dtMs);
  const error = targetMs - next;
  if (Math.abs(error) > JUMP_MS) return targetMs;
  const most = dtMs * (held ? EASE_HELD : EASE);
  return next + Math.max(-most, Math.min(most, error));
}

const wrapAngle = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

interface Companion {
  readonly behindM: number;
  /** A person turns at a stop as the walker does, an animal stays as it came. */
  readonly turnsAtStop: boolean;
  x: number;
  z: number;
  heading: number;
  moving: boolean;
}

interface Walker {
  readonly walk: NpcGuideWalk;
  state: WalkerState;
  /** World time of the newest `walker_state`. */
  toldMs: number;
  /** World time and own time when somebody asked last. */
  askedMs: number;
  shownMs: number;
  /** It goes back more than a step. */
  turnedBack: boolean;
  place: WalkerPlace;
  readonly companion: Companion | null;
}

export class WalkerStore implements WalkerSource {
  private readonly walkers = new Map<string, Walker>();

  /** `worldMs` = `WorldContext.clock`. */
  constructor(
    walks: Iterable<readonly [npcId: string, walk: NpcGuideWalk]>,
    private readonly worldMs: () => number,
  ) {
    for (const [npcId, walk] of walks) {
      this.walkers.set(npcId, {
        walk,
        state: ON_TIME,
        toldMs: Number.NEGATIVE_INFINITY,
        askedMs: Number.NEGATIVE_INFINITY,
        shownMs: 0,
        turnedBack: false,
        place: { x: 0, z: 0, heading: 0, moving: false, to: null },
        companion: walk.companion && {
          behindM: walk.companion.behindM,
          turnsAtStop: walk.companion.kind === 'person',
          x: 0,
          z: 0,
          heading: 0,
          moving: false,
        },
      });
    }
  }

  /** `walkers`: counts as a whole. Whoever it does not name goes by the timetable. */
  applyAll({ worldMs, list }: WalkersMessage): void {
    const told = new Map(list.map((entry) => [entry.npcId, entry]));
    for (const [npcId, walker] of this.walkers) {
      const { delayMs = 0, heldAtMs = null } = told.get(npcId) ?? {};
      walker.state = { delayMs, heldAtMs };
      walker.toldMs = worldMs;
    }
  }

  /** `walker_state`; one older than the known state is ignored. */
  apply({ worldMs, npcId, delayMs, heldAtMs }: WalkerStateMessage): void {
    const walker = this.walkers.get(npcId);
    if (!walker || worldMs < walker.toldMs) return;
    walker.state = { delayMs, heldAtMs };
    walker.toldMs = worldMs;
  }

  placeOf(npcId: string): WalkerPlace | null {
    const walker = this.walkers.get(npcId);
    if (!walker) return null;
    this.advance(walker);
    return walker.place;
  }

  companionOf(npcId: string): Omit<WalkerPlace, 'to'> | null {
    const walker = this.walkers.get(npcId);
    if (!walker?.companion) return null;
    this.advance(walker);
    return walker.companion;
  }

  private advance(walker: Walker): void {
    const now = this.worldMs();
    const dtMs = now - walker.askedMs;
    if (dtMs === 0) return;
    const { state, walk, companion } = walker;
    const target = walkerTimeOf(state, now);
    const held = state.heldAtMs !== null;
    // Also when the clock of the world went back.
    const unseen = !(dtMs > 0 && dtMs <= UNSEEN_MS);
    const before = walker.shownMs;
    const shown = unseen ? target : easedTime(before, target, dtMs, held);
    walker.askedMs = now;
    walker.shownMs = shown;

    const pose = walkPoseAt(walk.plan, shown);
    const back = shown < before && !unseen && Math.abs(shown - before) <= UNSEEN_MS;
    if (!back) walker.turnedBack = false;
    else if (before - target > TURN_BACK_MS) walker.turnedBack = true;
    const { x, z, moving, stop } = pose;
    walker.place = {
      x,
      z,
      heading: walker.turnedBack ? wrapAngle(pose.heading + Math.PI) : pose.heading,
      moving: moving && shown !== before,
      to: stop === null ? (walk.plan.legs[pose.leg]?.to ?? null) : null,
    };
    if (companion) this.lead(companion, walker, pose, unseen, dtMs / 1000);
  }

  /** The companion follows as on a rope: it stands until the rope is tight, and nobody ever walks into it backwards. */
  private lead(
    companion: Companion,
    { walk, shownMs }: Walker,
    leader: WalkPose,
    unseen: boolean,
    dtS: number,
  ): void {
    const { behindM } = companion;
    const dx = leader.x - companion.x;
    const dz = leader.z - companion.z;
    const pull = Math.hypot(dx, dz) - behindM;
    companion.moving = false;
    if (unseen || pull > COMPANION_JUMP_M) {
      const { x, z, heading } = companionPoseAt(walk.plan, shownMs, behindM);
      Object.assign(companion, { x, z, heading });
      return;
    }
    const follows = pull > -COMPANION_SLACK_M && leader.stop === null;
    const wanted =
      follows || pull > 1e-3
        ? Math.atan2(dx, dz)
        : companion.turnsAtStop && leader.stop !== null
          ? leader.heading
          : companion.heading;
    const turn = wrapAngle(wanted - companion.heading);
    const most = COMPANION_TURN * dtS;
    companion.heading = wrapAngle(companion.heading + Math.max(-most, Math.min(most, turn)));
    if (pull <= 1e-3 || Math.abs(turn) > COMPANION_AHEAD) return;
    const share = Math.min(pull, COMPANION_MPS * dtS) / (pull + behindM);
    companion.x += dx * share;
    companion.z += dz * share;
    companion.moving = true;
  }
}

/** Everybody of the guide who walks. */
export function walksOf(guide: NpcGuide | null): (readonly [npcId: string, walk: NpcGuideWalk])[] {
  return Object.values(guide?.zones ?? {}).flatMap((people) =>
    people.flatMap(({ id, walk }) => (walk ? [[id, walk] as const] : [])),
  );
}
