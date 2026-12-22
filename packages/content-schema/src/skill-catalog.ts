/**
 * M7 (docs/milestones/M7.md §9.1): the skill catalog the client build bakes in as
 * `__SKILL_CATALOG__` (apps/client/vite.config.ts): every skill's presentation data (name,
 * description, icon, VFX family, numbers for the tooltip and the skill book) and each class's skill
 * list, plus the global cooldown and the hotbar size. Derived from the content bundle; the server
 * never reads it (it uses the bundle directly). Pure, no I/O.
 *
 * FINAL CONTRACT (designer).
 */
import type { CharacterClass } from './schemas';
import type { Skill, SkillEffect, SkillIcon, SkillRules, SkillTarget, SkillVfx } from './skills';

/** Tooltip summary of one effect (numbers only; the client formats them with i18n keys). */
export type SkillCatalogEffect =
  | { kind: 'damage'; school: 'physical' | 'magic'; power: number; scaling: number }
  | { kind: 'heal'; power: number; scaling: number }
  | {
      kind: 'buff' | 'debuff';
      on: 'target' | 'self';
      modifiers: { stat: string; factor: number }[];
      root: boolean;
      durationS: number;
    }
  | {
      kind: 'dot' | 'hot';
      school: 'physical' | 'magic' | null;
      power: number;
      scaling: number;
      ticks: number;
      intervalS: number;
    }
  | { kind: 'taunt'; radiusM: number; maxTargets: number };

export interface SkillCatalogEntry {
  id: string;
  nameKey: string;
  descKey: string;
  icon: SkillIcon;
  vfx: SkillVfx;
  levelRequired: number;
  mpCost: number;
  cooldownS: number;
  castTimeS: number;
  rangeM: number;
  target: SkillTarget;
  effects: SkillCatalogEffect[];
}

export interface SkillCatalog {
  /** `balance.skills.gcd_s`. */
  gcdS: number;
  /** `balance.skills.hotbar_slots`. */
  hotbarSlots: number;
  /** Keyed by skill id (sorted); mob-only skills included (target frame effect icons). */
  skills: Record<string, SkillCatalogEntry>;
  /** Class id -> its skill ids in skill book order (`ClassSchema.skills`). */
  classes: Record<string, string[]>;
}

/** The parts of a content bundle `skillCatalogOf` reads. */
export interface SkillCatalogSource {
  skills: Record<string, Skill>;
  classes: Record<string, Pick<CharacterClass, 'skills'>>;
  balance: { skills: Pick<SkillRules, 'gcd_s' | 'hotbar_slots'> };
}

function catalogEffect(effect: SkillEffect): SkillCatalogEffect {
  switch (effect.kind) {
    case 'damage':
      return {
        kind: 'damage',
        school: effect.school,
        power: effect.power,
        scaling: effect.scaling,
      };
    case 'heal':
      return { kind: 'heal', power: effect.power, scaling: effect.scaling };
    case 'buff':
      return {
        kind: 'buff',
        on: effect.on,
        modifiers: effect.modifiers.map(({ stat, factor }) => ({ stat, factor })),
        root: false,
        durationS: effect.duration_s,
      };
    case 'debuff':
      return {
        kind: 'debuff',
        on: effect.on,
        modifiers: effect.modifiers.map(({ stat, factor }) => ({ stat, factor })),
        root: effect.root,
        durationS: effect.duration_s,
      };
    case 'dot':
      return {
        kind: 'dot',
        school: effect.school,
        power: effect.power,
        scaling: effect.scaling,
        ticks: effect.ticks,
        intervalS: effect.interval_s,
      };
    case 'hot':
      return {
        kind: 'hot',
        school: null,
        power: effect.power,
        scaling: effect.scaling,
        ticks: effect.ticks,
        intervalS: effect.interval_s,
      };
    case 'taunt':
      return { kind: 'taunt', radiusM: effect.radius_m, maxTargets: effect.max_targets };
  }
}

/** Builds the catalog from a (validated) bundle; keys sorted for a deterministic build. */
export function skillCatalogOf(bundle: SkillCatalogSource): SkillCatalog {
  const skills: Record<string, SkillCatalogEntry> = {};
  for (const id of Object.keys(bundle.skills).sort()) {
    const skill = bundle.skills[id];
    if (!skill) continue;
    skills[id] = {
      id: skill.id,
      nameKey: skill.name_key,
      descKey: skill.desc_key,
      icon: skill.icon,
      vfx: skill.vfx,
      levelRequired: skill.level_required,
      mpCost: skill.mp_cost,
      cooldownS: skill.cooldown_s,
      castTimeS: skill.cast_time_s,
      rangeM: skill.range_m,
      target: skill.target,
      effects: skill.effects.map(catalogEffect),
    };
  }
  const classes: Record<string, string[]> = {};
  for (const id of Object.keys(bundle.classes).sort()) {
    classes[id] = [...(bundle.classes[id]?.skills ?? [])];
  }
  return {
    gcdS: bundle.balance.skills.gcd_s,
    hotbarSlots: bundle.balance.skills.hotbar_slots,
    skills,
    classes,
  };
}
