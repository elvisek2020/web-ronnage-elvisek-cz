/**
 * H1 (docs/modules/client-castle-life.md „Zbroje“): what the suits do when somebody comes: the helmets follow, the nearest salutes, and now and then one asks „Kdo tam?“.
 * Nikdo only looks. A picture of the client for the own character: the server knows of no suit. Pure: places and time come in.
 */
interface Ground {
  readonly x: number;
  readonly z: number;
}
export interface Suit extends Ground {
  readonly yaw: number;
  /** Nikdo: he looks, no more. */
  readonly sits?: true;
}

/** Whoever comes nearer is saluted, whoever goes farther is let go (m). */
const SALUTE_M = [4.2, 5.4] as const;
/** The helmet follows within this distance (m), so far to each side (rad). */
const LOOK_M = 10;
const LOOK_RAD = 1.15;
/** How quickly they move (1/s): stiff ones salute at once, the biggest one takes his time. */
const RATE = { salute: 7, look: 3.2, nobody: 1.3 } as const;
/** One question for all of them, then a pause (ms). */
export const ASK_PAUSE_MS = 45_000;

export interface SuitNow {
  /** 0 = at ease, 1 = the fist lies on the breast. */
  salute: number;
  /** Where the helmet looks, from the front (rad). */
  look: number;
}
export type GarrisonMoment = { readonly kind: 'salutes' | 'asks'; readonly suit: number };

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

export class Garrison {
  readonly now: readonly SuitNow[];
  private readonly saluting: boolean[];
  private askedMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly suits: readonly Suit[]) {
    this.now = suits.map(() => ({ salute: 0, look: 0 }));
    this.saluting = suits.map(() => false);
  }

  /**
   * `self` null = nobody is there, or on the walls over them. `quiet` = no question now (a talk, a fight, a window). `still` = without
   * motion: they are there at once. Returns what happened in this step.
   */
  step(
    self: Ground | null,
    dtS: number,
    nowMs: number,
    quiet: boolean,
    still = false,
  ): GarrisonMoment[] {
    const moments: GarrisonMoment[] = [];
    this.suits.forEach((suit, i) => {
      const now = this.now[i]!;
      const [dx, dz] = self ? [self.x - suit.x, self.z - suit.z] : [0, 0];
      const metres = self ? Math.hypot(dx, dz) : Number.POSITIVE_INFINITY;
      const wasSaluting = this.saluting[i]!;
      const salutes = !suit.sits && metres < SALUTE_M[wasSaluting ? 1 : 0];
      this.saluting[i] = salutes;
      if (salutes && !wasSaluting) {
        moments.push({ kind: 'salutes', suit: i });
        if (!quiet && nowMs - this.askedMs >= ASK_PAUSE_MS) {
          this.askedMs = nowMs;
          moments.push({ kind: 'asks', suit: i });
        }
      }
      // Whoever stands behind it is not looked at: a helmet does not turn round.
      const aside = metres < LOOK_M ? wrap(Math.atan2(dx, dz) - suit.yaw) : 0;
      const look =
        Math.abs(aside) > LOOK_RAD * 1.6 ? 0 : Math.max(-LOOK_RAD, Math.min(LOOK_RAD, aside));
      const share = (rate: number) => (still ? 1 : 1 - Math.exp(-rate * dtS));
      now.salute += ((salutes ? 1 : 0) - now.salute) * share(RATE.salute);
      now.look += (look - now.look) * share(suit.sits ? RATE.nobody : RATE.look);
    });
    return moments;
  }
}
