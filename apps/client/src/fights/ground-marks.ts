/**
 * R2.1 (docs/milestones/R2.md §5, §6): the marks on the ground as the server told of them. Pure: the time (`performance.now()`)
 * is passed in, nothing runs by itself. Who is hit is said by the server alone.
 */
import type {
  GroundMarkEndMessage,
  GroundMarkMessage,
  GroundMarkResult,
  GroundMarkShape,
  GroundMarkSide,
} from '@ronnage/protocol';
import { insideMark } from '@ronnage/shared';
import { Signal } from '../host/signal';

/**
 * `warning` = hits once when its time is over; `trap` = waits for the first one who stands in it; `patch` = burns all the
 * time; `pulse` (R2.2) = has hit already and hits again and again until its time is over.
 */
export type GroundMarkKind = 'warning' | 'trap' | 'patch' | 'pulse';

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
  /** Gone by itself, also when nobody says so (out of sight). */
  readonly goneAtMs: number;
}

/** `ground_mark_end` comes up to a tick after the time is over, and the network may shake it. */
const LATE_MS = 300;
/** More than ever lie around one character; the oldest goes. */
const MAX_MARKS = 64;

const kindOf = ({ armedInMs, hazard, pulses }: GroundMarkMessage): GroundMarkKind =>
  hazard !== undefined
    ? 'patch'
    : armedInMs !== undefined
      ? 'trap'
      : pulses !== undefined
        ? 'pulse'
        : 'warning';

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
  /** The same of announced attacks only: burning ground has signs of its own. */
  warningAt(x: number, z: number, nowMs: number): GroundMark | null;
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
      goneAtMs: endsAtMs + LATE_MS,
    };
    const others = this.marks.filter((other) => other.id !== id);
    this.marks = [...others, mark].slice(-MAX_MARKS);
    this.put_.emit(mark);
    return mark;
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
  }

  all(nowMs: number): readonly GroundMark[] {
    if (this.marks.some(({ goneAtMs }) => goneAtMs <= nowMs))
      this.marks = this.marks.filter(({ goneAtMs }) => goneAtMs > nowMs);
    return this.marks;
  }

  hostileAt(x: number, z: number, nowMs: number): GroundMark | null {
    return this.all(nowMs).find((mark) => mark.side === 'mob' && insideMark(mark, x, z, 0)) ?? null;
  }

  warningAt(x: number, z: number, nowMs: number): GroundMark | null {
    const hits = ({ kind, side }: GroundMark) => kind === 'warning' && side === 'mob';
    return this.all(nowMs).find((mark) => hits(mark) && insideMark(mark, x, z, 0)) ?? null;
  }
}
