/**
 * What a skill does in the hands of the own character: „Asi 97 zranění běžnému tvorovi tvé úrovně“ instead of only power and
 * per cent (docs/modules/client-skills.md „Popisky s výsledkem“). The formulas are those of the server (`@ronnage/shared`); no
 * critical blow, the middle of the spread, no buffs of the target. What depends on the fight (runes on the target, damage a
 * shield took) is not in it, the lines of the effects say it. Pure.
 */
import type {
  CombatRules,
  SkillCatalog,
  SkillCatalogEntry,
  SkillRules,
} from '@ronnage/content-schema';
import type { StatsMessage } from '@ronnage/protocol';
import { periodicAmount, resolveSkillDamage, shieldAmount, skillHealAmount } from '@ronnage/shared';
import { bakedMarkBlows } from '../answers/mark-blows';
import { conLevel } from '../party/own-body';
import type { SkillTextTranslate } from './skill-text';

export type OwnNumbers = Pick<StatsMessage, 'level' | 'patk' | 'pdef' | 'matk' | 'mdef'>;
export interface ResultRules {
  readonly combat: CombatRules;
  readonly skills: SkillRules;
}

/** Neither a miss nor a critical blow (1 is below no chance), the middle of the spread. */
const USUAL = { miss: 1, crit: 1, variance: 0.5 };

export interface SkillResult {
  readonly kind: 'damage' | 'wound' | 'heal' | 'shield';
  /** Of one strike; of a wound and of healing altogether. */
  readonly amount: number;
  /** Strikes of a mark that strikes again and again. */
  readonly times: number;
  /** How long a wound bleeds and healing takes, 0 = at once. */
  readonly seconds: number;
}

export function skillResults(
  { effects, ground }: SkillCatalogEntry,
  own: OwnNumbers,
  foes: SkillCatalog['foes'],
  rules: ResultRules,
): SkillResult[] {
  const [pdef, mdef] = foes?.[Math.min(conLevel(own.level), foes.length) - 1] ?? [null, null];
  const times = ground?.pulses ?? 1;
  const foe = pdef === null || mdef === null ? null : { pdef, mdef };
  let damage = 0;
  let wound = { amount: 0, seconds: 0 };
  let heal = { amount: 0, seconds: 0 };
  let shield = 0;
  for (const effect of effects) {
    if (effect.kind === 'damage' && foe && effect.hpShare === undefined)
      damage += resolveSkillDamage(own, foe, effect, USUAL, rules).dmg;
    else if (effect.kind === 'heal')
      heal = { ...heal, amount: heal.amount + skillHealAmount(own, effect, 0.5, rules) };
    else if (effect.kind === 'shield') shield += shieldAmount(own, effect);
    else if (effect.kind === 'hot' || (effect.kind === 'dot' && foe)) {
      const { kind, power, scaling, school, ticks } = effect;
      const one = periodicAmount(
        kind,
        own,
        foe ?? own,
        { power, scaling, ...(school && { school }) },
        rules,
      );
      const sum = kind === 'hot' ? heal : wound;
      const next = {
        amount: sum.amount + one * ticks,
        seconds: Math.max(sum.seconds, ticks * effect.intervalS),
      };
      if (kind === 'hot') heal = next;
      else wound = next;
    }
  }
  const all: SkillResult[] = [
    { kind: 'damage', amount: damage, times, seconds: 0 },
    { kind: 'wound', times, ...wound },
    { kind: 'heal', times, ...heal },
    { kind: 'shield', amount: shield, times, seconds: 0 },
  ];
  return all.filter(({ amount }) => amount > 0);
}

/** The words for it; [] = nothing to reckon (or the numbers of the character have not come yet). */
export function resultLines(
  entry: SkillCatalogEntry,
  own: OwnNumbers | null | undefined,
  catalog: SkillCatalog | null,
  t: SkillTextTranslate,
  rules: ResultRules | null = bakedMarkBlows()?.rules ?? null,
): string[] {
  if (!own || !rules) return [];
  return skillResults(entry, own, catalog?.foes, rules).map(({ kind, amount, times, seconds }) =>
    t(`ui.skill_result.${kind}`, { amount, times, seconds }),
  );
}
