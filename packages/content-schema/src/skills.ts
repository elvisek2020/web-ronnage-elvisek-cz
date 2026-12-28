/**
 * M7 (ADR 0031, docs/milestones/M7.md §4): data-driven skills. One file per skill in
 * content/skills/<name>.yaml. A skill is a flat record (no skill ranks in M7) with a list of
 * effects (a discriminated union on `kind`). Classes list the skills they can learn
 * (`ClassSchema.skills`, order = skill book order and default hotbar fill); mobs list the skills
 * their AI may use (`MobSchema.skills`). content-build checks the cross references
 * (tools/content-build/src/skills.ts).
 *
 * FINAL CONTRACT (designer). Shape changes go through the integrator.
 */
import { z } from 'zod';
import { I18nKey, NonNegative, NonNegativeInt, Positive, PositiveInt, SkillId } from './common';
import { ENCOUNTER_LIMITS } from './encounters';
import { CircleShapeSchema, ConeShapeSchema, SkillGroundSchema } from './marks';

/**
 * Own inline SVG icons of skills (drawn in apps/client/src/ui/icons.ts, never downloaded). A new
 * id needs a drawing in the client (a client test checks every id has one).
 */
export const SKILL_ICONS = [
  'strike',
  'shield',
  'shout',
  'tendon',
  'second_wind',
  'spark',
  'ward',
  'frost',
  'mending',
  'burst',
  'web',
  // R2.1
  'slam',
  'sweep',
  'stance',
  'hush',
  'snare',
  'rune_shield',
  // R2.2: six of the classes, three of the Popeláři.
  'charge',
  'finisher',
  'oath',
  'chain',
  'step',
  'choir',
  'smoke',
  'bell',
  'embers',
] as const;
export const SkillIconSchema = z.enum(SKILL_ICONS);
export type SkillIcon = z.output<typeof SkillIconSchema>;

/**
 * Who a skill is aimed at: `self` (the caster; `range_m` must be 0), `enemy` (an attackable
 * entity of another faction, required target), `ally` (a player character; without a target or
 * with the caster as target it lands on the caster). No ground-targeted skills in M7.
 */
export const SKILL_TARGETS = ['self', 'enemy', 'ally'] as const;
export const SkillTargetSchema = z.enum(SKILL_TARGETS);
export type SkillTarget = z.output<typeof SkillTargetSchema>;

/** Damage school: `physical` uses patk vs pdef, `magic` matk vs mdef (`resolveSkillDamage`). */
export const DAMAGE_SCHOOLS = ['physical', 'magic'] as const;
export const DamageSchoolSchema = z.enum(DAMAGE_SCHOOLS);
export type DamageSchool = z.output<typeof DamageSchoolSchema>;

/**
 * Presentation family of a skill (client VFX colour and sound cue; the server ignores it):
 * physical = warm white streaks, arcane = violet, frost = icy blue, nature = green, guard = gold.
 */
export const SKILL_VFX = ['physical', 'arcane', 'frost', 'nature', 'guard'] as const;
export const SkillVfxSchema = z.enum(SKILL_VFX);
export type SkillVfx = z.output<typeof SkillVfxSchema>;

/**
 * Stats a buff or debuff can scale (multiplicative factors, `composeModifiers` in
 * @ronnage/shared): the four combat stats, attack speed, movement speed (`movement.SpeedFactor`,
 * source `effects`) and out-of-combat regeneration (`vitals.RegenFactor`, source `effects`).
 */
export const MODIFIER_STATS = [
  'patk',
  'pdef',
  'matk',
  'mdef',
  'atk_speed',
  'move_speed',
  'regen',
] as const;
export const ModifierStatSchema = z.enum(MODIFIER_STATS);
export type ModifierStat = z.output<typeof ModifierStatSchema>;

/**
 * Bounds of one modifier factor (also the bounds of the composed factor per stat, so stacking can
 * never leave them): every stat 0.1–3; `regen` only 1–3 (the vitals regeneration factor never
 * drops below 1); `move_speed` at most 1.5 (keeps steering steps small and the client prediction
 * simple; slows go down to 0.1).
 */
