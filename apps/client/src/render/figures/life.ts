/**
 * What somebody who only stands does: breathes, moves the weight, looks at you and for a moment elsewhere, blinks. Pure
 * (chance is passed in), the bones belong to `presence.ts`.
 */

export interface LifeNow {
  /** Where the eyes look besides the viewer (rad, left and up are positive). */
  readonly yaw: number;
  readonly pitch: number;
  /** 0 open … 1 closed. */
  readonly lids: number;
  /** -1 … 1, chest out at 1. */
  readonly breath: number;
  /** -1 … 1, weight on the leg that stands or a little off it. */
  readonly weight: number;
}

/** Somebody who does not move: looks at you, eyes open. */
export const STILL: LifeNow = { yaw: 0, pitch: 0, lids: 0, breath: 0, weight: 0 };

const BREATH_S = 4.6;
const WEIGHT_S = [11.3, 17.9] as const;
/** Down, shut, up (s). */
const BLINK_S = [0.07, 0.04, 0.13] as const;
const BLINK_EVERY_S = [2.2, 5.5] as const;
/** One blink of so many is a double one. */
const DOUBLE = 0.18;
const AT_YOU_S = [4.5, 8] as const;
const AWAY_S = [0.9, 1.9] as const;
/** Places to look at: yaw and pitch (rad). */
const PLACES = [
  [0.42, -0.05],
  [-0.38, 0.03],
  [0.24, 0.16],
  [-0.2, -0.2],
] as const;

const between = ([from, to]: readonly [number, number], chance: number) =>
  from + (to - from) * chance;

/** How far the lids are down `sinceS` after a blink began. */
export function lidsAt(sinceS: number): number {
  const [down, shut, up] = BLINK_S;
  if (sinceS < 0 || sinceS >= down + shut + up) return 0;
  if (sinceS < down) return sinceS / down;
  if (sinceS < down + shut) return 1;
  const open = (sinceS - down - shut) / up;
  return 1 - open * open * (3 - 2 * open);
}

export class Life {
  private timeS = 0;
  private blinkAtS: number;
  private lookUntilS: number;
  private place: readonly [number, number] = [0, 0];

  constructor(private readonly chance: () => number = Math.random) {
    this.blinkAtS = between(BLINK_EVERY_S, chance());
    this.lookUntilS = between(AT_YOU_S, chance());
  }

  step(dtS: number): LifeNow {
    this.timeS += Math.max(dtS, 0);
    const { timeS, chance } = this;
    if (timeS >= this.lookUntilS) {
      const away = this.place[0] === 0;
      this.place = away ? PLACES[Math.floor(chance() * PLACES.length) % PLACES.length]! : [0, 0];
      this.lookUntilS = timeS + between(away ? AWAY_S : AT_YOU_S, chance());
      // Eyes that jump far blink on the way.
      this.blinkAtS = Math.min(this.blinkAtS, timeS + 0.02);
    }
    const since = timeS - this.blinkAtS;
    if (since > BLINK_S[0] + BLINK_S[1] + BLINK_S[2]) {
      this.blinkAtS = timeS + (chance() < DOUBLE ? 0.12 : between(BLINK_EVERY_S, chance()));
    }
    const wave = (periodS: number) => Math.sin((timeS / periodS) * 2 * Math.PI);
    return {
      yaw: this.place[0],
      pitch: this.place[1],
      lids: lidsAt(since),
      breath: wave(BREATH_S),
      weight: 0.6 * wave(WEIGHT_S[0]) + 0.4 * wave(WEIGHT_S[1]),
    };
  }
}
