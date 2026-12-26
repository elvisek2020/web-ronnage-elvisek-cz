/** R3 (docs/milestones/R3.md §7.3): how hard a mark on the ground strikes the own character at most. */
import type { SkillCatalogEntry } from '@ronnage/content-schema';
import { resolveSkillDamage } from '@ronnage/shared';
import type { MarkBlows } from './mark-blows-build';

export type { MarkBlows } from './mark-blows-build';

/** Null outside a Vite build. */
export function bakedMarkBlows(): MarkBlows | null {
  return typeof __MARK_BLOWS__ === 'undefined' ? null : __MARK_BLOWS__;
}

/** A mark neither misses nor strikes critically (1 is below no chance); of its spread the worst counts. */
const WORST = { miss: 1, crit: 1, variance: 1 };

/** All blows of the skill together, null = nobody can say. */
export function heaviestBlow(
  entry: SkillCatalogEntry | undefined,
  blows: MarkBlows | null,
  body: { readonly maxHp: number; readonly mdef: number; readonly pdef: number },
): number | null {
  if (!entry) return null;
  let sum = 0;
  for (const effect of entry.effects) {
    if (effect.kind !== 'damage') continue;
    const attack = blows?.attack[entry.id];
    if (!blows || (effect.hpShare === undefined && attack === undefined)) return null;
    sum += resolveSkillDamage(
      { patk: attack ?? 0, matk: attack ?? 0 },
      body,
      { ...effect, ...(effect.hpShare === undefined ? {} : { hp_share: effect.hpShare }) },
      WORST,
      blows.rules,
    ).dmg;
  }
  return sum;
}