export const MODIFIER_FACTOR_BOUNDS = {
  min: 0.1,
  max: 3,
  regen: { min: 1, max: 3 },
  move_speed: { min: 0.1, max: 1.5 },
} as const;

export const StatModifierSchema = z
  .strictObject({ stat: ModifierStatSchema, factor: z.number() })
  .superRefine((mod, ctx) => {
    const bounds =
      mod.stat === 'regen'
        ? MODIFIER_FACTOR_BOUNDS.regen
        : mod.stat === 'move_speed'
          ? MODIFIER_FACTOR_BOUNDS.move_speed
          : MODIFIER_FACTOR_BOUNDS;
    if (!(mod.factor >= bounds.min && mod.factor <= bounds.max) || mod.factor === 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['factor'],
        message: `${mod.stat} factor must be in ${bounds.min}..${bounds.max} and not 1`,
      });
    }
  });
export type StatModifier = z.output<typeof StatModifierSchema>;

/**
 * Whom an effect lands on: `target` (default) = the skill's resolved target (the caster for
 * `self` skills), `self` = always the caster (e.g. a strike that also hardens the warden).
 */
export const EffectOnSchema = z.enum(['target', 'self']).default('target');

/** Scaling coefficient of the school's attack stat (1 = 100 % of patk/matk). */
const Scaling = z.number().min(0).max(5);
/** Longest buff/debuff (s). */
const Duration = Positive.max(600);

/** R2.1: whom a blow of a `self` skill reaches: around the caster, a cone along its view. */
const MaxTargets = PositiveInt.max(10);
export const DamageAreaSchema = z.discriminatedUnion('kind', [
  CircleShapeSchema.extend({ max_targets: MaxTargets }),
  ConeShapeSchema.extend({ max_targets: MaxTargets }),
]);
export type DamageArea = z.output<typeof DamageAreaSchema>;

/**
 * R2.2: helps the caster and its people around it, the nearest `max_targets` within `r`: of a player other living
 * characters, of a creature those of its band (`ai.pack_call.band`, without one its own template).
 */
export const FriendlyAreaSchema = CircleShapeSchema.extend({ max_targets: MaxTargets });
export type FriendlyArea = z.output<typeof FriendlyAreaSchema>;

/**
 * R2.2: the blow goes on from the target to the nearest enemy within `range_m` of the last one, nobody twice; `shares` = part
 * of the damage for the second, the third, … Only to those that fight already, like a blow with an `area`.
 */
export const DamageJumpSchema = z.strictObject({
  range_m: Positive.max(20),
  shares: z.array(z.number().gt(0).max(1)).min(1).max(4),
});
export type DamageJump = z.output<typeof DamageJumpSchema>;

/** R3: longest look back of a skill at what happened before (s). */
const Within = Positive.max(30);

/** R3: adds what the own shield took in the last `within_s`, at most `cap`; what was given back once is not given back again. */
export const PerAbsorbedSchema = z.strictObject({ within_s: Within, cap: Positive.max(1000) });
export type PerAbsorbed = z.output<typeof PerAbsorbedSchema>;

/**
 * R3: harder by `share` for every **other** skill of the caster with magic damage that hit this enemy in the last `within_s`, at most `max`
 * of them. A hit uses them up; a skill that hits somebody else in between begins to count anew.
 */
export const PerRuneSchema = z.strictObject({
  within_s: Within,
  share: z.number().gt(0).max(1),
  max: PositiveInt.max(5),
});
export type PerRune = z.output<typeof PerRuneSchema>;

