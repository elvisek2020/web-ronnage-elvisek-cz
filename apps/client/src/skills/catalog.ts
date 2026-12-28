/**
 * M7 (docs/milestones/M7.md §9.1): the skill catalog baked into the build (`__SKILL_CATALOG__`,
 * vite.config.ts `skillCatalogOf`): presentation data of every skill (name and description keys,
 * icon, VFX family, numbers for tooltips and the skill book), each class's skill list, the global
 * cooldown and the hotbar size. Presentation only: the server decides every use.
 *
 * Tests never call `bakedSkillCatalog()` (the Vite define does not exist under Vitest): pass
 * `TEST_SKILL_CATALOG` or an own fixture.
 */
import {
  HOTBAR_SLOT_BOUNDS,
  type SkillCatalog,
  type SkillCatalogEntry,
} from '@ronnage/content-schema';
import type { HotbarEntry } from '@ronnage/protocol';
import { defaultBar } from '@ronnage/shared';
import type { RuleWords } from './rule-text';

/** The baked catalog, null when the build has none (older bundle) or outside a Vite build. */
export function bakedSkillCatalog(): SkillCatalog | null {
  return typeof __SKILL_CATALOG__ === 'undefined' ? null : __SKILL_CATALOG__;
}

/**
 * Bar slots used when there is no catalog (older bundle): the M4.9 content's ten (M4.8.1 and M7
 * had five), so the bar matches the server's `hotbar` of the same release.
 */
export const FALLBACK_HOTBAR_SLOTS = 10;

/**
 * Places of the whole bar (`balance.skills.hotbar_slots`, R2.1: two pages of ten, `bar-pages.ts`), `FALLBACK_HOTBAR_SLOTS`
 * without a catalog.
 */
export function hotbarSlotsOf(catalog: SkillCatalog | null): number {
  const slots = catalog?.hotbarSlots;
  return typeof slots === 'number' &&
    Number.isInteger(slots) &&
    slots >= HOTBAR_SLOT_BOUNDS.min &&
    slots <= HOTBAR_SLOT_BOUNDS.max
    ? slots
    : FALLBACK_HOTBAR_SLOTS;
}

/** A skill of the catalog, undefined when unknown. */
export function skillOf(
  catalog: SkillCatalog | null,
  skillId: string,
): SkillCatalogEntry | undefined {
  if (!catalog || !Object.hasOwn(catalog.skills, skillId)) return undefined;
  return catalog.skills[skillId];
}

/** R3: what the button of a skill is now (`AnswersView.formOf`); the skill itself without an answer. */
export type FormOf = (place: string) => string;
/** P6: the rule behind the button with this form (`AnswersView.deeperOf`), null = none. */
export type DeeperOf = (form: string) => RuleWords | null;

/**
 * R3 (docs/milestones/R3.md §4.3): the skill on the button of `place` now: everything of its form, but known and learned at the level of the
 * place. `id` tells whether it is another one.
 */
export function buttonOf(
  catalog: SkillCatalog | null,
  place: string,
  formOf: FormOf | undefined,
): SkillCatalogEntry | undefined {
  const entry = skillOf(catalog, place);
  const form = formOf?.(place) ?? place;
  const other = entry && form !== place ? skillOf(catalog, form) : undefined;
  return entry && other ? { ...other, levelRequired: entry.levelRequired } : entry;
}

/** Skill ids of a class in skill book order (only ids the catalog knows); [] when unknown. */
export function classSkillIds(catalog: SkillCatalog | null, classId: string | undefined): string[] {
  if (!catalog || classId === undefined || !Object.hasOwn(catalog.classes, classId)) return [];
  return (catalog.classes[classId] ?? []).filter((id) => Object.hasOwn(catalog.skills, id));
}

/**
 * The default bar of a class (`defaultBar` of @ronnage/shared, the same rule as the server's `defaultHotbar`): skills on
 * 1–5, the best healing draught on 7, the best mana draught on 8, those behind the fifth once they are `known` (R2.1).
 * Shown until `hotbar` arrives.
 */
export function defaultHotbar(
  catalog: SkillCatalog | null,
  classId: string | undefined,
  known: readonly string[] = [],
): (HotbarEntry | null)[] {
  return defaultBar(classSkillIds(catalog, classId), hotbarSlotsOf(catalog), known);
}

/** Skill ids of a class known at `level` (`level_required <= level`), class order. */
export function knownAtLevel(
  catalog: SkillCatalog | null,
  classId: string | undefined,
  level: number,
): string[] {
  return classSkillIds(catalog, classId).filter(
    (id) => (skillOf(catalog, id)?.levelRequired ?? Number.POSITIVE_INFINITY) <= level,
  );
}

/**
 * Small fixture for client unit tests: two classes with skills of every effect kind (numbers like
 * the real content at design time, not kept in sync).
 */
