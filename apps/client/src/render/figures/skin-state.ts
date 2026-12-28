/**
 * HN, PV1 (ADR 0103): how the skin of a creature is that lets only a part of each blow through. One for the page, as the fire of `ember-state.ts`: the feature `trials`
 * says it, whoever draws the body asks. Nothing said = it is shut and nobody listens.
 */
export interface SkinState {
  /** Every blow counts until then (`performance.now()`). */
  readonly openUntilMs: number;
  /** It stands and hears everything: no part of it moves. */
  readonly listens: boolean;
  /** HN: the helmet has come off; `since` = then, before everybody's eyes, null = it lay there already. */
  readonly bare: { readonly sinceMs: number | null } | null;
}

const SHUT: SkinState = { openUntilMs: 0, listens: false, bare: null };
const skins = new Map<number, SkinState>();

export const setSkin = (id: number, change: Partial<SkinState>): void =>
  void skins.set(id, { ...skinOf(id), ...change });
export const skinOf = (id: number): SkinState => skins.get(id) ?? SHUT;
export const forgetSkins = (): void => skins.clear();

/** It opens at once and shuts slowly enough to be seen (1/s). */
const RATE = { opens: 7, shuts: 3.2 } as const;
/** The light in the seams flickers so long before they shut by themselves (ms). */
const LAST_MS = 2_500;

/** The light in the seams (0-1) of the next frame. Pure. */
export function seamLight(
  before: number,
  { openUntilMs }: Pick<SkinState, 'openUntilMs'>,
  nowMs: number,
  dtS: number,
  calm = false,
): number {
  const leftMs = openUntilMs - nowMs;
  const ends = leftMs > 0 && leftMs < LAST_MS && !calm;
  const goal = leftMs <= 0 ? 0 : ends ? 0.55 + 0.45 * Math.cos(leftMs / 95) : 1;
  const step = dtS * (goal > before ? RATE.opens : RATE.shuts);
  return before + Math.min(Math.max(goal - before, -step), step);
}