/** Instant damage: `(power + atk × scaling) × K / (K + def)`, rolls like an auto-attack. */
export const DamageEffectSchema = z.strictObject({
  kind: z.literal('damage'),
  on: EffectOnSchema,
  school: DamageSchoolSchema,
  power: NonNegative,
  scaling: Scaling,
  /** R2.1: several enemies at once. Only those that fight already, and the selected target. */
  area: DamageAreaSchema.optional(),
  /** R2.2: jumps to more enemies. */
  jump: DamageJumpSchema.optional(),
  /**
   * R2.4: takes this share of the maximum health of whoever is hit, whatever the numbers of both say: the same mistake costs
   * every class the same. No miss, no critical hit, a shield takes it first. Only marks of an encounter (content-build).
   */
  hp_share: z.number().gt(0).max(ENCOUNTER_LIMITS.maxHpShare).optional(),
  /** R3 (skills of a branch). */
  per_absorbed: PerAbsorbedSchema.optional(),
  per_rune: PerRuneSchema.optional(),
});

/** Instant heal: `(power + matk × scaling) × variance` (`skillHealAmount`), never crits. */
export const HealEffectSchema = z.strictObject({
  kind: z.literal('heal'),
  on: EffectOnSchema,
  power: NonNegative,
  scaling: Scaling,
});

/** Timed stat modifiers on a friendly entity (factors > 1 strengthen). */
export const BuffEffectSchema = z.strictObject({
  kind: z.literal('buff'),
  on: EffectOnSchema,
  modifiers: z.array(StatModifierSchema).min(1).max(6),
  duration_s: Duration,
  /** R2.2: for its people around it too. */
  area: FriendlyAreaSchema.optional(),
});

/** Timed stat modifiers and/or a root on an enemy (`move_speed` < 1 = slow). */
export const DebuffEffectSchema = z
  .strictObject({
    kind: z.literal('debuff'),
    on: EffectOnSchema,
    modifiers: z.array(StatModifierSchema).max(6).default([]),
    /** The target cannot walk or steer while the debuff lasts (`movement.Immobile` by `effects`). */
    root: z.boolean().default(false),
    duration_s: Duration,
  })
  .superRefine((effect, ctx) => {
    if (!effect.root && effect.modifiers.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['modifiers'],
        message: 'a debuff needs modifiers or root',
      });
    }
  });

/** Damage over time: `ticks` hits every `interval_s`, amount snapshotted when applied. */
export const DotEffectSchema = z.strictObject({
  kind: z.literal('dot'),
  on: EffectOnSchema,
  school: DamageSchoolSchema,
  power: NonNegative,
  scaling: Scaling,
  ticks: PositiveInt.max(30),
  interval_s: z.number().min(0.5).max(10),
  /**
   * R3: when the wounded one falls or is staggered while it lasts, these skills of the caster are ready at once (each wound once). Ids as in
   * the effect `ready`.
   */
  on_end: z.strictObject({ ready: z.array(SkillId).min(1).max(4) }).optional(),
});

/** Heal over time: like `dot`, healing `power + matk × scaling` per tick (snapshotted). */
export const HotEffectSchema = z.strictObject({
  kind: z.literal('hot'),
  on: EffectOnSchema,
  power: NonNegative,
  scaling: Scaling,
  ticks: PositiveInt.max(30),
  interval_s: z.number().min(0.5).max(10),
  /** R2.2: for its people around it too. */
  area: FriendlyAreaSchema.optional(),
});

/**
 * Taunt around the caster: up to `max_targets` living hostile mobs within `radius_m` (nearest
 * first) switch their auto-attack to the caster (module `ai` reacts to `skills.taunted`). Always
 * centred on the caster, `on` is ignored.
 */
export const TauntEffectSchema = z.strictObject({
  kind: z.literal('taunt'),
  on: EffectOnSchema,
  radius_m: Positive.max(20),
  max_targets: PositiveInt.max(10),
});

/**
 * R2.1: ends an `interruptible` cast of the target, with its full cooldown, and staggers it: no walking, blows or skills for
 * `stagger_s`. On any other target it does nothing.
 */
export const InterruptEffectSchema = z.strictObject({
  kind: z.literal('interrupt'),
  on: EffectOnSchema,
  stagger_s: Positive.max(5),
});

