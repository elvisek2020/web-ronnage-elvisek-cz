/**
 * M6.3 `--gather <waystone>` (docs/milestones/M6.3.md §11): the crowd on one square. Clicking bots walk to
 * the nearest stone they know from the start, travel by waystone to the named one and then wander within
 * `GATHER_RADIUS_M` of it, so (almost) everybody is in everybody's view: state traffic grows with the
 * square of the crowd. Pure: the state machine answers "where next" and "travel now"; time and the server
 * stay outside. A bot that is already there (positions persist between runs) just wanders.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type { OwnState } from './walk';
import type { Point } from './nav';

/** Bots wander this far around the stone (m): 90 m across, three cells of the view (32 m each). */
export const GATHER_RADIUS_M = 45;
/** Nearer than this to the stone a bot counts as arrived (m). */
export const GATHER_THERE_M = 70;
/** `waystone_travel` needs the character within `balance.world.waystone_use_radius_m` (5 m). */
const AT_STONE_M = 4;
/** Channel (4 s) and landing; without an end the bot asks again. */
const TRAVEL_TIMEOUT_MS = 9_000;
/** Pause after a refusal (combat, cooldown). */
const RETRY_MS = 4_000;

export class GatherError extends Error {
  override name = 'GatherError';
}

export interface GatherPlan {
  /** Id of the target stone and where it stands. */
  readonly stone: string;
  readonly at: Point;
  /** Stand points at the stones a new character knows, the target excluded. */
  readonly from: readonly Point[];
}

/** The plan for `--gather <stone>`; throws when nobody could travel there from the start. */
export function gatherPlanOf(content: ContentBundle, zoneId: string, stone: string): GatherPlan {
  const stones = content.zones[zoneId]?.waystones ?? [];
  const target = stones.find(({ id }) => id === stone);
  if (!target) {
    throw new GatherError(
      `--gather: ${zoneId} has no waystone "${stone}" (known: ${stones.map(({ id }) => id).join(', ')})`,
    );
  }
  if (!target.known_by_default) {
    throw new GatherError(`--gather: new characters do not know the waystone "${stone}"`);
  }
  // 2.5 m south of a stone: its own cells are blocked, 4 m around it are free (content-build).
  const from = stones
    .filter(({ id, known_by_default }) => known_by_default && id !== stone)
    .map(({ x, z }) => ({ x, z: z + 2.5 }));
  if (from.length === 0) throw new GatherError('--gather: no other stone is known from the start');
  return { stone, at: { x: target.x, z: target.z }, from };
}

export interface GatherCounters {
  travels: number;
  refused: Record<string, number>;
  arrived: boolean;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

export class GatherController {
  readonly counters: GatherCounters = { travels: 0, refused: {}, arrived: false };
  /** Standing still for the channel until then (ms). */
  private channelUntil = 0;
  private retryAt = 0;

  constructor(private readonly plan: GatherPlan) {}

  private there(own: Point): boolean {
    const there = dist(own, this.plan.at) <= GATHER_THERE_M;
    if (there) this.counters.arrived = true;
    return there;
  }

  /** True while the bot must not move (the channel would break). */
  holding(nowMs: number): boolean {
    return nowMs < this.channelUntil;
  }

  /** The stone to travel to now, or null. Called before the walk controller. */
  tick(nowMs: number, own: OwnState | undefined): string | null {
    if (!own || own.moving || this.holding(nowMs) || nowMs < this.retryAt) return null;
    if (this.there(own)) return null;
    if (!this.plan.from.some((point) => dist(point, own) <= AT_STONE_M)) return null;
    this.counters.travels++;
    this.channelUntil = nowMs + TRAVEL_TIMEOUT_MS;
    return this.plan.stone;
  }

  /** The way to the nearest known stone, null once the bot is there (then it wanders around it). */
  next(own: Point): Point | null {
    if (this.there(own)) return null;
    const [first, ...rest] = this.plan.from;
    return rest.reduce((a, b) => (dist(b, own) < dist(a, own) ? b : a), first as Point);
  }

  /** `travel_state` without a destination: the channel ended (arrived or interrupted). */
  onEnded(nowMs: number): void {
    this.channelUntil = 0;
    this.retryAt = nowMs + 500;
  }

  onRejected(nowMs: number, reason: string): void {
    this.counters.refused[reason] = (this.counters.refused[reason] ?? 0) + 1;
    this.channelUntil = 0;
    this.retryAt = nowMs + RETRY_MS;
  }
}
