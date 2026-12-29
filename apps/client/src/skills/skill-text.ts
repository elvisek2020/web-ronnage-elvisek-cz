/**
 * M7 (docs/milestones/M7.md §9.4–§9.5): the text lines describing a skill (skill book rows,
 * action bar tooltips): cost, cooldown, cast time, range, target, the description and one line per
 * effect. Pure: the translator is passed in (tests use a stub). Numbers are passed as numbers and
 * the catalog formats them as `{x, number}` arguments (Czech decimal comma); content-build refuses
 * a bare `{seconds}`-style argument in `ui.skills` / `ui.cast` / `ui.buffs`.
 */
import type {
  FriendlyArea,
  SkillCatalogEffect,
  SkillCatalogEntry,
  SkillGround,
} from '@ronnage/content-schema';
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

/** R2.2: whom else a buff or a healing reaches. */
const peopleAround = (area: FriendlyArea | undefined, t: SkillTextTranslate): string[] =>
  area ? [t('ui.skillbar.people_around', { count: area.max_targets, meters: area.r })] : [];

/** R3: „Zteč, Dorážka“ of ids; the name of a skill follows from its id. */
const skillNames = (ids: readonly string[], t: SkillTextTranslate): string =>
  ids.map((id) => t(`${id}.name`)).join(', ');

/** The lines of one effect (a debuff with a root and modifiers gives two). */
export function effectLines(effect: SkillCatalogEffect, t: SkillTextTranslate): string[] {
  switch (effect.kind) {
    case 'damage': {
      const { area } = effect;
      const lines = [
        t(
          effect.school === 'magic'
            ? 'ui.skills.effect_damage_magic'
            : 'ui.skills.effect_damage_physical',
          { power: effect.power, scaling: scalingPct(effect.scaling) },
        ),
      ];
      if (area) {
        const params = { shape: area.kind, meters: area.r, count: area.max_targets };
        lines.push(t('ui.skillbar.area', params));
      }
      if (effect.jump) {
        const { range_m, shares } = effect.jump;
        lines.push(
          t('ui.skillbar.jump', {
            count: shares.length,
            meters: range_m,
            shares: shares.map((share) => `${Math.round(share * 100)}\u00a0%`).join(', '),
          }),
        );
      }
      // R3 (docs/milestones/R3.md §4.1)
      if (effect.perAbsorbed) {
        const { within_s: seconds, cap } = effect.perAbsorbed;
        lines.push(t('ui.answers.effect_absorbed', { seconds, cap }));
      }
      if (effect.perRune) {
        const { within_s: seconds, share, max } = effect.perRune;
        lines.push(t('ui.answers.effect_rune', { seconds, percent: scalingPct(share), max }));
      }
      return lines;
    }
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
      return [...lines, ...peopleAround(effect.area, t)];
    }
    case 'dot':
    case 'hot':
      return [
        t(effect.kind === 'dot' ? 'ui.skills.effect_dot' : 'ui.skills.effect_hot', {
          ticks: effect.ticks,
          interval: effect.intervalS,
        }),
        ...peopleAround(effect.area, t),
        ...(effect.onEndReady
          ? [t('ui.answers.effect_wound', { skills: skillNames(effect.onEndReady, t) })]
          : []),
      ];
    case 'taunt':
      return [t('ui.skills.effect_taunt', { count: effect.maxTargets, meters: effect.radiusM })];
    // R2.1 (docs/milestones/R2.md §3)
    case 'interrupt':
      return [t('ui.skillbar.effect_interrupt', { seconds: effect.staggerS })];
    case 'shield':
      return [
        t('ui.skillbar.effect_shield', {
          seconds: effect.durationS,
          power: effect.power,
          scaling: scalingPct(effect.scaling),
          stat: effect.stat,
        }),
        ...peopleAround(effect.area, t),
        ...(effect.holdsStaggerS === undefined
          ? []
          : [t('ui.answers.effect_holds', { seconds: effect.holdsStaggerS })]),
      ];
    case 'cleanse':
      return [
        t('ui.skillbar.effect_cleanse', {
          what: effect.what.length > 1 ? 'both' : (effect.what[0] ?? 'both'),
          kept: effect.immuneS > 0 ? 'yes' : 'no',
          seconds: effect.immuneS,
        }),
      ];
    case 'dash':
      return [t('ui.skillbar.effect_dash', { meters: effect.minM })];
    // R2.2 (docs/milestones/R2.md §11)
    case 'blink':
      return [t('ui.skillbar.effect_blink', { meters: effect.distanceM })];
    // R3 (docs/milestones/R3.md §4.1)
    case 'ready':
      return [
        t('ui.answers.effect_ready', {
          skills: skillNames(effect.skills, t),
          turned: effect.ifTurned ?? 0,
        }),
      ];
    case 'exposed':
      return [
        t('ui.answers.effect_exposed', {
          seconds: effect.durationS,
          percent: scalingPct(effect.takes - 1),
        }),
      ];
    case 'mana':
      return [t('ui.answers.effect_mana', { power: effect.power })];
  }
}

