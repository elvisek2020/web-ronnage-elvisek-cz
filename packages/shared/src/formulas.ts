/**
 * Game formulas. Pure functions parameterised by balance constants from content/balance.yaml —
 * never hard-code tuning numbers here (PRD §6).
 */
import type { XpCurve } from '@ronnage/content-schema';

function assertLevel(level: number, min: number, max: number): void {
  if (!Number.isInteger(level) || level < min || level > max) {
    throw new RangeError(`level must be an integer in ${min}..${max}, got ${level}`);
  }
}

/** XP needed to advance from `level` to `level + 1`: round(base * level^exponent). Throws outside 1..max_level-1. */
export function xpToNext(level: number, curve: XpCurve): number {
  assertLevel(level, 1, curve.max_level - 1);
  return Math.round(curve.base * level ** curve.exponent);
}

/** Table indexed by level (index 0 unused): `table[L] = xpToNext(L)` for L in 1..max_level-1. */
export function buildXpTable(curve: XpCurve): readonly number[] {
  const table = [0];
  for (let level = 1; level < curve.max_level; level++) table.push(xpToNext(level, curve));
  return table;
}

/** Total XP accumulated from level 1 needed to reach `level` (0 for level 1). Throws outside 1..max_level. */
export function totalXpForLevel(level: number, curve: XpCurve): number {
  assertLevel(level, 1, curve.max_level);
  let total = 0;
  for (let l = 1; l < level; l++) total += xpToNext(l, curve);
  return total;
}

/** Level reached with `totalXp` accumulated from level 1, capped at max_level. Throws on negative/non-finite XP. */
export function levelForTotalXp(totalXp: number, curve: XpCurve): number {
  if (!Number.isFinite(totalXp) || totalXp < 0) {
    throw new RangeError(`totalXp must be a finite number >= 0, got ${totalXp}`);
  }
  let level = 1;
  let remaining = totalXp;
  while (level < curve.max_level) {
    const needed = xpToNext(level, curve);
    if (remaining < needed) break;
    remaining -= needed;
    level++;
  }
  return level;
}
