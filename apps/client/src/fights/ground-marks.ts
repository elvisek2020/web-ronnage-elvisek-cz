/**
 * R2.1 (docs/milestones/R2.md §5, §6): the marks on the ground as the server told of them. Pure: the time (`performance.now()`)
 * is passed in, nothing runs by itself. Who is hit is said by the server alone.
 *
 * V1 (docs/milestones/V1.md): crusts, the only marks that are safe ground, and floods, which spare whoever stands on one (`strikesAt`, `burnsAt`).
 */
import type {
  GroundMarkEndMessage,
  GroundMarkMessage,
  GroundMarkResult,
  GroundMarkShape,
  GroundMarkSide,
} from '@ronnage/protocol';
import { burnsAt, onCrust, strikesAt } from '@ronnage/shared';
import { Signal } from '../host/signal';

/**
 * `warning` = hits once when its time is over; `trap` = waits for the first one who stands in it; `patch` = burns all the
 * time; `pulse` (R2.2) = has hit already and hits again and again until its time is over; `crust` (V1) = safe ground, whoever laid it.
 */
export type GroundMarkKind = 'warning' | 'trap' | 'patch' | 'pulse' | 'crust';

/** V1: what a crust says beyond its place. */
export interface CrustNow {
  /** It fell for the flood that is announced. */
  readonly clod: boolean;
  /** It carries somebody and melts: nothing is left of it at `endsAtMs`, `totalMs` is all it could carry. Null = it holds. */
  readonly melts: { readonly endsAtMs: number; readonly totalMs: number } | null;
  /** It was first heard of then: told again it is the same one. */
  readonly bornAtMs: number;
  /** So old it was then (ms): one that comes into sight does not fall from the sky. */
  readonly bornOldMs: number;
}

/** One mark; it never moves. Times are those of `performance.now()`. */
export interface GroundMark {
  readonly id: number;
  /** Who laid it; he may be dead or out of sight. */
  readonly source: number;
  readonly skillId: string;
  readonly kind: GroundMarkKind;
  /** `mob` = it hits players. */
  readonly side: GroundMarkSide;
  /** Laid by the own character. */
  readonly own: boolean;
  readonly shape: GroundMarkShape;
  readonly x: number;
  readonly z: number;
  /** Radians, 0 = +Z, π/2 = +X. */
  readonly heading: number;
  /** Burning ground (`balance.hazards.grounds`), null = none. */
  readonly hazard: string | null;
  readonly heardAtMs: number;
  /** Share that was filled when it was heard of. */
  readonly heardFilled: number;
  /**
   * Warning: full one round trip before it lands, so „full“ says that a step now comes too late. Trap and patch: when they
   * are over.
   */
  readonly fullAtMs: number;
  /** Trap: harmless until then, null = not a trap. */
  readonly armedAtMs: number | null;
  /** `pulse`: when it hits next as it was heard of, how often from then on, and how far apart. */
  readonly pulse?: { readonly nextAtMs: number; readonly everyMs: number; readonly left: number };
  /** V1: only of a crust. */
  readonly crust?: CrustNow;
  /** V1, only of a flood: the id of its warning, also of the glow that follows it. */
  readonly floodId?: number;
  /** Gone by itself, also when nobody says so (out of sight). */
  readonly goneAtMs: number;
}

/** `ground_mark_end` comes up to a tick after the time is over, and the network may shake it. */
const LATE_MS = 300;
/** More than ever lie around one character; the oldest goes. */
const MAX_MARKS = 64;

/** V1: a clod falls for so long before it lies there (ms). It carries at once: whoever stands under it is safe already. */
export const CLOD_FALLS_MS = 450;
/** One that was older when it was first heard of is no news: it lies there. */
const NEWS_MS = 400;

/** V1: how far a clod has fallen (0-1); 1 for everything that lies there. */
export function fallenShare({ crust }: Pick<GroundMark, 'crust'>, nowMs: number): number {
  if (!crust?.clod || crust.bornOldMs > NEWS_MS) return 1;
  return Math.min(Math.max((nowMs - crust.bornAtMs) / CLOD_FALLS_MS, 0), 1);
}

/** V1: a melting crust cracks so often, the first time when it begins. */
export const CRACK_STEPS = 3;

const kindOf = ({ armedInMs, crust, hazard, pulses }: GroundMarkMessage): GroundMarkKind =>
  crust !== undefined
    ? 'crust'
    : hazard !== undefined
      ? 'patch'
      : armedInMs !== undefined
        ? 'trap'
        : pulses !== undefined
          ? 'pulse'
          : 'warning';

