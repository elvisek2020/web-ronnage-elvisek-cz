/**
 * M7 (docs/milestones/M7.md §9.4–§9.5): the text lines describing a skill (skill book rows,
 * action bar tooltips): cost, cooldown, cast time, range, target, the description and one line per
 * effect. Pure: the translator is passed in (tests use a stub). Numbers are passed as numbers and
 * the catalog formats them as `{x, number}` arguments (Czech decimal comma); content-build refuses
 * a bare `{seconds}`-style argument in `ui.skills` / `ui.cast` / `ui.buffs`.
 */
import type { SkillCatalogEffect, SkillCatalogEntry } from '@ronnage/content-schema';
import type { MessageParams } from '../i18n/translator';

/** The translator shape the helpers need (structurally the app's `Translate`). */
export type SkillTextTranslate = (key: string, params?: MessageParams) => string;

/** One modifier as `+35 %` / `−40 %` (percent of change, rounded; Czech spacing). */
export function modifierValueText(factor: number): string {
  const pct = Math.round((factor - 1) * 100);
  const sign = pct > 0 ? '+' : pct < 0 ? '\u2212' : '';
  return `${sign}${Math.abs(pct)}\u00a0%`;
}

/** Scaling coefficient as a whole percentage (1.2 → 120). */
export function scalingPct(scaling: number): number {
  return Math.round(scaling * 100);
}

const STAT_KEYS: Readonly<Record<string, string>> = {
  patk: 'ui.skills.stat_patk',
  pdef: 'ui.skills.stat_pdef',
  matk: 'ui.skills.stat_matk',
  mdef: 'ui.skills.stat_mdef',
  atk_speed: 'ui.skills.stat_atk_speed',
  move_speed: 'ui.skills.stat_move_speed',
  regen: 'ui.skills.stat_regen',
};

/** `stat +35 %, stat −40 %` of a modifier list. */
export function modifiersText(
  modifiers: readonly { stat: string; factor: number }[],
  t: SkillTextTranslate,
): string {
  return modifiers
    .map((mod) =>
      t('ui.skills.mod_entry', {
        stat: Object.hasOwn(STAT_KEYS, mod.stat) ? t(STAT_KEYS[mod.stat] ?? '') : mod.stat,
        value: modifierValueText(mod.factor),
      }),
    )
    .join(', ');
}

/** The lines of one effect (a debuff with a root and modifiers gives two). */
export function effectLines(effect: SkillCatalogEffect, t: SkillTextTranslate): string[] {
  switch (effect.kind) {
    case 'damage':
      return [
        t(
          effect.school === 'magic'
            ? 'ui.skills.effect_damage_magic'
            : 'ui.skills.effect_damage_physical',
          { power: effect.power, scaling: scalingPct(effect.scaling) },
        ),
      ];
    case 'heal':
      return [
        t('ui.skills.effect_heal', { power: effect.power, scaling: scalingPct(effect.scaling) }),
      ];
    case 'buff':
    case 'debuff': {
      const lines: string[] = [];
      if (effect.modifiers.length > 0) {
        lines.push(
          t(effect.kind === 'buff' ? 'ui.skills.effect_buff' : 'ui.skills.effect_debuff', {
            seconds: effect.durationS,
            mods: modifiersText(effect.modifiers, t),
          }),
        );
      }
      if (effect.root) lines.push(t('ui.skills.effect_root', { seconds: effect.durationS }));
      return lines;
    }
    case 'dot':
    case 'hot':
      return [
        t(effect.kind === 'dot' ? 'ui.skills.effect_dot' : 'ui.skills.effect_hot', {
          ticks: effect.ticks,
          interval: effect.intervalS,
        }),
      ];
    case 'taunt':
      return [t('ui.skills.effect_taunt', { count: effect.maxTargets, meters: effect.radiusM })];
  }
}

const TARGET_KEYS: Readonly<Record<SkillCatalogEntry['target'], string>> = {
  self: 'ui.skills.target_self',
  enemy: 'ui.skills.target_enemy',
  ally: 'ui.skills.target_ally',
};

/** The numbers line parts: MP, cooldown, cast time (or instant), range (not for self skills). */
export function skillStatsLines(entry: SkillCatalogEntry, t: SkillTextTranslate): string[] {
  const lines = [t('ui.skills.mp_cost', { mp: entry.mpCost })];
  if (entry.cooldownS > 0) lines.push(t('ui.skills.cooldown', { seconds: entry.cooldownS }));
  lines.push(
    entry.castTimeS > 0
      ? t('ui.skills.cast_time', { seconds: entry.castTimeS })
      : t('ui.skills.instant'),
  );
  if (entry.target !== 'self' && entry.rangeM > 0) {
    lines.push(t('ui.skills.range', { meters: entry.rangeM }));
  }
  lines.push(t(TARGET_KEYS[entry.target]));
  return lines;
}

/** Every effect line of a skill, in content order. */
export function skillEffectLines(entry: SkillCatalogEntry, t: SkillTextTranslate): string[] {
  return entry.effects.flatMap((effect) => effectLines(effect, t));
}

/**
 * The full tooltip of a skill: name, level requirement, numbers, description, effects (one line
 * each, joined by the caller with new lines).
 */
export function skillTooltipLines(entry: SkillCatalogEntry, t: SkillTextTranslate): string[] {
  return [
    t(entry.nameKey),
    t('ui.skills.level_required', { level: entry.levelRequired }),
    skillStatsLines(entry, t).join(' · '),
    t(entry.descKey),
    ...skillEffectLines(entry, t),
  ];
}
