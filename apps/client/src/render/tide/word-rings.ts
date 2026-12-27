/**
 * P4 (docs/milestones/T2.md §7.4, 6): how the three rings of runes on the stone Zpátky glow. The stone belongs to the shoals (`landmarks.ts`), the fight against it to
 * `render/encounters`: that one says it here, that one draws it. One for the page, like the fire of the guardian (`figures/ember-state.ts`).
 */
export type RingLevels = readonly [number, number, number];

/** As everybody sees it: somebody cut it once. */
export const QUIET_RINGS: RingLevels = [0.55, 0.55, 0.55];
/** It has said its word. */
export const SPENT_RINGS: RingLevels = [0.07, 0.07, 0.07];

let levels: RingLevels = QUIET_RINGS;
export const setWordRings = (next: RingLevels): void => void (levels = next);
export const wordRings = (): RingLevels => levels;

const LIT = 1.8;
const DARK = 0.1;
/** The rings are its health: the lowest one goes out last. `health` 0–1. Pure. */
export function ringsOfHealth(health: number): RingLevels {
  const of = (ring: number) => DARK + (LIT - DARK) * Math.min(Math.max(health * 3 - ring, 0), 1);
  return [of(0), of(1), of(2)];
}