/** V1: how much of a crust has melted (0 = it holds, 1 = nothing is left). */
export function meltedShare({ crust }: Pick<GroundMark, 'crust'>, nowMs: number): number {
  if (!crust?.melts) return 0;
  const { endsAtMs, totalMs } = crust.melts;
  return Math.min(Math.max(1 - (endsAtMs - nowMs) / Math.max(totalMs, 1), 0), 1);
}

/** V1: 0 = it is whole, 1 to `CRACK_STEPS` = it cracks for the first, the second, the last time. */
export function crackStep(mark: Pick<GroundMark, 'crust'>, nowMs: number): number {
  if (!mark.crust?.melts) return 0;
  return Math.min(Math.floor(meltedShare(mark, nowMs) * CRACK_STEPS) + 1, CRACK_STEPS);
}

/** V1: safe ground. */
export const isCrust = (mark: Pick<GroundMark, 'kind'>): boolean => mark.kind === 'crust';

const isFlood = ({ shape }: Pick<GroundMark, 'shape'>): boolean => shape.kind === 'flood';

/** V1: the crusts as the geometry of both sides wants them. */
export interface CrustPlace {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}
export const crustPlaces = (marks: readonly GroundMark[]): CrustPlace[] =>
  marks.flatMap(({ kind, shape, x, z }) =>
    kind === 'crust' && shape.kind === 'circle' ? [{ x, z, r: shape.r }] : [],
  );

const NO_MAP = (): null => null;

/** V1: does this mark hit or burn a player at the point, as it is drawn (without the mercy of the server)? */
function hurtsAt(mark: GroundMark, crusts: readonly CrustPlace[], x: number, z: number): boolean {
  if (mark.side !== 'mob' || mark.kind === 'crust') return false;
  if (mark.hazard === null) return strikesAt(mark, crusts, x, z, 0);
  const fires = [{ hazard: mark.hazard, mark }];
  return burnsAt({ mapAt: NO_MAP, fires, crusts, graceM: 0 }, x, z) !== null;
}

/** R2.2: how often a mark has hit since it was heard of. 0 for every other kind. */
export function strikesOf({ pulse }: Pick<GroundMark, 'pulse'>, nowMs: number): number {
  if (!pulse || nowMs < pulse.nextAtMs) return 0;
  return Math.min(Math.floor((nowMs - pulse.nextAtMs) / pulse.everyMs) + 1, pulse.left);
}

/** R2.2: 0 right after a blow, 1 at the next one. */
export function pulseShare({ pulse }: Pick<GroundMark, 'pulse'>, nowMs: number): number {
  if (!pulse) return 0;
  const { everyMs, left, nextAtMs } = pulse;
  if (strikesOf({ pulse }, nowMs) >= left) return 1;
  const since = (nowMs - nextAtMs) / everyMs;
  return since < 0 ? Math.max(1 + since, 0) : since % 1;
}

/** How much of a mark is filled from its source on (0-1). */
export function filledShare(
  { heardAtMs, heardFilled, fullAtMs }: Pick<GroundMark, 'heardAtMs' | 'heardFilled' | 'fullAtMs'>,
  nowMs: number,
): number {
  if (nowMs >= fullAtMs) return 1;
  const share = Math.max(nowMs - heardAtMs, 0) / (fullAtMs - heardAtMs);
  return heardFilled + (1 - heardFilled) * share;
}

/** Has a trap been armed (everything else always is)? */
export const isArmed = ({ armedAtMs }: Pick<GroundMark, 'armedAtMs'>, nowMs: number): boolean =>
  armedAtMs === null || nowMs >= armedAtMs;

/** What others may ask (`FIGHTS.marks`). */
export interface GroundMarksView {
  /** All that lie there now, oldest first. The same list until something changes. */
  all(nowMs: number): readonly GroundMark[];
  /** One that hits or burns players and holds this point (the drawn shape, without the mercy of the server), null = none. */
  hostileAt(x: number, z: number, nowMs: number): GroundMark | null;
  /** The same of announced attacks only: burning ground has signs of its own. A flood is no matter of leaving, it is asked for by `floodAt`. */
  warningAt(x: number, z: number, nowMs: number): GroundMark | null;
  /** V1: a flood that is announced or glows and would hit this point: whoever stands there has to get onto a crust. */
  floodAt(x: number, z: number, nowMs: number): GroundMark | null;
  /** V1: a crust carries whoever stands there. */
  crustAt(x: number, z: number, nowMs: number): GroundMark | null;
  /** The server said that one is over and how. Not for one whose time ran out unheard, nor when all are dropped. */
  readonly ended: Signal<[mark: GroundMark, result: GroundMarkResult]>['on'];
  /** One was laid, or told once more. */
  readonly laid: Signal<[mark: GroundMark]>['on'];
}