/** R2.1: what a skill lays on the ground: a trap, or the shape it hits. */
function groundLine(ground: SkillGround, t: SkillTextTranslate): string {
  const { shape, arm_s: arm, wait_s: wait } = ground;
  const meters = shape.kind === 'line' ? shape.len : shape.r;
  if (ground.friends) return t('ui.answers.light', { meters }); // R3
  if (arm !== undefined && wait !== undefined) return t('ui.skillbar.trap', { meters, arm, wait });
  return t('ui.skillbar.ground', {
    shape: shape.kind,
    meters,
    width: shape.kind === 'line' ? shape.w : 0,
    inner: shape.kind === 'ring' ? shape.inner : 0,
  });
}

const TARGET_KEYS: Readonly<Record<SkillCatalogEntry['target'], string>> = {
  self: 'ui.skills.target_self',
  enemy: 'ui.skills.target_enemy',
  ally: 'ui.skills.target_ally',
};

/** R2.1: a blow around the caster and a trap are used without a target, but „Na sebe“ would be wrong. */
function targetLine(entry: SkillCatalogEntry, t: SkillTextTranslate): string {
  if (entry.target === 'self') {
    if (entry.ground) return t('ui.skillbar.target_ground');
    for (const effect of entry.effects) {
      if (effect.kind === 'damage' && effect.area)
        return t('ui.skillbar.target_area', { shape: effect.area.kind });
    }
  }
  if (entry.ally === 'weakest') return t('ui.answers.target_weakest'); // R3
  return t(TARGET_KEYS[entry.target]);
}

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
  lines.push(targetLine(entry, t));
  return lines;
}

/** R2.2: a mark that strikes again and again. */
function pulsesLines(
  { friends, pulses, every_s, max_targets }: SkillGround,
  t: SkillTextTranslate,
) {
  if (pulses === undefined || every_s === undefined) return [];
  const limited = max_targets === undefined ? 'no' : 'yes';
  return [
    t(friends ? 'ui.answers.light_pulses' : 'ui.skillbar.pulses', {
      count: pulses,
      seconds: every_s,
      limited,
      targets: max_targets ?? 0,
    }),
  ];
}

/**
 * Every effect line of a skill, in content order; before them when it works at all and the shape on the ground, behind them
 * „jde přerušit“.
 */
export function skillEffectLines(entry: SkillCatalogEntry, t: SkillTextTranslate): string[] {
  const { ground, onlyIf } = entry;
  return [
    ...(onlyIf
      ? [
          t('ui.skillbar.only_if', {
            percent: Math.round(onlyIf.hpBelow * 100),
            staggered: onlyIf.orStaggered ? 'yes' : 'no',
          }),
        ]
      : []),
    ...(ground ? [groundLine(ground, t), ...pulsesLines(ground, t)] : []),
    ...entry.effects.flatMap((effect) => effectLines(effect, t)),
    ...(entry.interruptible ? [t('ui.skillbar.interruptible')] : []),
  ];
}

/**
 * The full tooltip of a skill: name, what it does in the own hands (`resultLines`), level requirement, numbers, description,
 * effects (one line each, joined by the caller with new lines).
 */
export function skillTooltipLines(
  entry: SkillCatalogEntry,
  t: SkillTextTranslate,
  results: readonly string[] = [],
): string[] {
  return [
    t(entry.nameKey),
    ...results,
    t('ui.skills.level_required', { level: entry.levelRequired }),
    skillStatsLines(entry, t).join(' · '),
    t(entry.descKey),
    ...skillEffectLines(entry, t),
  ];
}