export const TEST_SKILL_CATALOG: SkillCatalog = {
  gcdS: 1,
  hotbarSlots: 10,
  skills: {
    'skill.heavy_blow': {
      id: 'skill.heavy_blow',
      nameKey: 'skill.heavy_blow.name',
      descKey: 'skill.heavy_blow.desc',
      icon: 'strike',
      vfx: 'physical',
      levelRequired: 1,
      mpCost: 6,
      cooldownS: 6,
      castTimeS: 0,
      rangeM: 2.5,
      target: 'enemy',
      effects: [{ kind: 'damage', school: 'physical', power: 14, scaling: 1.2 }],
    },
    'skill.iron_skin': {
      id: 'skill.iron_skin',
      nameKey: 'skill.iron_skin.name',
      descKey: 'skill.iron_skin.desc',
      icon: 'shield',
      vfx: 'guard',
      levelRequired: 1,
      mpCost: 8,
      cooldownS: 20,
      castTimeS: 0,
      rangeM: 0,
      target: 'self',
      effects: [
        {
          kind: 'buff',
          on: 'target',
          modifiers: [
            { stat: 'pdef', factor: 1.35 },
            { stat: 'mdef', factor: 1.15 },
          ],
          root: false,
          durationS: 10,
        },
      ],
    },
    'skill.battle_cry': {
      id: 'skill.battle_cry',
      nameKey: 'skill.battle_cry.name',
      descKey: 'skill.battle_cry.desc',
      icon: 'shout',
      vfx: 'guard',
      levelRequired: 3,
      mpCost: 10,
      cooldownS: 18,
      castTimeS: 0,
      rangeM: 0,
      target: 'self',
      effects: [
        { kind: 'taunt', radiusM: 8, maxTargets: 4 },
        {
          kind: 'buff',
          on: 'self',
          modifiers: [{ stat: 'patk', factor: 1.15 }],
          root: false,
          durationS: 8,
        },
      ],
    },
    'skill.second_wind': {
      id: 'skill.second_wind',
      nameKey: 'skill.second_wind.name',
      descKey: 'skill.second_wind.desc',
      icon: 'second_wind',
      vfx: 'nature',
      levelRequired: 8,
      mpCost: 12,
      cooldownS: 40,
      castTimeS: 0,
      rangeM: 0,
      target: 'self',
      effects: [{ kind: 'hot', school: null, power: 9, scaling: 0.2, ticks: 5, intervalS: 2 }],
    },
    'skill.spark_rune': {
      id: 'skill.spark_rune',
      nameKey: 'skill.spark_rune.name',
      descKey: 'skill.spark_rune.desc',
      icon: 'spark',
      vfx: 'arcane',
      levelRequired: 1,
      mpCost: 8,
      cooldownS: 2,
      castTimeS: 1.5,
      rangeM: 18,
      target: 'enemy',
      effects: [{ kind: 'damage', school: 'magic', power: 16, scaling: 1 }],
    },
    'skill.ward_rune': {
      id: 'skill.ward_rune',
      nameKey: 'skill.ward_rune.name',
      descKey: 'skill.ward_rune.desc',
      icon: 'ward',
      vfx: 'guard',
      levelRequired: 1,
      mpCost: 10,
      cooldownS: 20,
      castTimeS: 0,
      rangeM: 18,
      target: 'ally',
      effects: [
        {
          kind: 'buff',
          on: 'target',
          modifiers: [{ stat: 'mdef', factor: 1.3 }],
          root: false,
          durationS: 12,
        },
      ],
    },
    'skill.frost_rune': {
      id: 'skill.frost_rune',
      nameKey: 'skill.frost_rune.name',
      descKey: 'skill.frost_rune.desc',
      icon: 'frost',
      vfx: 'frost',
      levelRequired: 3,
      mpCost: 10,
      cooldownS: 10,
      castTimeS: 0,
      rangeM: 18,
      target: 'enemy',
      effects: [
        { kind: 'damage', school: 'magic', power: 8, scaling: 0.6 },
        {
          kind: 'debuff',
          on: 'target',
          modifiers: [{ stat: 'move_speed', factor: 0.5 }],
          root: false,
          durationS: 6,
        },
      ],
    },
    'skill.weaver_web': {
      id: 'skill.weaver_web',
      nameKey: 'skill.weaver_web.name',
      descKey: 'skill.weaver_web.desc',
      icon: 'web',
      vfx: 'nature',
      levelRequired: 1,
      mpCost: 0,
      cooldownS: 12,
      castTimeS: 0,
      rangeM: 8,
      target: 'enemy',
      effects: [{ kind: 'debuff', on: 'target', modifiers: [], root: true, durationS: 2.5 }],
    },
  },
  classes: {
    'class.rune_mage': ['skill.spark_rune', 'skill.ward_rune', 'skill.frost_rune'],
    'class.warden': [
      'skill.heavy_blow',
      'skill.iron_skin',
      'skill.battle_cry',
      'skill.second_wind',
    ],
  },
};
