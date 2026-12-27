/** V3: prices and numbers of the buckles, baked in as `__BUCKLE_RULES__`; null while they are asleep (`balance.buckles.enabled`) or the content has none. */
import type { BuckleRules } from '@ronnage/content-schema';

/** Null outside a Vite build, too (tests pass their own). */
export function bakedBuckleRules(): BuckleRules | null {
  return typeof __BUCKLE_RULES__ === 'undefined' ? null : __BUCKLE_RULES__;
}
