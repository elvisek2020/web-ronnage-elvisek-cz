/**
 * M7 (docs/milestones/M7.md §9.1): the skill catalog the client build bakes in as
 * `__SKILL_CATALOG__` (apps/client/vite.config.ts): every skill's presentation data (name,
 * description, icon, VFX family, numbers for the tooltip and the skill book) and each class's skill
 * list, plus the global cooldown and the hotbar size. Derived from the content bundle; the server
 * never reads it (it uses the bundle directly). Pure, no I/O.
 *
 * FINAL CONTRACT (designer).
 */
import type { SkillGround } from './marks';
import type { CharacterClass, Mob, Zone } from './schemas';
import type {
  DamageArea,
  DamageJump,
  FriendlyArea,
  PerAbsorbed,
  PerRune,
  Skill,
  SkillEffect,
  SkillIcon,
  SkillRules,
  SkillTarget,
  SkillVfx,
} from './skills';

/** Tooltip summary of one effect (numbers only; the client formats them with i18n keys). */
export type SkillCatalogEffect =
  | {
      kind: 'damage';
      school: 'physical' | 'magic';
      power: number;
      scaling: number;
      /** R2.1: several enemies around the caster. */
      area?: DamageArea;
      /** R2.2: jumps from the target to more enemies. */
      jump?: DamageJump;
      /** R3: gives back what the own shield took; harder for every other rune that hit the target. */
      perAbsorbed?: PerAbsorbed;
      perRune?: PerRune;
      /** R3: a mark takes this share of the maximum health: the client knows which one a shield can hold whole. */
      hpShare?: number;
    }
  | { kind: 'heal'; power: number; scaling: number }
  | {
      kind: 'buff' | 'debuff';
      on: 'target' | 'self';
      modifiers: { stat: string; factor: number }[];
      root: boolean;
      durationS: number;
      /** R2.2: for its people around it too. */
      area?: FriendlyArea;
    }
  | {
      kind: 'dot' | 'hot';
      school: 'physical' | 'magic' | null;
      power: number;
      scaling: number;
      ticks: number;
      intervalS: number;
      /** R2.2: for its people around it too. */
      area?: FriendlyArea;
      /** R3: ready at once when the wounded one falls or staggers. */
      onEndReady?: string[];
    }
  | { kind: 'taunt'; radiusM: number; maxTargets: number }
  // R2.1
  | { kind: 'interrupt'; staggerS: number }
  | {
      kind: 'shield';
      power: number;
      scaling: number;
      stat: 'pdef' | 'matk';
      durationS: number;
      /** R3: for its people around it too; whoever strikes a whole mark into it staggers so long. */
      area?: FriendlyArea;
      holdsStaggerS?: number;
    }
  | { kind: 'cleanse'; what: ('root' | 'slow')[]; immuneS: number }
  | { kind: 'dash'; minM: number }
  // R2.2
  | { kind: 'blink'; distanceM: number }
  // R3
  | { kind: 'ready'; skills: string[]; ifTurned?: number }
  | { kind: 'exposed'; takes: number; durationS: number }
  | { kind: 'mana'; power: number };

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
  /** R3: goes by itself to whoever needs it most, nobody is selected. */
  ally?: 'weakest';
  /** R2.1: the cast can be broken (gold cast bar); absent = it cannot. */
  interruptible?: true;
  /** R2.1: it lands on a shape on the ground. */
  ground?: SkillGround;
  /** R2.2: works only on a target with less than this share of its health (0..1), or on a staggered one. */
  onlyIf?: { hpBelow: number; orStaggered: boolean };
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
  /** Class id -> what lies under the right thumb of a touch screen (`ClassSchema.thumb`); absent = no class says so. */
  thumb?: Record<string, string[][]>;
  /**
   * Physical and magic defence of an ordinary creature by its level (the first pair = level 1): what the tooltips reckon a
   * blow against. Absent = the bundle has no creatures.
   */
  foes?: [pdef: number, mdef: number][];
}

/** The parts of a content bundle `skillCatalogOf` reads. */
export interface SkillCatalogSource {
  skills: Record<string, Skill>;
  classes: Record<string, Pick<CharacterClass, 'skills' | 'thumb'>>;
  balance: { skills: Pick<SkillRules, 'gcd_s' | 'hotbar_slots'> };
  mobs?: Record<string, Pick<Mob, 'level' | 'rank' | 'ai' | 'stats'>>;
  zones?: Record<string, Pick<Zone, 'spawns'>>;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
};