/** R2.1: takes damage before the health does: `power + stat × scaling`. A new one replaces a weaker one. */
export const ShieldEffectSchema = z.strictObject({
  kind: z.literal('shield'),
  on: EffectOnSchema,
  power: NonNegative,
  scaling: Scaling,
  stat: z.enum(['pdef', 'matk']),
  duration_s: Duration,
  /** R3: for its people around it too. */
  area: FriendlyAreaSchema.optional(),
  /** R3: it takes a **whole** mark on the ground: whoever laid it staggers so long (under the guard of `stagger_immune_s`). */
  holds: z.strictObject({ stagger_s: Positive.max(5) }).optional(),
});

/** R2.1: takes roots and slowness off, and with `immune_s` keeps new ones away that long. */
export const CleanseEffectSchema = z.strictObject({
  kind: z.literal('cleanse'),
  on: EffectOnSchema,
  what: z
    .array(z.enum(['root', 'slow']))
    .min(1)
    .max(2),
  immune_s: Positive.max(30).optional(),
});

/**
 * R2.1: the caster runs in one straight line, towards the target or along its own `line` on the ground, and stops
 * `stop_m` before the end. `on` is ignored.
 */
export const DashEffectSchema = z
  .strictObject({
    kind: z.literal('dash'),
    on: EffectOnSchema,
    /** Nearer than this it is no use (m). */
    min_m: NonNegative.max(40),
    stop_m: NonNegative.max(10),
    speed_mps: Positive.max(30),
  })
  .superRefine((effect, ctx) => {
    if (effect.min_m < effect.stop_m) {
      ctx.addIssue({ code: 'custom', path: ['min_m'], message: 'must be at least stop_m' });
    }
  });

/**
 * R2.2: the caster is suddenly `distance_m` farther: away from its selected enemy, without one where it looks. It ends before the
 * first closed cell of the line, never behind a wall. `on` is ignored.
 */
export const BlinkEffectSchema = z.strictObject({
  kind: z.literal('blink'),
  on: EffectOnSchema,
  distance_m: Positive.max(20),
});

/**
 * R3: the cooldowns of these skills of the caster are over at once; `on` is ignored. The ids are the skills as the player reads them on the
 * buttons (forms of a branch too), the engine clears the cooldown of their place; one the caster does not have now does nothing.
 * `if_turned`: only when the `taunt` before it in the same skill turned at least so many.
 */
export const ReadyEffectSchema = z.strictObject({
  kind: z.literal('ready'),
  on: EffectOnSchema,
  skills: z.array(SkillId).min(1).max(4),
  if_turned: PositiveInt.max(10).optional(),
});

/** R3: every blow takes `takes` times as much from the caster (`vitals.setExposed`), marks and poison too. Only on oneself. */
export const ExposedEffectSchema = z.strictObject({
  kind: z.literal('exposed'),
  on: EffectOnSchema,
  takes: z.number().gt(1).max(2),
  duration_s: Duration,
});

/** R3: gives mana back at once, a fixed number. */
export const ManaEffectSchema = z.strictObject({
  kind: z.literal('mana'),
  on: EffectOnSchema,
  power: PositiveInt.max(100),
});

/**
 * R2.2: the skill only works on a target with less than `hp_below` of its health (0..1), or with `or_staggered` on one that is
 * staggered. Else it is refused (`not_yet`) and costs nothing.
 */
export const SkillConditionSchema = z.strictObject({
  hp_below: z.number().gt(0).lt(1),
  or_staggered: z.literal(true).optional(),
});
export type SkillCondition = z.output<typeof SkillConditionSchema>;

export const SkillEffectSchema = z.discriminatedUnion('kind', [
  DamageEffectSchema,
  HealEffectSchema,
  BuffEffectSchema,
  DebuffEffectSchema,
  DotEffectSchema,
  HotEffectSchema,
  TauntEffectSchema,
  InterruptEffectSchema,
  ShieldEffectSchema,
  CleanseEffectSchema,
  DashEffectSchema,
  BlinkEffectSchema,
  ReadyEffectSchema,
  ExposedEffectSchema,
  ManaEffectSchema,
]);
export type SkillEffect = z.output<typeof SkillEffectSchema>;
export type SkillEffectKind = SkillEffect['kind'];

