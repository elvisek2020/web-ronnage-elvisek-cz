/**
 * P1 (docs/milestones/T1.md §7.4, 4): the warning of the sea. In the last minute of the ebb the chain pulls tight once, then a light runs along it from
 * the stone at its end to the beach, again and again until the water comes. All of it follows from the clock of the tide, so a tab that slept is right
 * at once. Pure (tested).
 */
import type { TideNow } from '@ronnage/shared';

/** The chain pulls tight and lets go before the first light (ms). */
export const PULL_MS = 3_000;
const PULL_RISE_MS = 160;
/** One run of the light takes about this long; the warning holds a whole number of them (ms). */
const RUN_MS = 20_000;
/** Shares of the chain that shine before and behind the head of the light: 16 % together. */
export const LIGHT_AHEAD = 0.035;
export const LIGHT_BEHIND = 0.125;

export interface ChainLight {
  /** Head of the light: 0 = the stone, 1 = the beach; null = it is dark. */
  readonly wave: number | null;
  /** 0–1: how tight the chain is pulled. */
  readonly pull: number;
}
export const DARK: ChainLight = { wave: null, pull: 0 };

export function chainLightOf(
  { leftMs, warning }: Pick<TideNow, 'leftMs' | 'warning'>,
  warningMs: number,
): ChainLight {
  if (!warning) return DARK;
  const since = Math.max(0, warningMs - leftMs);
  if (since < PULL_MS) {
    const pull =
      since < PULL_RISE_MS
        ? since / PULL_RISE_MS
        : (1 - (since - PULL_RISE_MS) / (PULL_MS - PULL_RISE_MS)) ** 2;
    return { wave: null, pull };
  }
  const time = Math.max(1, warningMs - PULL_MS);
  const runs = Math.max(1, Math.round(time / RUN_MS));
  const share = (((since - PULL_MS) / time) * runs) % 1;
  // It comes out of the stone and leaves over the beach, it does not jump on and off.
  return { wave: -LIGHT_AHEAD + share * (1 + LIGHT_AHEAD + LIGHT_BEHIND), pull: 0 };
}

/** 0–1: how bright a link at `place` (0 = the stone, 1 = the beach) shines. The shader does the same (`LIGHT_GLSL`). */
export function lightAt(place: number, wave: number | null): number {
  if (wave === null) return 0;
  const behind = wave - place;
  const t = Math.max(0, 1 - (behind < 0 ? -behind / LIGHT_AHEAD : behind / LIGHT_BEHIND));
  return t * t * (3 - 2 * t);
}
export const LIGHT_GLSL = `
float tideLight(float place, float wave) {
  float behind = wave - place;
  float t = clamp(1.0 - (behind < 0.0 ? -behind / ${LIGHT_AHEAD} : behind / ${LIGHT_BEHIND}), 0.0, 1.0);
  return wave < -1.0 ? 0.0 : t * t * (3.0 - 2.0 * t);
}`;
/** The uniform for „no light“. */
export const NO_WAVE = -9;