export class GroundMarks implements GroundMarksView {
  private marks: readonly GroundMark[] = [];
  private readonly end_ = new Signal<[mark: GroundMark, result: GroundMarkResult]>();
  readonly ended = this.end_.on;
  private readonly put_ = new Signal<[mark: GroundMark]>();
  readonly laid = this.put_.on;
  /** V1: the last flood each source announced. */
  private readonly floods = new Map<number, number>();

  /** The same id again is the same mark, told once more (`self`, back in sight). Answers what lies there now. */
  put(
    message: GroundMarkMessage,
    nowMs: number,
    { roundTripMs, selfId }: { readonly roundTripMs: number; readonly selfId: number | null },
  ): GroundMark {
    const { id, source, skillId, side, shape, x, z, heading, pulses, remainingMs, totalMs } =
      message;
    const kind = kindOf(message);
    const endsAtMs = nowMs + remainingMs;
    const mark: GroundMark = {
      id,
      source,
      skillId,
      kind,
      side,
      own: side === 'player' && source === selfId,
      shape,
      x,
      z,
      heading,
      hazard: message.hazard ?? null,
      heardAtMs: nowMs,
      heardFilled: totalMs > 0 ? 1 - remainingMs / totalMs : 1,
      fullAtMs: kind === 'warning' ? Math.max(endsAtMs - roundTripMs, nowMs) : endsAtMs,
      armedAtMs: message.armedInMs === undefined ? null : nowMs + message.armedInMs,
      ...(kind === 'pulse' && pulses
        ? {
            pulse: {
              nextAtMs: nowMs + pulses.nextInMs,
              everyMs: pulses.everyMs,
              left: pulses.left,
            },
          }
        : {}),
      ...(message.crust ? { crust: this.crustOf(message, nowMs) } : {}),
      ...(shape.kind === 'flood' ? { floodId: this.floodOf(message, kind) } : {}),
      goneAtMs: endsAtMs + LATE_MS,
    };
    const others = this.marks.filter((other) => other.id !== id);
    this.marks = [...others, mark].slice(-MAX_MARKS);
    this.put_.emit(mark);
    return mark;
  }

  private crustOf({ crust, id, remainingMs, totalMs }: GroundMarkMessage, nowMs: number): CrustNow {
    const before = this.marks.find((mark) => mark.id === id)?.crust;
    const { carriesMs, clod = false } = crust ?? {};
    return {
      clod,
      // It may go sooner, with the flood: then it has cracked only so far.
      melts: carriesMs === undefined ? null : { endsAtMs: nowMs + carriesMs, totalMs },
      bornAtMs: before?.bornAtMs ?? nowMs,
      bornOldMs: before?.bornOldMs ?? (carriesMs === undefined ? totalMs - remainingMs : totalMs),
    };
  }

  /** The glow comes with an id of its own; for the player it is the flood he was warned of. */
  private floodOf({ id, source }: GroundMarkMessage, kind: GroundMarkKind): number {
    if (kind === 'warning') this.floods.set(source, id);
    return this.floods.get(source) ?? id;
  }

  end({ id, result }: GroundMarkEndMessage): void {
    const mark = this.marks.find((other) => other.id === id);
    if (!mark) return;
    this.marks = this.marks.filter((other) => other !== mark);
    this.end_.emit(mark, result);
  }

  /** `self`, another room: whatever still counts is told again. */
  clear(): void {
    if (this.marks.length > 0) this.marks = [];
    this.floods.clear();
  }

  all(nowMs: number): readonly GroundMark[] {
    if (this.marks.some(({ goneAtMs }) => goneAtMs <= nowMs))
      this.marks = this.marks.filter(({ goneAtMs }) => goneAtMs > nowMs);
    return this.marks;
  }

  hostileAt(x: number, z: number, nowMs: number): GroundMark | null {
    return this.first(nowMs, () => true, x, z);
  }

  warningAt(x: number, z: number, nowMs: number): GroundMark | null {
    return this.first(nowMs, (mark) => mark.kind === 'warning' && !isFlood(mark), x, z);
  }

  floodAt(x: number, z: number, nowMs: number): GroundMark | null {
    return this.first(nowMs, isFlood, x, z);
  }

  crustAt(x: number, z: number, nowMs: number): GroundMark | null {
    const holds = ({ shape, ...at }: GroundMark) =>
      shape.kind === 'circle' && onCrust({ x: at.x, z: at.z, r: shape.r }, x, z, 0);
    return this.all(nowMs).find((mark) => isCrust(mark) && holds(mark)) ?? null;
  }

  private first(
    nowMs: number,
    asked: (mark: GroundMark) => boolean,
    x: number,
    z: number,
  ): GroundMark | null {
    const all = this.all(nowMs);
    if (all.length === 0) return null;
    const crusts = crustPlaces(all);
    return all.find((mark) => asked(mark) && hurtsAt(mark, crusts, x, z)) ?? null;
  }
}
