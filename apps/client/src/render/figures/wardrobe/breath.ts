/**
 * R2.4 (ADR 0092): whoever wears a whole set of a family that breathes (`breath` in content/visuals/wardrobe.yaml) shines a little more, and
 * its lines slowly swell and fade. Only a factor of the glow in the material, nothing is drawn anew.
 */
import type { WardrobeBreath } from '@ronnage/content-schema';

/** Brightness of the lines at a moment; `calm` = the same light all the time (`prefers-reduced-motion`). Pure. */
export function breathAt(
  { period_s, low, high }: WardrobeBreath,
  nowMs: number,
  calm: boolean,
): number {
  if (calm) return (low + high) / 2;
  const share = 0.5 - 0.5 * Math.cos((nowMs / 1000 / period_s) * 2 * Math.PI);
  return low + (high - low) * share;
}

export const isCalm = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
