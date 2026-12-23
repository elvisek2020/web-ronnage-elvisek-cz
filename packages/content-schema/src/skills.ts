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

/** Instant damage: `(power + atk × scaling) × K / (K + def)`, rolls like an auto-attack. */
export const DamageEffectSchema = z.strictObject({
  kind: z.literal('damage'),
  on: EffectOnSchema,
  school: DamageSchoolSchema,
  power: NonNegative,
  scaling: Scaling,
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
});

/** Heal over time: like `dot`, healing `power + matk × scaling` per tick (snapshotted). */
export const HotEffectSchema = z.strictObject({
  kind: z.literal('hot'),
  on: EffectOnSchema,
  power: NonNegative,
  scaling: Scaling,
  ticks: PositiveInt.max(30),
  interval_s: z.number().min(0.5).max(10),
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

export const SkillEffectSchema = z.discriminatedUnion('kind', [
  DamageEffectSchema,
  HealEffectSchema,
  BuffEffectSchema,
  DebuffEffectSchema,
  DotEffectSchema,
  HotEffectSchema,
  TauntEffectSchema,
]);
export type SkillEffect = z.output<typeof SkillEffectSchema>;
export type SkillEffectKind = SkillEffect['kind'];

/** Effect kinds that hurt their recipient (need an `enemy` target when `on: target`). */
export const HOSTILE_EFFECT_KINDS: ReadonlySet<SkillEffectKind> = new Set([
  'damage',
  'debuff',
  'dot',
]);
/** Effect kinds that help their recipient (need a `self`/`ally` target when `on: target`). */
export const FRIENDLY_EFFECT_KINDS: ReadonlySet<SkillEffectKind> = new Set(['heal', 'buff', 'hot']);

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
    skill.effects.forEach((effect, i) => {
      if (effect.kind === 'taunt' || effect.on === 'self') return;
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
 * Bounds of `balance.skills.hotbar_slots` (review fix architecture-4). `min` 2 = the fixed actions
 * attack and sit; `max` 10 (M4.9, was 5) = the slot key actions the client ships (`hotbar_1`…
 * `hotbar_10` on 1–9 and 0 in apps/client/src/input/keymap.ts with labels
 * `ui.skills.action_hotbar_<n>`; a client test pins the two together). More slots need those key
 * actions and labels in code first; the protocol allows up to
 * `SKILL_PROTOCOL_LIMITS.maxHotbarSlots` (12) and the DB check `character_hotbar_slot_ck` slot < 12.
 */
export const HOTBAR_SLOT_BOUNDS = { min: 2, max: 10 } as const;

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
export const MobPackCallSchema = z.strictObject({ radius_m: Positive.max(30) });
export const MobFleeSchema = z.strictObject({
  hp_pct: z.number().gt(0).lt(1),
  distance_m: Positive.max(12),
  // Required (review fix architecture-2): the flee speed is a content number, never a code default.
  speed_factor: z.number().min(1).max(2),
});
export type MobPackCall = z.output<typeof MobPackCallSchema>;
export type MobFlee = z.output<typeof MobFleeSchema>;