/** Effect kinds that hurt their recipient (need an `enemy` target when `on: target`). */
export const HOSTILE_EFFECT_KINDS: ReadonlySet<SkillEffectKind> = new Set([
  'damage',
  'debuff',
  'dot',
  'interrupt',
]);
/** Effect kinds that help their recipient (need a `self`/`ally` target when `on: target`). */
export const FRIENDLY_EFFECT_KINDS: ReadonlySet<SkillEffectKind> = new Set([
  'heal',
  'buff',
  'hot',
  'shield',
  'cleanse',
  'mana',
]);

/** Longest cast time (s) and longest range (m) of a skill. */
export const SKILL_LIMITS = { maxCastTimeS: 10, maxRangeM: 40, maxCooldownS: 3600 } as const;

export const SkillSchema = z
  .strictObject({
    id: SkillId,
    name_key: I18nKey,
    /** One or two sentences for the skill book and the tooltip. */
    desc_key: I18nKey,
    icon: SkillIconSchema,
    vfx: SkillVfxSchema.default('physical'),
    /** Character level from which the skill is known (`knownSkillsOf`). Mobs ignore it. */
    level_required: PositiveInt,
    /** Mana spent when the skill executes (mobs never pay). */
    mp_cost: NonNegativeInt,
    /** Own cooldown after execution (s); the global cooldown `balance.skills.gcd_s` applies too. */
    cooldown_s: NonNegative.max(SKILL_LIMITS.maxCooldownS),
    /** 0 = instant; otherwise the caster casts this long (interruptible, M7.md §6.1.4). */
    cast_time_s: NonNegative.max(SKILL_LIMITS.maxCastTimeS),
    /** Reach centre to centre (m) for `enemy`/`ally`; 0 for `self`. */
    range_m: NonNegative.max(SKILL_LIMITS.maxRangeM),
    target: SkillTargetSchema,
    /**
     * R3, only with `target: ally`: nobody is selected, it goes to whoever has the smallest share of health within `range_m`: living people in
     * a fight, never a bot of the server; without anybody to the caster.
     */
    ally: z.literal('weakest').optional(),
    /** R2.1: the cast can be broken by an `interrupt` effect. Absent = it cannot. */
    interruptible: z.boolean().optional(),
    /** R2.1: the skill lands on a shape on the ground: every `on: target` effect hits all enemies inside. */
    ground: SkillGroundSchema.optional(),
    /** R2.2: works on a weakened target only. */
    only_if: SkillConditionSchema.optional(),
    /** Applied in list order; effects on a target that died earlier in the list are skipped. */
    effects: z.array(SkillEffectSchema).min(1).max(4),
  })
  .superRefine((skill, ctx) => {
    const issue = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (skill.target === 'self' && skill.range_m !== 0) {
      issue(['range_m'], 'a self skill has range_m 0');
    }
    if (skill.target !== 'self' && skill.range_m <= 0) {
      issue(['range_m'], `an ${skill.target} skill needs range_m > 0`);
    }
    const { ground } = skill;
    if (skill.interruptible === true && skill.cast_time_s === 0) {
      issue(['interruptible'], 'only a cast can be interrupted (cast_time_s > 0)');
    }
    if (ground && ground.at !== 'self' && skill.target !== 'enemy') {
      issue(['ground', 'at'], 'a mark at the target needs target: enemy');
    }
    if (skill.only_if && skill.target !== 'enemy') {
      issue(['only_if'], 'only_if needs target: enemy');
    }
    if (skill.ally !== undefined && skill.target !== 'ally') {
      issue(['ally'], 'needs target: ally');
    }
    if (ground?.friends && skill.target !== 'self') {
      issue(['ground', 'friends'], 'a light for friends lies around the caster: target self');
    }
    if (ground && skill.cast_time_s > 0 === (ground.arm_s !== undefined)) {
      issue(['ground'], 'a mark needs either a warning (cast_time_s) or arm_s of a trap');
    }
    skill.effects.forEach((effect, i) => {
      if (effect.kind === 'dash' && skill.target !== 'enemy') {
        issue(['effects', i, 'kind'], 'dash needs target: enemy');
      }
      if (effect.kind === 'dash' && ground && ground.shape.kind !== 'line') {
        issue(['effects', i, 'kind'], 'dash runs along a line on the ground, not another shape');
      }
      if (effect.kind === 'dash' && skill.range_m > 0 && !ground && effect.min_m >= skill.range_m) {
        issue(['effects', i, 'min_m'], 'must be smaller than range_m');
      }
      if (effect.kind === 'damage' && effect.area && (skill.target !== 'self' || ground)) {
        issue(['effects', i, 'area'], 'an area lies around the caster: target self, no ground');
      }
      if (effect.kind === 'damage' && effect.jump && (skill.target !== 'enemy' || ground)) {
        issue(['effects', i, 'jump'], 'a jump begins at the target: target enemy, no ground');
      }
      if (effect.kind === 'damage' && effect.hp_share !== undefined) {
        // HN, PV1: or an instant blow nobody casts (a wave, a thing that falls), which only an encounter has (content-build).
        if (!ground && skill.cast_time_s > 0) {
          issue(['effects', i, 'hp_share'], 'only a mark on the ground takes a share');
        }
        if (effect.power > 0 || effect.scaling > 0) {
          issue(['effects', i, 'hp_share'], 'replaces power and scaling: both must be 0');
        }
      }
      if (effect.kind === 'damage' && effect.per_rune && effect.school !== 'magic') {
        issue(['effects', i, 'per_rune'], 'runes are magic');
      }
      if (effect.kind === 'exposed' && skill.target !== 'self') {
        issue(['effects', i, 'kind'], 'exposed lands on the caster: target self');
      }
      if (effect.kind === 'ready' && effect.if_turned !== undefined) {
        if (!skill.effects.slice(0, i).some(({ kind }) => kind === 'taunt'))
          issue(['effects', i, 'if_turned'], 'counts the taunt that stands before it');
      }
      if (
        (effect.kind === 'buff' || effect.kind === 'hot' || effect.kind === 'shield') &&
        effect.area
      ) {
        if (skill.target !== 'self' && effect.on !== 'self') {
          issue(['effects', i, 'area'], 'an area lies around the caster: target self or on: self');
        }
      }
      if (effect.kind === 'blink' && (skill.target !== 'self' || ground)) {
        issue(['effects', i, 'kind'], 'blink needs target: self and no ground');
      }
    });
    skill.effects.forEach((effect, i) => {
      if (effect.kind === 'taunt' || effect.kind === 'dash' || effect.kind === 'blink') return;
      if (effect.kind === 'ready' || effect.kind === 'exposed') return;
      if (effect.on === 'self') return;
      if (ground?.friends) {
        if (HOSTILE_EFFECT_KINDS.has(effect.kind)) {
          issue(['effects', i, 'kind'], `${effect.kind} never lands on the friends in a light`);
        }
        return;
      }
      if (ground) {
        if (FRIENDLY_EFFECT_KINDS.has(effect.kind)) {
          issue(['effects', i, 'kind'], `${effect.kind} never lands on the enemies in a mark`);
        }
        return;
      }
      if (effect.kind === 'damage' && effect.area) return;
      const recipient = skill.target;
      if (HOSTILE_EFFECT_KINDS.has(effect.kind) && recipient !== 'enemy') {
        issue(['effects', i, 'kind'], `${effect.kind} on the target needs target: enemy`);
      }
      if (FRIENDLY_EFFECT_KINDS.has(effect.kind) && recipient === 'enemy') {
        issue(['effects', i, 'kind'], `${effect.kind} on the target needs target: self or ally`);
      }
    });
    skill.effects.forEach((effect, i) => {
      if (effect.on === 'self' && HOSTILE_EFFECT_KINDS.has(effect.kind)) {
        issue(['effects', i, 'on'], `${effect.kind} cannot land on the caster`);
      }
    });
  });
