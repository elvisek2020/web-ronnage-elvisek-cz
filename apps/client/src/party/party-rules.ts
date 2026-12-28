/** D1: the numbers of „Družina“, baked in as `__PARTY_RULES__`; null while it is asleep (`balance.party.enabled`) or the content has none: then nothing of it is shown. */
import type { PartyRules } from '@ronnage/content-schema';

/** Null outside a Vite build, too (tests pass their own). */
export function bakedPartyRules(): PartyRules | null {
  return typeof __PARTY_RULES__ === 'undefined' ? null : __PARTY_RULES__;
}
