/** D2 (docs/milestones/D2.md, ADR 0100): small rules of the companion both sides read the same way. Pure. */
import type { Companion, CompanionRules } from '@ronnage/content-schema';

export interface ActiveCompanions {
  readonly rules: CompanionRules;
  readonly companions: Readonly<Record<string, Companion>>;
}

/** Rules and people while they are awake, undefined for a content without them or with sleeping ones. Everybody asks here, nobody reads `enabled` himself. */
export function activeCompanions(content: {
  balance: { companions?: CompanionRules | undefined };
  companions?: Readonly<Record<string, Companion>> | undefined;
}): ActiveCompanions | undefined {
  const rules = content.balance.companions;
  const { companions } = content;
  return rules?.enabled && companions ? { rules, companions } : undefined;
}