export type Skill = z.output<typeof SkillSchema>;

/**
 * Places of one page of the bar = the slot keys the client ships (`hotbar_1`…`hotbar_10` on 1–9 and 0 in
 * apps/client/src/input/keymap.ts; a client test pins the two together). Place = page × 10 + key.
 */
export const HOTBAR_PAGE_SLOTS = 10;
/**
 * Bounds of `balance.skills.hotbar_slots`: at most two pages (R2.1). More needs `SKILL_PROTOCOL_LIMITS.maxHotbarSlots`
 * and the DB check `character_hotbar_slot_ck` (slot < 20) first.
 */
export const HOTBAR_SLOT_BOUNDS = { min: 2, max: 2 * HOTBAR_PAGE_SLOTS } as const;

/**
 * M7 `balance.skills` (docs/milestones/M7.md §4.3). See content/balance.yaml for the meaning of
 * each value.
 */
export const SkillRulesSchema = z.strictObject({
  /** Global cooldown after every skill use (s; starts at use or at cast start). */
  gcd_s: NonNegative.max(3),
  /** Extra reach on top of `range_m` at use and at cast completion (m). */
  range_tolerance_m: NonNegative.max(2),
  /**
   * M4.16 (ADR 0031 addendum): longest walk (s) of a player into the range of an `enemy` skill before it
   * gives up. Optional: absent = no walking, out of range is refused as in M7. The distances are those
   * of the auto-attack (`combat.max_target_distance_m`, `max_chase_path_m`).
   */
  approach_max_s: z.number().min(1).max(60).optional(),
  /** Chance that a damage effect misses (0..1). */
  miss_chance: z.number().min(0).max(1),
  /** Crit chance of magic damage (physical skills use the attacker's `critChance`). */
  magic_crit_chance: z.number().min(0).max(1),
  /** Heals vary uniformly by +-this fraction. */
  heal_variance: z.number().min(0).max(0.5),
  /** Most active effects on one entity; the oldest is dropped beyond it. */
  max_effects_per_entity: PositiveInt.max(32),
  /** Chance per AI think that an engaged mob uses a ready skill. */
  mob_use_chance: z.number().min(0).max(1),
  /** R2.1: after a stagger nobody can stagger the same creature again for this long (s). */
  stagger_immune_s: NonNegative.max(60).optional(),
  /**
   * R2.1: strong creatures (`rank: rare`, `ai.leash_reset`) are not held by a root, it slows them to this share of their
   * speed for the same time. Absent = it holds them like all others.
   */
  strong_root_factor: z.number().min(MODIFIER_FACTOR_BOUNDS.min).lt(1).optional(),
  /** Taking damage interrupts a cast (M7: false). */
  interrupt_on_damage: z.boolean(),
  /** Number of action bar slots (hotbar), `HOTBAR_SLOT_BOUNDS`. */
  hotbar_slots: z.number().int().min(HOTBAR_SLOT_BOUNDS.min).max(HOTBAR_SLOT_BOUNDS.max),
});
export type SkillRules = z.output<typeof SkillRulesSchema>;

/**
 * M7: mob AI extensions (`MobSchema.ai`). `pack_call`: when the mob is hit, idle living mobs of the
 * same template within `radius_m` join the fight against the attacker. `flee`: at or below
 * `hp_pct` (0..1) of its HP the mob takes fright once per fight: it runs `distance_m` away from its
 * enemy at `speed_factor` × its speed, then turns back and fights on with the HP it has (M4.13,
 * docs/milestones/M4.13.md §2; before M4.13 it ran home and healed). `distance_m` is capped at 12 m
 * so the mob never runs out of a fight for good.
 */
export const MobPackCallSchema = z.strictObject({
  radius_m: Positive.max(30),
  /** R2.2: calls everybody of the band, whatever the template. Absent = its own template. */
  band: z
    .string()
    .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case')
    .optional(),
});
export const MobFleeSchema = z.strictObject({
  hp_pct: z.number().gt(0).lt(1),
  distance_m: Positive.max(12),
  // Required (review fix architecture-2): the flee speed is a content number, never a code default.
  speed_factor: z.number().min(1).max(2),
});
export type MobPackCall = z.output<typeof MobPackCallSchema>;
export type MobFlee = z.output<typeof MobFleeSchema>;