/**
 * The ordinary creature of every level: the median of those that live in the zones, a level lower and higher ones as well,
 * else one with a shell would make a whole level look harder. Where nobody lives the nearest levels count.
 */
function foesOf({ mobs = {}, zones = {} }: SkillCatalogSource): [number, number][] {
  const living = new Set<string>(
    Object.values(zones).flatMap(({ spawns }) => spawns.map(({ mob }) => mob)),
  );
  const ordinary = Object.entries(mobs).flatMap(([id, mob]) =>
    living.has(id) && mob.rank === 'normal' && !mob.ai.leash_reset ? [mob] : [],
  );
  const highest = Math.max(0, ...ordinary.map(({ level }) => level));
  return Array.from({ length: highest }, (_, index) => {
    const away = ({ level }: (typeof ordinary)[number]) => Math.abs(level - index - 1);
    const reach = Math.max(1, Math.min(...ordinary.map(away)));
    const near = ordinary.filter((mob) => away(mob) <= reach);
    return [
      median(near.map(({ stats }) => stats.pdef)),
      median(near.map(({ stats }) => stats.mdef)),
    ];
  });
}

function catalogEffect(effect: SkillEffect): SkillCatalogEffect {
  switch (effect.kind) {
    case 'damage':
      return {
        kind: 'damage',
        school: effect.school,
        power: effect.power,
        scaling: effect.scaling,
        ...(effect.area ? { area: effect.area } : {}),
        ...(effect.jump ? { jump: effect.jump } : {}),
        ...(effect.per_absorbed ? { perAbsorbed: effect.per_absorbed } : {}),
        ...(effect.per_rune ? { perRune: effect.per_rune } : {}),
        ...(effect.hp_share === undefined ? {} : { hpShare: effect.hp_share }),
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
        ...(effect.area ? { area: effect.area } : {}),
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
        ...(effect.on_end ? { onEndReady: [...effect.on_end.ready] } : {}),
      };
    case 'hot':
      return {
        kind: 'hot',
        school: null,
        power: effect.power,
        scaling: effect.scaling,
        ticks: effect.ticks,
        intervalS: effect.interval_s,
        ...(effect.area ? { area: effect.area } : {}),
      };
    case 'taunt':
      return { kind: 'taunt', radiusM: effect.radius_m, maxTargets: effect.max_targets };
    case 'interrupt':
      return { kind: 'interrupt', staggerS: effect.stagger_s };
    case 'shield':
      return {
        kind: 'shield',
        power: effect.power,
        scaling: effect.scaling,
        stat: effect.stat,
        durationS: effect.duration_s,
        ...(effect.area ? { area: effect.area } : {}),
        ...(effect.holds ? { holdsStaggerS: effect.holds.stagger_s } : {}),
      };
    case 'cleanse':
      return { kind: 'cleanse', what: [...effect.what], immuneS: effect.immune_s ?? 0 };
    case 'dash':
      return { kind: 'dash', minM: effect.min_m };
    case 'blink':
      return { kind: 'blink', distanceM: effect.distance_m };
    case 'ready':
      return {
        kind: 'ready',
        skills: [...effect.skills],
        ...(effect.if_turned === undefined ? {} : { ifTurned: effect.if_turned }),
      };
    case 'exposed':
      return { kind: 'exposed', takes: effect.takes, durationS: effect.duration_s };
    case 'mana':
      return { kind: 'mana', power: effect.power };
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
      ...(skill.ally === undefined ? {} : { ally: skill.ally }),
      ...(skill.interruptible ? { interruptible: true as const } : {}),
      ...(skill.ground ? { ground: skill.ground } : {}),
      ...(skill.only_if
        ? {
            onlyIf: {
              hpBelow: skill.only_if.hp_below,
              orStaggered: skill.only_if.or_staggered === true,
            },
          }
        : {}),
      effects: skill.effects.map(catalogEffect),
    };
  }
  const classes: Record<string, string[]> = {};
  const thumb: Record<string, string[][]> = {};
  for (const id of Object.keys(bundle.classes).sort()) {
    const own = bundle.classes[id];
    classes[id] = [...(own?.skills ?? [])];
    if (own?.thumb) thumb[id] = own.thumb.map((wanted) => [...wanted]);
  }
  const foes = foesOf(bundle);
  return {
    gcdS: bundle.balance.skills.gcd_s,
    hotbarSlots: bundle.balance.skills.hotbar_slots,
    skills,
    classes,
    ...(Object.keys(thumb).length > 0 ? { thumb } : {}),
    ...(foes.length > 0 ? { foes } : {}),
  };
}
