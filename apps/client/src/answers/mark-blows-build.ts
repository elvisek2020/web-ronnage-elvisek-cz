/** R3: how hard the marks of the creatures strike (`__MARK_BLOWS__`, vite.config.ts). Only types are imported: the config bundles this file. */
import type { CombatRules, ContentBundle, SkillRules } from '@ronnage/content-schema';

export interface MarkBlows {
  /** What `resolveSkillDamage` asks for. */
  readonly rules: { readonly combat: CombatRules; readonly skills: SkillRules };
  /** By skill: the attack of the strongest creature that has it. A share of the health needs none. */
  readonly attack: Readonly<Record<string, number>>;
}

export function markBlowsOf({
  balance,
  mobs,
  skills,
}: Pick<ContentBundle, 'balance' | 'mobs' | 'skills'>): MarkBlows {
  const attack: Record<string, number> = {};
  for (const { skills: own = [], stats } of Object.values(mobs)) {
    for (const id of own) {
      const skill = skills[id];
      if (!skill?.ground) continue;
      for (const effect of skill.effects) {
        if (effect.kind !== 'damage' || effect.hp_share !== undefined) continue;
        const by = effect.school === 'magic' ? stats.matk : stats.patk;
        attack[id] = Math.max(attack[id] ?? 0, by);
      }
    }
  }
  return { rules: { combat: balance.combat, skills: balance.skills }, attack };
}
